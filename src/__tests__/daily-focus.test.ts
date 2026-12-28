import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { handleSpectrumMessage } from '@/lib/spectrum/handler'
import { inboundFromV2Event } from '@/lib/photon-v2/adapter'
import { dailyFocus } from '@/lib/spectrum/daily-focus'
import { withReplyContext } from '@/lib/spectrum/tapbacks'

const owner = 'owner-a'
const chat = 'v2;imessage;chat-a'
const now = new Date('2026-03-09T00:30:00Z')
const reads: string[] = []
const queued = vi.fn<(...args: unknown[]) => Promise<null>>(async () => null)
const accountCheck = vi.fn(async () => {})
let binding: string | null
let failure: string
const plan = {
    chat_guid: chat, user_id: owner, source: 'user', kind: 'other', deleted_at: null,
    title: 'Launch guide', details: 'Draft first-run examples.\nChose: Audience: founders', starts_on: null, ends_on: null,
}
const due = { chat_guid: chat, user_id: owner, fired: false, message: 'Review the demo', fire_at: '2026-03-09T01:15:00Z' }
type Row = Record<string, unknown>
const data: Record<string, Row[]> = {}

vi.mock('@/spectrum/store', () => ({ ensureIdentity: async () => owner }))
vi.mock('@/lib/data-portability/erasure-state', async load => ({ ...await load<object>(), assertAccountActive: () => accountCheck() }))
vi.mock('@/lib/spectrum/beta-gate', () => ({ getBetaRole: async () => 'owner' }))
vi.mock('@/lib/spectrum/waitlist-invites', async load => ({ ...await load<object>(), markWaitlistFirstInbound: async () => false }))
vi.mock('@/lib/spectrum/outbox', () => ({ enqueueOutbox: (...args: unknown[]) => queued(...args), claimInboundDelivery: async () => true }))
vi.mock('@/lib/supabase/server', () => ({
    createServerClient: () => ({
        from(table: string) {
            reads.push(table)
            let rows: Row[] = table === 'spectrum_identities' ? [{ chat_guid: chat, user_id: binding }] : data[table]
            function eq(key: string, value: unknown) {
                rows = rows.filter(r => r[key] === value)
                return q
            }
            const q = {
                select: () => q, eq, is: eq, not: () => q, order: () => q,
                or(filter: string) {
                    const day = filter.split(',')[0].slice('starts_on.eq.'.length)
                    rows = rows.filter(r => r.starts_on === day || (!r.starts_on && !r.ends_on && r.kind === 'other'))
                    return q
                },
                async maybeSingle() { return { data: rows[0] } },
                async limit(n: number) { return { data: rows.slice(0, n), error: failure === table } },
            }
            return q
        },
    }),
}))

beforeEach(() => {
    queued.mockClear()
    accountCheck.mockReset()
    binding = owner
    failure = ''
    reads.length = 0
    data.users = [{ id: owner, timezone: 'America/New_York' }]
    data.reminders = [due, { ...due, fire_at: '2026-03-09T04:00:00Z', message: 'Tomorrow' },
        { ...due, user_id: 'former', message: 'Former' }, { ...due, fired: true, message: 'Fired' }]
    data.dinghy_plans = [plan, { ...plan, title: 'Travel', kind: 'trip', starts_on: '2026-03-08' },
        { ...plan, title: 'Deleted', deleted_at: 'yesterday' }, { ...plan, title: 'Foreign', chat_guid: 'other' },
        { ...plan, title: 'Inbox', source: 'email' }, { ...plan, title: 'Confidential', details: 'password token' }]
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
})
afterEach(() => { vi.useRealTimers() })

async function ask(text: string, kind = 'direct') {
    const capture = vi.fn()
    const event = await inboundFromV2Event({ type: 'message.received', data: { object: {
        id: 'msg', status: 'received', sentBy: { id: 'sender', kind: 'human' }, receivedBy: { id: 'agent' },
        space: { id: 'chat-a', platform: 'imessage', kind }, content: { type: 'text', text },
    } } }, { capture })
    await handleSpectrumMessage(event!.space, event!.message)
    expect(capture).toHaveBeenCalledTimes(1)
    return capture.mock.calls[0][0].args.text as string
}

