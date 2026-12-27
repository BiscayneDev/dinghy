import { PGlite } from '@electric-sql/pglite'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { harness } from './dock-harness'
import { handleDockInbound, redeemPairing } from '@/lib/dock/service'
import { dockToolsFor } from '@/lib/dock/tool'
import { verifiedChief } from '@/lib/dock/verified-chief'
import { verifyDockSignature } from '@/lib/dock/hmac'

// Generated offline with projectDirectReceiptV1 and sendConnectorEvent at
// BiscayneDev/dock 5ca0a0aa7dfd63486299c9ba8b4dd27d686dace6. No live calls.
import producer from './fixtures/dock-terminal.json'
const chat = 'private'
const user = '77777777-7777-4777-8777-777777777777'
const run = '33333333-3333-4333-8333-333333333333'
const pin = {
    workspace_id: '11111111-1111-4111-8111-111111111111',
    connection_id: '22222222-2222-4222-8222-222222222222',
    owner_id: '44444444-4444-4444-8444-444444444444',
    generation: '55555555-5555-4555-8555-555555555555',
    link_ref: 'link_ref_0123456789abcdef',
}
const message = 'Review the partnership forecast'
const ack = { receipt_version: 1, run_id: run, agent_name: 'Chief' }
const event = producer.cancelled
const db = new PGlite()
const sql = (s: string) => db.exec(s)
const old = process.env.ENCRYPTION_KEY
beforeAll(async () => {
    process.env.ENCRYPTION_KEY = 'ab'.repeat(32)
    const outbox = readFileSync('supabase/migrations/015_spectrum_serverless.sql', 'utf8')
    await sql(`create role anon; create role authenticated; create role service_role;
        create table dock_links(chat_guid text primary key,user_id uuid,status text,workspace_ref text,
            link_ref text,dock_base_url text,token_ciphertext text);
        create table spectrum_identities(chat_guid text primary key,user_id uuid,bound_at timestamptz);
        ${outbox.slice(outbox.indexOf('create table public.spectrum_outbox'), outbox.indexOf('create index spectrum_outbox_pending_idx'))}
        ${readFileSync('src/__tests__/fixtures/dock-receipt-store.sql', 'utf8')}`)
}, 30_000)
beforeEach(async () => {
    await sql('truncate dock_links, spectrum_identities, spectrum_outbox, private.dock_run_receipts')
})
afterAll(async () => {
    if (old === undefined) delete process.env.ENCRYPTION_KEY
    else process.env.ENCRYPTION_KEY = old
    await db.close()
})

const rows = async () => (await db.query<{ state: string; attempt: number; receipt: {run: string; phase: string} }>(
    'select * from private.dock_run_receipts')).rows
const notices = async () => (await db.query<{text: string}>('select text from spectrum_outbox')).rows.map(r => r.text)

async function setup() {
    const h = harness({ routes: {
        '/api/connector/pair': () => ({ status: 200, json: {
            connector_token: 'legacy', workspace_id: pin.workspace_id, chief_name: 'Vic',
        } }),
    } })
    h.deps.newLinkRef = () => pin.link_ref
    await redeemPairing(h.deps, { chatGuid: chat, userId: user, code: 'ABCD-1234' })
    const link = h.mem.links.get(chat)!
    await db.query("insert into dock_links values($1,$2,'linked',$3,$4,$5,$6)",
        [chat, user, pin.workspace_id, pin.link_ref, link.dock_base_url, link.token_ciphertext])
    await db.query('insert into spectrum_identities values($1,$2,now())', [chat, user])
    const grant = { ...pin, chat, user,
        client_message_id: createHash('sha256').update(JSON.stringify([chat, 'original-turn'])).digest('hex'),
        fingerprint: '756b51e74c6cef1ac4b3808ddecf9e10e34e052ee46b7c5fdb33e104e2a55575', origin: link.dock_base_url, version: 1 as const, confirmed: true as const,
        channel: 'private' as const, expires: Date.now() + 600_000, credential: 'fixture-only-capability' }
    const peer = {
        active: true, post: 201, proof: 202, ack: ack as unknown, change: {}, event: null as unknown,
        calls: [] as string[], hook: (async () => {}) as (step: string) => Promise<void>,
    }
    let client = ''
    const input: Parameters<typeof verifiedChief>[0] = {
        enabled: true, messageId: 'original-turn', transaction: fn => db.transaction(fn),
        authorize: async () => peer.active ? grant : null,
        fetchImpl: async (url, init) => {
            const headers = new Headers(init?.headers)
            const step = init?.method === 'POST' ? 'post' : headers.has('X-Dock-Acceptance') ? 'proof' : 'lookup'
            peer.calls.push(step)
            expect(url).toBe('https://dock.test/api/connector/v1/runs')
            expect(init?.redirect).toBe('error')
            expect(headers.get('authorization')).toBe('Bearer ' + grant.credential)
            expect(headers.get('X-Dock-Generation')).toBe(pin.generation)
            expect(headers.get('X-Dock-Link')).toBe(pin.link_ref)
            expect(headers.get('X-Dock-Workspace')).toBe(pin.workspace_id)
            expect(headers.get('X-Dock-Terminal')).toBe('1')
            await peer.hook(step)
            if (step === 'post') {
                expect(await rows()).toMatchObject([{ state: 'sending', attempt: 1 }])
                const body = JSON.parse(String(init?.body))
                client = body.client_message_id
                expect(body).toEqual({ client_message_id: expect.stringMatching(/^[a-f0-9]{64}$/), message })
                return Response.json(peer.ack, { status: peer.post })
            }
            expect(headers.get('X-Dock-Run')).toBe(run)
            expect(headers.get('X-Dock-Client')).toBe(client)
            if (step === 'proof') return Response.json({ ...producer.acceptance, ...peer.change }, { status: peer.proof })
            return Response.json(peer.event, { status: peer.event ? 200 : 202 })
        },
    }
    const reopen = () => verifiedChief(input, link)
    const deps = { ...h.deps, verifiedChief: reopen().submit }
    const send = () => handleDockInbound(deps, chat, '@Vic ' + message)
    const tool = () => dockToolsFor(chat, link, () => deps)[0].execute({ task: message }, {} as never)
    return { ...h, grant, input, peer, send, tool, reopen }
}

