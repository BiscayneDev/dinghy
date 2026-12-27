/** No production factory. Requires a protected per-turn grant, transaction and injected transport. */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { DockLinkRow } from './store'
import { projectDockReceipt } from './terminal-receipt'

type Scope = Parameters<typeof projectDockReceipt>[0]
type Receipt = NonNullable<ReturnType<typeof projectDockReceipt>>
type Tx = { query<T>(sql: string, values: unknown[]): Promise<{ rows: T[] }> }
type Row = {
    scope: Scope; enrollment: string; receipt: Receipt | null; notice: string | null
    state: 'ready' | 'sending' | 'verified' | 'unknown'; attempt: number; leased: boolean
}
const uuid = z.uuid().refine(v => v === v.toLowerCase())
const grant = z.strictObject({
    version: z.literal(1), channel: z.literal('private'), confirmed: z.literal(true),
    client_message_id: z.string().regex(/^[0-9a-f]{64}$/), fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
    chat: z.string().min(1).refine(v => v === v.trim()), user: uuid, workspace_id: uuid, owner_id: uuid,
    connection_id: uuid, generation: uuid, link_ref: z.string().regex(/^[a-zA-Z0-9_-]{16,128}$/),
    origin: z.string().url(), expires: z.number().int(), credential: z.string().regex(/^[!-~]{16,2048}$/),
})
const ackSchema = z.strictObject({ agent_name: z.literal('Chief'), run_id: uuid, receipt_version: z.literal(1) })
const sha = (text: string) => createHash('sha256').update(text).digest('hex')
const notices = {
    accepted: 'Dock accepted your request. Execution is unconfirmed.',
    cancelled: 'Dock cancelled your request.',
    succeeded: 'Dock finished your request. Saving the result is unconfirmed.',
    saved: 'Your result is saved in Dock.',
    failed: 'Dock reported that your request failed.',
}

function requireValid(ok: unknown): asserts ok {
    if (!ok) throw new Error('Dock confirmation unavailable')
}

type Dependencies = {
    enabled?: boolean
    /** Trusted stable source ID for this one private turn, never supplied by the model. */
    messageId: string
    /** Resolve current enrollment from protected storage. Null on any revocation. */
    authorize: () => Promise<z.infer<typeof grant> | null>
    transaction: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>
    fetchImpl: typeof fetch
}

