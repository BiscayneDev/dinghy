import { beforeEach, expect, it, vi } from 'vitest'
import { handleSpectrumMessage } from '@/lib/spectrum/handler'
import { inboundFromV2Event } from '@/lib/photon-v2/adapter'
import { verifyConnectEnvelope, hashToken } from '@/lib/connect-token'
import { promisedConnectService, resolveConnectIntent } from '@/lib/spectrum/connect-intent'
import { applyDockEvent, handleDockInbound } from '@/lib/dock/service'
import { harness } from './dock-harness'
import type { HistoryMessage } from '@/spectrum/store'

const chat = 'v2;imessage;connect-chat'
const owner = 'owner-a'
const fixture = vi.hoisted(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://fixture.invalid'
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key'
    process.env.NEXT_PUBLIC_APP_URL = 'https://fixture.invalid'
    process.env.ENCRYPTION_KEY = 'ab'.repeat(32)
    return { history: [] as HistoryMessage[], writes: [] as string[], binding: 'owner-a', sender: 'sender', rpc: vi.fn(), queued: vi.fn(), claimed: vi.fn(async () => true), ownPending: vi.fn(async () => false) }
})

vi.mock('@supabase/supabase-js', async load => ({
    ...await load<object>(), createClient: () => ({ rpc: fixture.rpc }),
}))
vi.mock('@/spectrum/store', async load => ({
    ...await load<object>(),
    ensureIdentity: async () => owner,
    loadHistory: async (_chat: string, limit = 20) => fixture.history.slice(-limit),
    saveMessage: async (_chat: string, role: HistoryMessage['role'], content: string) => {
        fixture.writes.push(content)
        fixture.history.push({ role, content, at: new Date().toISOString() })
    },
}))
vi.mock('@/lib/data-portability/erasure-state', async load => ({ ...await load<object>(), assertAccountActive: async () => {} }))
vi.mock('@/lib/spectrum/beta-gate', async load => ({ ...await load<object>(), getBetaRole: async () => 'owner' }))
vi.mock('@/lib/spectrum/waitlist-invites', async load => ({ ...await load<object>(), markWaitlistFirstInbound: async () => false }))
vi.mock('@/lib/spectrum/outbox', () => ({ enqueueOutbox: (...args: unknown[]) => fixture.queued(...args), claimInboundDelivery: () => fixture.claimed() }))
vi.mock('@/lib/supabase/server', () => ({
    createServerClient: () => ({ from: (table: string) => {
        expect(table).toBe('spectrum_identities')
        const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { user_id: fixture.binding, handle: fixture.sender } }) }
        return q
    } }),
}))
vi.mock('@/lib/spectrum/actions', async load => ({ ...await load<object>(), cancelPendingActions: async () => {} }))
vi.mock('@/lib/dock/runtime', () => ({
    dockDepsWithSend: (send: typeof dock.deps.send) => ({ ...dock.deps, send, hasOwnPending: fixture.ownPending }),
}))
const newDock = () => harness({ routes: {
    '/api/connector/pair': () => ({ status: 200, json: { connector_token: 'fixture-only', workspace_id: 'ws1', chief_name: 'Chief' } }),
    '/api/connector/approvals/:id/decision': () => ({ status: 200, json: { status: 'approved' } }),
} })
let dock = newDock()
const offer = "Checked — GitHub actually isn't connected on my end. Dock is connected (paired as Chief), Google and PayBox too, but no GitHub link yet.\n\nWant me to send the GitHub connect link now?"
const legacyPromise = 'Sending the link now to connect your GitHub account. Please tap it to approve.'
const assistant = (content: string) => ({ role: 'assistant' as const, content, at: new Date().toISOString() })
beforeEach(async () => {
    fixture.history = []
    fixture.writes = []
    fixture.binding = owner
    fixture.sender = 'sender'
    fixture.rpc.mockReset().mockResolvedValue({ error: null })
    fixture.claimed.mockReset().mockResolvedValue(true)
    fixture.queued.mockReset().mockResolvedValue(null)
    fixture.ownPending.mockReset().mockResolvedValue(false)
    dock = newDock()
    await handleDockInbound(dock.deps, chat, 'pair ABCD-1234')
})
async function approval(expired = false) {
    await applyDockEvent(dock.deps, {
        event_id: 'ev1', type: 'approval.requested', link_ref: dock.mem.links.get(chat)!.link_ref, workspace_id: 'ws1',
        data: { approval_id: 'old', label: 'Unrelated PR', action: 'Open a draft PR', details_hash: 'a'.repeat(64),
            expires_at: new Date(dock.clock.t + (expired ? -60_000 : 600_000)).toISOString() },
    })
}
let count = 0
async function ask(text: string, kind = 'direct', failure = false) {
    const capture = vi.fn((call: { method: string; args: Record<string, unknown> }) => {
        if (failure && String(call.args.text).includes('?connect=')) throw Error('transport acceptance unknown')
    })
    const event = await inboundFromV2Event({ type: 'message.received', data: { object: {
        id: 'msg-' + ++count, status: 'received', sentBy: { id: 'sender', kind: 'human' }, receivedBy: { id: 'agent' },
        space: { id: 'connect-chat', platform: 'imessage', kind }, content: { type: 'text', text },
    } } }, { capture })
    await handleSpectrumMessage(event!.space, event!.message)
    return capture.mock.calls.map(([call]) => String(call.args.text))
}
function verifyLink(body: string, provider: string) {
    const parsed = new URL(body.split('\n').at(-1)!)
    expect(parsed.pathname).toBe(provider === 'google' ? '/connect' : '/connect/' + provider)
    const token = parsed.searchParams.get('connect')!
    expect(verifyConnectEnvelope(token)).toMatchObject({ platform: 'imessage', chatId: chat, pendingRequest: provider === 'google' ? 'connect my gmail' : 'connect ' + provider })
    expect(fixture.rpc).toHaveBeenLastCalledWith('create_connect_token', expect.objectContaining({
        p_token_hash: hashToken(token), p_provider: provider, p_chat_id: chat,
    }))
    expect(fixture.writes.join(' ')).not.toContain(token)
    expect(fixture.queued).not.toHaveBeenCalled()
    return token
}
it.each([true, false])('replays the real screenshot through Photon with an expired/live unrelated Dock approval (%s)', async expired => {
    await approval(expired)
    fixture.history = [assistant(offer)]
    const first = await ask('Yes')
    expect(first).toHaveLength(1)
    verifyLink(first[0], 'github')
    const again = await ask('?')
    expect(again).toHaveLength(1)
    verifyLink(again[0], 'github')
    const requested = await ask('Ok send me the link')
    expect(requested).toHaveLength(1)
    verifyLink(requested[0], 'github')
    expect(dock.mem.approvals.get('old')?.status).toBe('pending')
    expect(dock.dock.calls.filter(c => c.path.includes('/decision'))).toHaveLength(0)
    expect(fixture.ownPending).not.toHaveBeenCalled()
})
it('recovers the exact old phantom-send promise without transferring approval authority', async () => {
    await approval(true)
    fixture.history = [assistant(legacyPromise)]
    verifyLink((await ask('Ok send me the link'))[0], 'github')
    const countBefore = fixture.rpc.mock.calls.length
    expect(await ask('yes')).toEqual(['Approve on the GitHub connect page, not by replying yes here.'])
    expect(fixture.rpc.mock.calls.length).toBe(countBefore)
    expect(dock.mem.approvals.get('old')?.status).toBe('pending')
})
it('supports another provider and fresh explicit request even without prior offer', async () => {
    verifyLink((await ask('Connect Google'))[0], 'google')
    verifyLink((await ask('Please send me the GitHub connect link'))[0], 'github')
})
it('cannot use a group or changed binding to receive a connect token', async () => {
    expect(await ask('Connect GitHub', 'group')).toEqual(['Use your private Dinghy chat to connect an account.'])
    fixture.rpc.mockImplementationOnce(async () => { fixture.binding = 'replacement'; return { error: null } })
    expect(await ask('Connect GitHub')).toEqual([])
    expect(fixture.rpc).toHaveBeenCalledTimes(1)
    expect(fixture.writes).toEqual([])
})
it('does not mint a token when the bound direct sender differs', async () => {
    fixture.sender = 'unexpected'
    expect(await ask('Connect GitHub')).toEqual(['Use your private Dinghy chat to connect an account.'])
    expect(fixture.rpc).not.toHaveBeenCalled()
})
it('keeps adding a second Gmail account distinct from a normal reconnect', async () => {
    const response = (await ask('Connect my other Gmail'))[0]
    const token = new URL(response.split('\n').at(-1)!).searchParams.get('connect')!
    expect(verifyConnectEnvelope(token)).toMatchObject({ pendingRequest: 'connect my other gmail' })
})

