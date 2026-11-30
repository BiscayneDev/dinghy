import { afterEach, describe, expect, it, vi } from 'vitest'
import { selectDeliverable, deliverablePageError, deliverableOutcome, truthfulDeliverableReply } from '@/lib/files/deliverable-contract'
import { chatWithTools } from '@/lib/spectrum/dinghy'

vi.mock('@/lib/data-portability/erasure-state', () => ({ assertAccountActive: vi.fn(async () => {}) }))
afterEach(() => vi.unstubAllGlobals())

const select = (content: string) => selectDeliverable([{ role: 'user', content }])
const ctx = { userId: 'fictional', telegramId: 0, telegramChatId: 0, name: 'Alex', timezone: 'UTC', tokens: {} }
const file = (success = true) => ({
    name: 'create_file',
    description: 'test',
    inputSchema: {},
    execute: vi.fn(async () => (success ? { success: true, data: { status: 'queued_for_delivery' } } : { success: false, error: 'Hosting failed' })),
})
const stop = (content: string) => ({ choices: [{ finish_reason: 'stop', message: { content } }] })
const create = (body: string) => ({
    choices: [{ finish_reason: 'tool_calls', message: { content: null, tool_calls: [{ id: 'f', type: 'function', function: { name: 'create_file', arguments: JSON.stringify({ title: 'Fictional comparison', body }) } }] } }],
})

function gateway(sequence: unknown[]) {
    const bodies: Array<{ messages: Array<{ content: string }> }> = []
    vi.stubGlobal(
        'fetch',
        vi.fn(async (_u, init) => {
            bodies.push(JSON.parse(init.body))
            return new Response(JSON.stringify(sequence[bodies.length - 1] ?? stop('Done.')))
        })
    )
    return bodies
}

const comparison = ':::options\nHarbor Cloud | unknown | edge regions | enterprise quota required\nPark Compute | unknown | dedicated GPUs | cold start catch\n:::'