it('uses the paired chat and tool handoff once, then reopens and reconciles without dispatch', async () => {
    const h = await setup()
    expect(await h.reopen().reconcile()).toBe('unavailable')
    await Promise.all([h.send(), h.tool()])
    expect(h.peer.calls).toEqual(['post', 'proof'])
    expect(await rows()).toMatchObject([{ state: 'verified', receipt: { run, phase: 'accepted' } }])
    expect(JSON.stringify(await rows())).not.toContain(message)
    expect(await h.reopen().reconcile()).toBe('accepted')
    const rawBody = JSON.stringify(event)
    const secret = 'offline'
    const signed = { timestamp: '100', signature: producer.signature, secret, nowSeconds: 100, rawBody }
    expect(verifyDockSignature(signed).ok).toBe(true)
    expect(verifyDockSignature({ ...signed, rawBody: rawBody + ' ' }).ok).toBe(false)
    h.peer.event = event
    await Promise.all([h.reopen().reconcile(), h.reopen().reconcile()])
    expect(await h.reopen().reconcile()).toBe('cancelled')
    expect(await notices()).toEqual(['Dock accepted your request. Execution is unconfirmed.', 'Dock cancelled your request.'])
    h.peer.event = { ...event, data: { ...event.data, status: 'failed' } }
    expect(await h.reopen().reconcile()).toBe('conflict')
    expect(await h.reopen().reconcile()).toBe('unavailable')
    expect(await notices()).toHaveLength(1)
    expect(h.peer.calls.filter(c => c === 'post')).toHaveLength(1)
    expect(h.sent).toEqual([])
    expect(h.dock.calls.map(c => c.path)).toEqual(['/api/connector/pair'])
})

it('accepts the exact replay proof and only announces saved with explicit evidence', async () => {
    const h = await setup()
    h.peer.post = h.peer.proof = 200
    expect(await h.tool()).toMatchObject({ success: true, data: { status: 'accepted' } })
    h.peer.event = producer.saved
    expect(await h.reopen().reconcile()).toBe('saved')
    expect(await notices()).toContain('Your result is saved in Dock.')
})

it.each(['disabled', 'revoked', 'owner', 'link', 'private', 'identity', 'turn', 'prompt'])('blocks %s before sending', async fault => {
    const h = await setup()
    if (fault === 'disabled') delete h.input.enabled
    if (fault === 'revoked') h.peer.active = false
    if (fault === 'owner') h.grant.owner_id = 'not-a-uuid'
    if (fault === 'link') await sql("update dock_links set link_ref='replacement'")
    if (fault === 'turn') h.input.messageId = 'different'
    if (fault === 'prompt') h.grant.fingerprint = '0'.repeat(64)
    if (fault === 'private') Object.assign(h.grant, { channel: 'group' })
    if (fault === 'identity') await sql('delete from spectrum_identities')
    await h.send()
    expect(h.peer.calls).toEqual([])
    expect(h.mem.queue).toHaveLength(0)
    expect(h.dock.calls).toHaveLength(1)
})

it.each(['401', '404', 'lost', 'legacy', 'wrong proof', 'expired', 'attempt', 'revoked', 'relinked'])(
    'holds %s without legacy fallback or automatic replay', async fault => {
        const h = await setup()
        if (/^4/.test(fault)) h.peer.post = Number(fault)
        if (fault === 'legacy') h.peer.ack = { run_id: run, agent_name: 'Chief' }
        if (fault === 'wrong proof') h.peer.change = { client_message_id: 'b'.repeat(64) }
        h.peer.hook = async step => {
            if (fault === 'lost') throw Error('lost')
            if (step !== 'proof') return
            if (fault === 'expired') await sql("update private.dock_run_receipts set lease_until=now()")
            if (fault === 'attempt') await sql('update private.dock_run_receipts set attempt=2')
            if (fault === 'revoked') h.peer.active = false
            if (fault === 'relinked') await sql("update dock_links set token_ciphertext='replacement'")
        }
        await h.send()
        await h.send()
        expect(h.peer.calls.filter(s => s === 'post')).toHaveLength(1)
        expect((await rows())[0].receipt).toBeNull()
        const blocked = ['expired', 'attempt', 'revoked', 'relinked'].includes(fault)
        expect(await notices()).toEqual(blocked ? [] : ['I couldn’t confirm this request. Check Dock before sending it again.'])
        expect(h.mem.queue).toHaveLength(0)
        expect(h.dock.calls).toHaveLength(1)
    })

it('rolls back both terminal receipt and notice on outbox failure, then repairs by GET', async () => {
    const h = await setup()
    await h.send()
    h.peer.event = event
    await sql("alter table spectrum_outbox add constraint fault check(text not like '%cancelled%')")
    expect(await h.reopen().reconcile()).toBe('unavailable')
    expect((await rows())[0].receipt.phase).toBe('accepted')
    await sql('alter table spectrum_outbox drop constraint fault')
    expect(await h.reopen().reconcile()).toBe('cancelled')
    expect(await notices()).toHaveLength(2)
})