export function verifiedChief(input: Dependencies, original: DockLinkRow) {
    const link = { ...original }
    const source = input.messageId
    const intent = sha(JSON.stringify([link.chat_guid, source]))
    const endpoint = link.dock_base_url + '/api/connector/v1/runs'

    async function live() {
        requireValid(input.enabled === true && source.trim() && input.messageId === source && link.status === 'linked')
        const g = grant.parse(await input.authorize())
        const url = new URL(g.origin)
        requireValid(g.client_message_id === intent && g.expires > Date.now() && url.protocol === 'https:' && url.origin === g.origin &&
            g.origin === link.dock_base_url && g.chat === link.chat_guid && g.user === link.user_id &&
            g.workspace_id === link.workspace_ref && g.link_ref === link.link_ref)
        const { credential, expires, origin, version, channel, confirmed, ...binding } = g
        const enrollment = sha(JSON.stringify([binding, origin, version, channel, confirmed, expires,
            sha(credential), sha(link.token_ciphertext)]))
        return { binding, enrollment, credential }
    }

    // Lock the existing pairing and identity only for local operations. Never hold a lock across HTTP.
    async function locked<T>(fn: (tx: Tx, row: Row) => Promise<T>, message?: string) {
        const { binding, enrollment } = await live()
        return input.transaction(async tx => {
            const current = await tx.query(`select 1 from public.dock_links l join public.spectrum_identities i
                on i.chat_guid=l.chat_guid and i.user_id=l.user_id where l.chat_guid=$1 and l.user_id=$2
                and i.bound_at is not null and l.status='linked' and l.workspace_ref=$3 and l.link_ref=$4
                and l.dock_base_url=$5 and l.token_ciphertext=$6 for share of l,i`,
            [binding.chat, binding.user, binding.workspace_id, binding.link_ref, link.dock_base_url, link.token_ciphertext])
            requireValid(current.rows.length === 1)
            if (message) {
                requireValid(binding.fingerprint === sha(message))
                await tx.query(`insert into private.dock_run_receipts(intent,scope,enrollment,state)
                    values($1,$2,$3,'ready') on conflict(intent) do nothing`, [intent, binding, enrollment])
            }
            const [row] = (await tx.query<Row>(`select *,lease_until>clock_timestamp() leased
                from private.dock_run_receipts where intent=$1 and enrollment=$2 and scope=$3 for update`,
            [intent, enrollment, binding])).rows
            requireValid(row)
            return fn(tx, row)
        })
    }

    async function request(row: Row, operation: { message: string } | { run: string; proof?: true }) {
        const { enrollment } = await live()
        requireValid(row.enrollment === enrollment)
        await locked(async (_, current) => {
            requireValid(current.attempt === row.attempt && (row.state === 'sending'
                ? current.state === 'sending' && current.leased
                : current.receipt?.run === row.receipt?.run && current.receipt?.phase !== 'conflict'))
        })
        const fresh = await live()
        requireValid(fresh.enrollment === enrollment)
        const h = new Headers({ authorization: 'Bearer ' + fresh.credential, 'content-type': 'application/json',
            'X-Dock-Terminal': '1', 'X-Dock-Link': row.scope.link_ref,
            'X-Dock-Workspace': row.scope.workspace_id, 'X-Dock-Generation': row.scope.generation })
        if ('run' in operation) {
            h.set('X-Dock-Client', intent)
            h.set('X-Dock-Run', operation.run)
            if (operation.proof) h.set('X-Dock-Acceptance', '1')
        }
        const post = 'message' in operation
        const response = await input.fetchImpl(endpoint, {
            method: post ? 'POST' : 'GET', headers: h, redirect: 'error', cache: 'no-store',
            credentials: 'omit', signal: AbortSignal.timeout(10_000),
            body: post ? JSON.stringify({ client_message_id: intent, message: operation.message }) : undefined,
        })
        requireValid(!response.redirected && (!response.url || response.url === endpoint))
        const body: unknown = await response.json()
        requireValid((await live()).enrollment === enrollment)
        return { status: response.status, body }
    }

    async function persist(tx: Tx, row: Row, next: Receipt) {
        if (next === row.receipt) return next.phase
        let notice = row.notice
        if (next.phase === 'conflict') {
            // A claimed or already sent notice cannot safely be retracted.
            await tx.query(`delete from public.spectrum_outbox where id=$1 and chat_guid=$2
                and status='pending' and attempts=0 and lease_claimed_at is null`, [notice, link.chat_guid])
        } else {
            const result = await tx.query<{ id: string }>(`insert into public.spectrum_outbox(chat_guid,kind,text)
                values($1,'reply',$2) returning id`, [link.chat_guid, notices[next.phase]])
            notice = result.rows[0].id
        }
        const updated = await tx.query(`update private.dock_run_receipts set state='verified',
            receipt=$1,notice=$2,lease_until=null where intent=$3 and attempt=$4
            and (state='verified' or (state='sending' and lease_until>clock_timestamp())) returning intent`,
        [next, notice, intent, row.attempt])
        requireValid(updated.rows.length === 1)
        return next.phase
    }

    async function submit(captured: DockLinkRow, chat: string, message: string) {
        requireValid(captured.chat_guid === chat && chat === link.chat_guid && captured.status === 'linked' &&
            captured.user_id === link.user_id && captured.link_ref === link.link_ref &&
            captured.workspace_ref === link.workspace_ref && captured.dock_base_url === link.dock_base_url &&
            captured.token_ciphertext === link.token_ciphertext && message.trim() === message && message.length > 0 && message.length <= 900)
        // Commit the original intent before claiming. A crashed or unknown dispatch is never reclaimed here.
        await locked(async () => undefined, message)
        const claim = await locked(async (tx, row) => {
            if (row.state !== 'ready') return null
            await tx.query(`update private.dock_run_receipts set state='sending',attempt=attempt+1,
                lease_until=clock_timestamp()+interval '45 seconds' where intent=$1`, [intent])
            return { ...row, state: 'sending' as const, attempt: row.attempt + 1 }
        })
        if (!claim) return false
        try {
            const post = await request(claim, { message })
            requireValid(post.status === 200 || post.status === 201)
            const ack = ackSchema.parse(post.body)
            const proof = await request(claim, { run: ack.run_id, proof: true })
            const result = await locked(async (tx, row) => {
                requireValid(row.state === 'sending' && row.leased && row.attempt === claim.attempt)
                const next = projectDockReceipt(row.scope, null, { kind: 'acceptance', postStatus: post.status,
                    ack, proofStatus: proof.status, proof: proof.body })
                requireValid(next)
                return persist(tx, row, next)
            })
            return result === 'accepted' && await locked(async (_, current) =>
                current.attempt === claim.attempt && current.receipt?.phase === 'accepted')
        } catch {
            await locked(async (tx, row) => {
                if (row.state === 'sending' && row.attempt === claim.attempt) {
                    if (!row.leased) return
                    const changed = await tx.query(`update private.dock_run_receipts set state='unknown',lease_until=null
                        where intent=$1 and attempt=$2 and lease_until>clock_timestamp() returning intent`, [intent, claim.attempt])
                    if (changed.rows.length) await tx.query(`insert into public.spectrum_outbox(chat_guid,kind,text)
                        values($1,'reply',$2)`, [chat, 'I couldn’t confirm this request. Check Dock before sending it again.'])
                }
            })
            return false
        }
    }

    async function reconcile() {
        const row = await locked(async (_, current) => current)
        if (!row.receipt || row.receipt.phase === 'conflict') return 'unavailable'
        const response = await request(row, { run: row.receipt.run })
        return locked(async (tx, current) => {
            requireValid(current.receipt && current.receipt.run === row.receipt?.run && current.attempt === row.attempt)
            if (response.status === 202 && response.body === null) return current.receipt.phase
            requireValid(response.status === 200)
            const next = projectDockReceipt(current.scope, current.receipt, { kind: 'terminal', event: response.body })
            requireValid(next)
            return persist(tx, current, next)
        })
    }

    return {
        submit: async (...args: Parameters<typeof submit>) => submit(...args).catch(() => false),
        reconcile: () => reconcile().catch(() => 'unavailable' as const),
    }
}