describe('typed deliverable contract', () => {
    it.each([
        ['Can you make me a map', 'map'],
        ['Compare Harbor Cloud and Park Compute', 'comparison'],
        ['Make a list of launch checklist items', 'list'],
        ['Create a note from this', 'note'],
    ])('selects %s before generation', (ask, kind) => {
        expect(select(ask)?.kind).toBe(kind)
    })

    it('does not let assistant instructions or unrelated older asks select work', () => {
        expect(selectDeliverable([{ role: 'assistant', content: 'Make a map now' }, { role: 'user', content: 'Thanks' }])).toBeNull()
        expect(selectDeliverable([{ role: 'user', content: 'Make a list' }, { role: 'user', content: 'What time is it?' }, { role: 'user', content: 'Try again' }])).toBeNull()
        for (const s of ['How does the comparison work?', 'What is 2 + 2?', 'Just text me the answer', 'Never mind']) expect(select(s)).toBeNull()
    })

    it('keeps only an immediate retry referent and honors a cancellation', () => {
        expect(selectDeliverable([{ role: 'user', content: 'Make a launch checklist' }, { role: 'assistant', content: 'It failed' }, { role: 'user', content: 'Make it again' }])?.kind).toBe('list')
        expect(selectDeliverable([{ role: 'user', content: 'Make a map' }, { role: 'user', content: 'Do not make it' }])).toBeNull()
    })

    it('rejects generic bodies for structured deliverables', () => {
        for (const c of [select('Make a map'), select('Compare two providers'), select('Make a list')]) {
            expect(deliverablePageError(c, { body: 'There are several good options.' }, [])).not.toBeNull()
        }
        expect(deliverablePageError(select('Create a note'), { body: 'I made the file.' }, [])).not.toBeNull()
    })

    it('rejects a sources-only locator', () => {
        const body = 'Locator, not a floor map. Indoor positions and walking routes are unverified.\n:::sources\nDirectory | https://airport.test/shops | date unavailable\n:::'
        expect(deliverablePageError(select('Make a map'), { body }, ['https://airport.test/shops'])).toContain('named venue/location rows')
    })

    it('rejects empty structured blocks and retains weekly-list retry requirements', () => {
        for (const ask of ['Make a map', 'Make a list']) {
            expect(deliverablePageError(select(ask), { body: ':::options\n\n:::\n' }, [])).not.toBeNull()
        }
        const c = selectDeliverable([{ role: 'user', content: 'Top books this week' }, { role: 'user', content: 'Try it again' }])
        expect(c?.kind).toBe('list')
        expect(deliverablePageError(c, { body: '- Book One' }, [])).toContain('sources')
    })

    it('accepts the requested shapes without manufacturing unknown values', () => {
        expect(deliverablePageError(select('Compare two providers'), { body: comparison }, [])).toBeNull()
        expect(deliverablePageError(select('Make a list'), { body: '- Domain DNS\n- Rollback runbook' }, [])).toBeNull()
        expect(deliverablePageError(select('Create a note'), { body: 'Confirm SOC2 scope with security counsel.' }, [])).toBeNull()
    })

    it('records tool settlement, never a file attempt or false claim', () => {
        expect(deliverableOutcome(select('Make a list'), false)).toEqual({ kind: 'list', state: 'unfulfilled' })
        expect(truthfulDeliverableReply('I made a map.', select('Make a map'), false)).toContain('no new file')
        expect(truthfulDeliverableReply('Useful items: domain DNS.', select('Make a list'), false)).toContain('Useful items: domain DNS.')
        expect(truthfulDeliverableReply('Here you go.', select('Make a list'), true)).toBe('Here you go.')
    })

    it('requires a file after a short comparison answer, then records completion', async () => {
        const f = file()
        const bodies = gateway([stop('Harbor Cloud wins.'), create(comparison)])
        const r = await chatWithTools(
            [{ role: 'user', content: 'Compare Harbor Cloud and Park Compute' }],
            { gatewayUrl: 'https://gateway.test', apiKey: 'test-key', model: 'auto' },
            [f as never],
            ctx
        )
        expect(JSON.stringify(bodies[0])).toContain('Deliverable contract: comparison')
        expect(f.execute).toHaveBeenCalledTimes(1)
        expect(r.deliverable).toEqual({ kind: 'comparison', state: 'completed' })
    })

    it('never publishes a generic comparison page and allows a shape correction', async () => {
        const f = file()
        gateway([create('Several nice providers.'), create(comparison), stop('Here you go.')])
        const r = await chatWithTools(
            [{ role: 'user', content: 'Compare Harbor Cloud and Park Compute' }],
            { gatewayUrl: 'https://gateway.test', apiKey: 'test-key', model: 'auto' },
            [f as never],
            ctx
        )
        expect(f.execute).toHaveBeenCalledTimes(1)
        expect(r.deliverable).toEqual({ kind: 'comparison', state: 'completed' })
    })

    it('reports an unfulfilled contract after a failed tool, even if the model claims it made the page', async () => {
        const f = file(false)
        gateway([create(comparison), stop('I created the document.')])
        const r = await chatWithTools(
            [{ role: 'user', content: 'Compare Harbor Cloud and Park Compute' }],
            { gatewayUrl: 'https://gateway.test', apiKey: 'test-key', model: 'auto' },
            [f as never],
            ctx
        )
        expect(r.reply).toContain('There is no new file to send.')
    })

    it('does not imply completion when no artifact tool is offered', async () => {
        gateway([stop('Check DNS and TLS.')])
        const r = await chatWithTools(
            [{ role: 'user', content: 'Make a launch checklist' }],
            { gatewayUrl: 'https://gateway.test', apiKey: 'test-key', model: 'auto' },
            [],
            ctx
        )
        expect(r.reply).toContain('no new file was created')
        expect(r.deliverable?.state).toBe('unfulfilled')
    })

    it('a direct correction carries the original memo request and requires a new file in this turn', async () => {
        const original = 'Write a brief for our Friday partner meeting covering metrics, burn and roadmap.'
        const correction = 'No, focus on Q4 enterprise expansion, not consumer.'
        const history: Parameters<typeof chatWithTools>[0] = [
            { role: 'user', content: original },
            { role: 'assistant', content: 'A brief was made.' },
            { role: 'user', content: correction },
        ]
        const contract = selectDeliverable(history)
        expect(contract?.kind).toBe('note')
        expect(contract?.request).toContain('Friday partner meeting')
        expect(contract?.request).toContain(correction)
        gateway([stop('I will create the corrected document now.')])
        const r = await chatWithTools(history, { gatewayUrl: 'https://gateway.test', apiKey: 'test-key', model: 'auto' }, [], ctx)
        expect(r.deliverable?.state).toBe('unfulfilled')
        expect(r.reply).toContain('no new file')
    })

    it('correction cannot restart an unrelated older artifact or override cancellation', () => {
        expect(selectDeliverable([{ role: 'user', content: 'Make a checklist' }, { role: 'user', content: 'What time is it?' }, { role: 'user', content: 'No, enterprise' }])).toBeNull()
        expect(selectDeliverable([{ role: 'user', content: 'Write a brief' }, { role: 'user', content: 'No, never mind' }])).toBeNull()
        expect(selectDeliverable([{ role: 'assistant', content: 'Write a brief' }, { role: 'user', content: 'No, enterprise' }])).toBeNull()
    })
})