it('gives truthful failure feedback instead of a success claim on mint or transport failure', async () => {
    fixture.rpc.mockResolvedValueOnce({ error: { message: 'private database failure' } })
    const failed = await ask('Connect GitHub')
    expect(failed).toHaveLength(1)
    expect(failed[0]).toContain("couldn't confirm delivery")
    expect(failed[0]).not.toContain('private database')
    const delivery = await ask('Connect GitHub', 'direct', true)
    expect(delivery).toHaveLength(2)
    expect(delivery[1]).toContain("couldn't confirm delivery")
    expect(fixture.queued).not.toHaveBeenCalled()
    expect(fixture.writes.join(' ')).not.toContain('?connect=')
    expect(fixture.writes.join(' ')).toContain("couldn't confirm delivery")
    verifyLink((await ask('send me the link'))[0], 'github')
})
it('does not guess ambiguous intent, quote unrelated text, or route an ordinary approval as a connect request', () => {
    expect(resolveConnectIntent('yes', [assistant('Want me to send the GitHub and Google connect links now?')])).toEqual({ kind: 'clarify' })
    expect(resolveConnectIntent('yes', [assistant('Approve this PR?')])).toBeNull()
    expect(resolveConnectIntent('yes', [assistant(offer)], { text: 'Approve this PR?', fromAgent: true })).toBeNull()
    expect(resolveConnectIntent('yes', [assistant(offer)], { text: offer, fromAgent: false })).toBeNull()
    expect(resolveConnectIntent('send me the link', [assistant('Here is the page report.')])).toBeNull()
    expect(resolveConnectIntent('Do not connect GitHub', [assistant(offer)])).toEqual({ kind: 'decline' })
    expect(resolveConnectIntent('connect GitHub and Google', [])).toEqual({kind: 'clarify'})
    expect(promisedConnectService('I sent you the link to the GitHub PR.')).toBeNull()
    expect(promisedConnectService(legacyPromise)).toBe('github')
    expect(resolveConnectIntent('yes', [{ ...assistant(offer), at: new Date(Date.now() - 60 * 60_000).toISOString() }])).toBeNull()
})
it('preserves a deliberate exact labeled Dock decision', async () => {
    await approval()
    expect(await handleDockInbound(dock.deps, chat, 'yes Unrelated PR')).toBe(true)
    expect(dock.mem.approvals.get('old')?.status).toBe('approved')
})
