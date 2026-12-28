import { afterEach, expect, it, vi } from 'vitest'
import { handleSpectrumMessage } from '@/lib/spectrum/handler'
import { inboundFromV2Event } from '@/lib/photon-v2/adapter'
import { loadActiveRuns, steerNote, taskProgress } from '@/lib/spectrum/active-run'

const chat = 'any;-;+12025550123'
const rows: { chat_guid: string; message_id: string | null; run_id: string; stage: string; created_at: string; detail?: string }[] = []
const write = vi.fn()
const delivery = vi.fn(async () => true)
let fault = ''
vi.mock('@/lib/supabase/server', () => ({
    createServerClient: () => ({
        from(table: string) {
            expect(table).toBe('dinghy_run_stages')
            let results = rows.slice()
            const q = {
                select: () => q,
                abortSignal: () => q,
                eq(key: 'chat_guid' | 'message_id', value: string) {
                    results = results.filter(r => r[key] === value)
                    return q
                },
                gte(_: string, value: string) {
                    results = results.filter(r => r.created_at >= value)
                    return q
                },
                order: () => q,
                async limit(n: number) {
                    if (fault === 'slow') return new Promise(() => {})
                    if (fault === 'throw') throw Error('secret')
                    return { data: results.slice(0, n), error: fault || null }
                },
            }
            return q
        },
    }),
}))
vi.mock('@/spectrum/store', () => ({ ensureIdentity: async () => {}, saveMessage: (...args: unknown[]) => write(...args) }))
vi.mock('@/lib/data-portability/erasure-state', async load => ({ ...await load<object>(), assertAccountActive: async () => {} }))
vi.mock('@/lib/spectrum/beta-gate', async load => ({ ...await load<object>(), getBetaRole: async () => 'owner' }))
vi.mock('@/lib/spectrum/waitlist-invites', async load => ({ ...await load<object>(), markWaitlistFirstInbound: async () => false }))
vi.mock('@/lib/spectrum/outbox', () => ({ enqueueOutbox: async () => null, claimInboundDelivery: () => delivery() }))

function stage(message: string | null, name: string, seconds = 10, detail = '', scope = chat) {
    rows.push({ chat_guid: scope, message_id: message, run_id: 'private-' + message, stage: name,
        created_at: new Date(Date.now() - seconds * 1000).toISOString(), detail })
}

async function ask(text: string, target?: string) {
    const send = vi.fn(async (t: string) => t)
    await handleSpectrumMessage({ id: chat, send }, {
        id: 'current', sender: { id: '+12025550123' },
        content: target === undefined ? { type: 'text', text } :
            { type: 'reply', content: { type: 'text', text }, target: { id: target, content: { type: 'text', text: 'private quoted text' } } },
    })
    expect(write).not.toHaveBeenCalled()
    return send.mock.calls.map(([t]) => t).join(' ')
}

afterEach(() => {
    rows.length = 0
    fault = ''
    vi.clearAllMocks()
})

it('checks parallel work and follows the exact earlier request through an interruption', async () => {
    stage('first', 'tool', 32, 'github_read_file')
    stage('second', 'synthesis', 8)
    stage('current', 'context')
    stage(null, 'tool')
    stage('other', 'deadline', 5, '', 'foreign')
    const overview = await ask('What’s in progress?')
    expect(overview).toMatch(/GitHub/)
    expect(overview).toMatch(/putting.*together/i)
    expect(overview).toMatch(/reply.*status/i)
    expect(overview).not.toMatch(/private|github_read_file|timed out|context/)
    stage('first', 'deadline', 1)
    const exact = await ask('status?', 'first')
    expect(exact).toMatch(/timed out/i)
    expect(exact).not.toMatch(/private|together|completed/i)
    expect(await ask('status', 'other')).toMatch(/no.*record/i)
})

it.each(['offline', 'throw', 'slow'])('keeps %s distinct from a successful empty read', async failure => {
    expect(await ask('What are you working on?')).toMatch(/no recent/i)
    fault = failure
    expect(await ask('Follow up on the task')).toMatch(/can’t check/i)
    expect(await loadActiveRuns(chat)).toBeNull()
})

it('does not infer work, completion or delivery from stale, failed or attempted stages', async () => {
    stage('old', 'gateway', 140)
    stage('error', 'failed', 25, 'sensitive error')
    stage('out', 'reply_attempted', 7, 'delivered')
    stage('out', 'tool', 1, 'sensitive late tool')
    expect(await ask('status', 'old')).toMatch(/no fresh/i)
    expect(await ask('status', 'error')).toMatch(/failed/i)
    const receipt = await ask('status', 'out')
    expect(receipt).toMatch(/tried to reply/i)
    expect(receipt).not.toMatch(/delivered|completed|sensitive|working/i)
})

it('does not repeat a deduplicated status request', async () => {
    delivery.mockResolvedValueOnce(false)
    expect(await ask("what's in progress?")).toBe('')
})

it('does not collapse a failed run read into idle', async () => {
    expect(await loadActiveRuns(chat)).toEqual([])
    expect(steerNote([], null)).toBeNull()
    expect(steerNote(null, null)).toMatch(/unavailable/i)
    fault = 'database unavailable'
    expect(await loadActiveRuns(chat)).toBeNull()
})

it('uses the original Photon parent even without quoted text and keeps the task across stages', async () => {
    const scope = 'v2;imessage;pho_space'
    stage('parent', 'tool', 480, 'github_read_file', scope)
    stage('parent', 'synthesis', 460, '', scope)
    stage('interrupt', 'failed', 1, '', scope)
    const capture = vi.fn()
    const inbound = await inboundFromV2Event({ type: 'message.received', data: { object: {
        id: 'followup', status: 'received', parentMessageId: 'parent', content: { type: 'text', text: 'Any update?' },
        sentBy: { id: 'human', kind: 'human' }, receivedBy: { id: 'agent', kind: 'agent' },
        space: { id: 'pho_space', platform: 'imessage', kind: 'direct' },
    } } }, { capture })
    await handleSpectrumMessage(inbound!.space, inbound!.message)
    expect(capture).toHaveBeenCalledTimes(1)
    expect(capture.mock.calls[0][0]).toMatchObject({ method: 'sendText', args: {
        text: expect.stringMatching(/GitHub.*putting.*together.*No fresh update/),
    } })
    expect(write).not.toHaveBeenCalled()
})

it('refuses incomplete snapshots and never silently retargets an unmatched thread', async () => {
    for (let i = 0; i < 61; i++) stage('run-' + i, 'tool')
    expect(await ask('task status')).toMatch(/can’t check/)
    expect(await ask('status', '')).toMatch(/couldn’t match/)
    expect(await ask('status', 'unknown')).toMatch(/No task record/)
})

it.each(['@Vic status', 'yes', 'status of my flight', 'follow up on the task by emailing Bob', 'keep going'])(
    'leaves other requests alone: %s', async text => {
        expect(await taskProgress(chat, text, 'current')).toBeNull()
    })
