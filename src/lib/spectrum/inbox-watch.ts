import { decryptTokenFromDb } from '@/lib/crypto'
import { supabaseDockStore } from '@/lib/dock/store'
import { CronExpressionParser } from 'cron-parser'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase/server'
import { signDockPayload, verifyDockSignature } from '@/lib/dock/hmac'
import { pollWindow, qualifies, stillOpen } from './inbox-source'

// Test-only. The provider is fictional and the signed bridge is loopback-only.
export const watchEnabled = () => process.env.NODE_ENV === 'test' && process.env.DINGHY_FIXTURE_WATCH === '1'
const scope = {
    owner: '11111111-1111-4111-8111-111111111111',
    chat: 'any;-;+12025550123',
    workspace: '22222222-2222-4222-8222-222222222222',
    account: 'fixture-inbox',
} as const
const binding = {
    owner: z.literal(scope.owner), chat: z.literal(scope.chat),
    workspace: z.literal(scope.workspace), account: z.literal(scope.account),
}
const event = z.strictObject({
    ...binding, v: z.literal(1), watch: z.uuid(), source: z.literal('synthetic'),
    kind: z.literal('inbox.reply'), event: z.string().regex(/^[a-z0-9-]{1,48}$/),
    thread: z.literal('partner-demo'), body: z.string().max(1024),
})
const subscription = z.object({
    polling: z.boolean(), source_cursor: z.string().nullable(), revision: z.uuid(),
    id: z.uuid(), active: z.boolean(), due: z.string(), zone: z.string(),
    remaining: z.number(), expires: z.string(), notify: z.boolean(), link: z.string(),
})
const occurrence = z.object({
    workflow: z.uuid(), evidence: z.string(), qualified: z.boolean(), lease: z.uuid().nullable(),
    brief: z.uuid().nullable(), eligible: z.boolean(), replayed: z.boolean().default(false),
    state: z.enum(['pending', 'leased', 'quiet', 'failed', 'proposed']),
})
type Occurrence = z.infer<typeof occurrence>
type Watch = z.infer<typeof subscription>

async function rpc(op: string, fields: Record<string, unknown> = {}) {
    if (!watchEnabled()) throw new Error('Fixture disabled')
    const { data, error } = await createServerClient().rpc('inbox_watch_v1', { op, p: { ...fields, ...scope } })
    if (error) throw new Error('Watch unavailable')
    return data
}

// Adapted from Botstack routines/schedule.ts (see docs/licenses/botstack.txt).
function next(zone: string) {
    if (zone !== 'UTC' && !Intl.supportedValuesOf('timeZone').includes(zone)) throw new Error('Invalid zone')
    return CronExpressionParser.parse('0 9 * * *', { tz: zone, currentDate: new Date() }).next().toISOString()
}

export async function watchCommand(chat: string, sender: string | null, text: string) {
    if (!watchEnabled() || chat !== scope.chat || sender !== '+12025550123') return null
    const action = /^fixture watch (on|silent|poll|poll silent|list|off)$/.exec(text)?.[1]
    if (!action) return null
    if (action === 'off') {
        await rpc('disable')
        return 'Fixture watch off.'
    }
    const zone = action === 'list' ? '' : z.string().parse(await rpc('zone'))
    const row = action === 'list' ? await rpc('list') : await rpc('enable', {
        zone, next: next(zone), notify: action === 'on' || action === 'poll', polling: action.startsWith('poll'),
    })
    if (!row) return 'No fixture watch.'
    const w = subscription.parse(row)
    return `Read-only fixture-inbox · ${w.active ? 'on' : 'off'} · ${w.notify ? 'private' : 'silent'} · ${w.polling ? 'polling' : '9am ' + w.zone} · ${w.remaining} left · expires ${w.expires}`
}

function receipt(o: Occurrence) {
    return { workflow: o.workflow, evidence: o.evidence, stage: o.state, brief: o.brief,
        eligible: o.eligible, dedupe: o.replayed ? 'replayed' : 'original' }
}