it('checks local priorities across DST, restores a saved choice by title and preserves threaded context', async () => {
    const today = await ask('What work matters today?')
    expect(today).toContain('2026-03-08')
    expect(today).toContain('Next ·')
    expect(today).toContain('9:15 PM')
    expect(today).toContain('Review the demo')
    expect(today).toContain('Today · Travel')
    expect(today).toContain('Undated · Launch guide')
    expect(today).not.toMatch(/Tomorrow|Fired|Former|Foreign|Deleted|Confidential|Inbox|password/)
    data.dinghy_plans.unshift({ ...plan, title: 'Other task' })
    const recap = await ask('Pick up plan Launch guide')
    expect(recap).toContain('Saved plan')
    const next = withReplyContext('Draft a checklist', { text: recap, fromAgent: true })
    expect(next).toContain('Chose: Audience: founders')
    expect(next).toContain('Draft first-run examples')
    expect(next).not.toContain('Other task')
})

it('asks for a title instead of guessing and never implies a missing plan is complete', async () => {
    data.dinghy_plans.push({ ...plan, title: 'Launch dinner' })
    expect(await ask('pick up plan Launch')).toContain('More than one')
    expect(await ask('continue goal Launch guide')).toContain('Audience: founders')
    data.dinghy_plans.push({ ...plan, details: 'another version' })
    expect(await ask('pick up plan Launch guide')).toContain('Several saved plans')
    expect(await ask('pick up plan Foreign')).toContain('No matching')
    expect(await ask('pick up plan Confidential')).toContain('No matching')
})

it('distinguishes unavailable from empty and keeps useful partial results', async () => {
    failure = 'reminders'
    expect(await ask('focus today')).toMatch(/Reminders unavailable[\s\S]*Launch guide/)
    failure = 'dinghy_plans'
    expect(await ask('focus today')).toMatch(/Review the demo[\s\S]*plans unavailable/)
    failure = ''
    data.reminders = []
    data.dinghy_plans = []
    expect(await ask('focus today')).toContain('No pending reminders')
})

it('avoids group disclosure and drops a snapshot if the binding changed', async () => {
    expect(await ask('focus today', 'group')).toContain('personal chat')
    expect(reads).toEqual([])
    binding = 'other'
    expect(await ask('pick up plan Launch guide')).toContain('couldn’t check')
})

it('keeps ordinary work and Dock commands on their established path', async () => {
    for (const text of ['@Vic focus today', 'yes', 'book a meeting today', 'what matters today and send the list']) {
        expect(await dailyFocus(chat, owner, text)).toBeNull()
    }
    expect(reads).toEqual([])
})

it('does not replay private notes through the outbox after a failed direct send and rebind', async () => {
    const send = vi.fn<(text: string) => Promise<never>>(async () => {
        binding = 'replacement'
        throw Error('unknown acceptance')
    })
    await handleSpectrumMessage({ id: chat, kind: 'direct', send }, {
        id: 'focus-once', sender: { id: 'sender' }, content: { type: 'text', text: 'pick up plan Launch guide' },
    })
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0][0]).toContain('Draft first-run examples')
    expect(queued).not.toHaveBeenCalled()
})

it('rechecks after the final account gate and withholds a stale snapshot', async () => {
    accountCheck.mockResolvedValueOnce(undefined).mockImplementationOnce(async () => { binding = 'replacement' })
    const reply = await ask('focus today')
    expect(reply).not.toMatch(/demo|Launch guide|Travel/)
    expect(queued).not.toHaveBeenCalled()
})

it('labels the reminder count as a lower bound when the list is truncated', async () => {
    data.reminders = Array.from({ length: 52 }, () => due)
    expect(await ask('focus today')).toContain('at least 48 more')
    data.reminders = data.reminders.slice(0, 50)
    expect(await ask('focus today')).toContain('Plus 47 more')
})