type Signed = { rawBody: string; timestamp: string; signature: string }
function readSigned(input: Signed, secret: string | undefined) {
    if (!watchEnabled() || input.rawBody.length > 4096 ||
        !verifyDockSignature({ ...input, secret, nowSeconds: Math.floor(Date.now() / 1000) }).ok) {
        throw new Error('Rejected envelope')
    }
    return JSON.parse(input.rawBody)
}

export async function ingestFixture(input: Signed) {
    const e = event.parse(readSigned(input, process.env.FIXTURE_EVENT_KEY))
    // Untrusted content only influences this exact comparison. Never persist or forward it.
    const qualified = qualifies(e.body)
    const row = await rpc('event', { watch: e.watch, event: e.event, qualified })
    return row ? receipt(occurrence.parse(row)) : null
}

const result = z.strictObject({
    workspace: binding.workspace, occurrence: z.uuid(), briefId: z.uuid(),
    state: z.literal('proposed'), spentCents: z.literal(0), replayed: z.boolean(),
})

async function stage(w: Watch, workflow: string) {
    const key = process.env.FIXTURE_STAGE_KEY
    const origin = process.env.FIXTURE_DOCK_ORIGIN
    if (!key || key === process.env.FIXTURE_EVENT_KEY) throw new Error('Separate signing key required')
    if (!origin || !/^http:\/\/127\.0\.0\.1:[0-9]{1,5}$/.test(origin)) throw new Error('Local adapter required')
    const link = await supabaseDockStore().getLinkByChat(scope.chat)
    if (!link || link.status !== 'linked' || link.chat_guid !== scope.chat || link.user_id !== scope.owner ||
        link.link_ref !== w.link || link.workspace_ref !== scope.workspace || link.dock_base_url !== origin) {
        throw new Error('Link mismatch')
    }
    const body = JSON.stringify({
        v: 1, owner: scope.owner, workspace: scope.workspace, link: w.link, account: scope.account,
        watch: w.id, occurrence: workflow, kind: 'synthetic.partner-reply',
    })
    const ts = Math.floor(Date.now() / 1000)
    const response = await fetch(origin + '/api/connector/inbox-briefs', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000), body,
        headers: {
            authorization: 'Bearer ' + decryptTokenFromDb(link.token_ciphertext),
            'content-type': 'application/json',
            'x-dinghy-timestamp': String(ts),
            'x-dinghy-signature': signDockPayload(key, ts, body),
        },
    })
    if (![200, 201].includes(response.status)) throw new Error('Staging refused')
    const draft = result.parse(await response.json())
    if (draft.occurrence !== workflow || draft.replayed !== (response.status === 200)) throw new Error('Invalid receipt')
    return draft.briefId
}

export async function tickFixture() {
    const w = subscription.nullable().parse(await rpc('list'))
    if (!w?.active) return null
    const mailbox = { owner: scope.owner, account: scope.account }
    // Drain accepted work first, even when the next window exceeds the remaining budget.
    // Every polled proposal still requires a fresh authoritative thread read.
    if (w.polling && w.remaining && !await rpc('backlog', { watch: w.id })) {
        const window = await pollWindow(mailbox, w.source_cursor)
        if (!await rpc('poll', { watch: w.id, revision: w.revision, ...window })) return null
    } else if (!w.polling && w.remaining && Date.parse(w.due) <= Date.now()) {
        await rpc('tick', { watch: w.id, due: w.due, next: next(w.zone) })
    }
    const job = occurrence.nullable().parse(await rpc('claim', { watch: w.id }))
    if (!job) return null
    const fence = { watch: w.id, workflow: job.workflow, lease: job.lease }
    let brief = null
    try {
        if (job.qualified && w.polling && !await stillOpen(mailbox, job.evidence)) {
            return receipt(occurrence.parse(await rpc('superseded', fence)))
        }
        if (job.qualified) {
            if (w.polling && !await rpc('preflight', fence)) return null
            brief = await stage(w, job.workflow)
        }
    } catch {
        return receipt(occurrence.parse(await rpc('retry', fence)))
    }
    return receipt(occurrence.parse(await rpc('finish', { ...fence, brief })))
}
