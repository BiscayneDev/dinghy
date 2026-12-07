import { afterEach, describe, expect, it, vi } from 'vitest'
import { selectDeliverable, stickyDeliverable } from '@/lib/files/deliverable-contract'
import { chatWithTools, EARLY_BUILD_ITERATION } from '@/lib/spectrum/dinghy'

vi.mock('@/lib/data-portability/erasure-state', () => ({ assertAccountActive: vi.fn(async () => {}) }))
afterEach(() => vi.unstubAllGlobals())

const ctx = { userId: 'fictional', telegramId: 0, telegramChatId: 0, name: 'Alex', timezone: 'UTC', tokens: {} }
const u = (content: string) => ({ role: 'user' as const, content })
const a = (content: string) => ({ role: 'assistant' as const, content })

// The real shape of the flights thread: the first ask built a file, every retry lost the contract.
const thread = [
    u('Can you pull my flights for the rest of the year?'),
    a('Two AA flights left this year. I put it in a one-pager.'),
    a('[file: Remaining 2026 Flights] https://example.invalid/page'),
    u("You're missing multiple flights"),
    a('You are right. Are any booked from a different email?'),
]

describe('follow-ups keep the deliverable contract', () => {
    it('keeps it for "you\'re missing", an answer to its question, a retry and a short complaint after a failure notice', () => {
        expect(selectDeliverable(thread)?.kind).toBe('note')
        expect(selectDeliverable(thread)?.request).toContain('pull my flights')
        const answered = [...thread, u('All American and halsey.huth@gmail.com')]
        expect(selectDeliverable(answered)?.request).toContain('All American')
        const failed = [...answered, a('This run hit its time limit before I finished the request.'), u('Try again with my flights')]
        expect(selectDeliverable(failed)?.request).toContain('pull my flights')
        const complaint = [...failed, a('I ran out of time before I had an answer I would stand behind.'), u("This shouldn't be that difficult bro")]
        expect(selectDeliverable(complaint)?.request).toContain('pull my flights')
    })

    it('keeps the kind of an explicit earlier ask', () => {
        const h = [u('Make a list of launch checklist items'), a('Here is a draft.'), u('add two more about DNS')]
        expect(selectDeliverable(h)?.kind).toBe('list')
    })

    it('does not stick to new questions, thanks, cancellations or threads with no deliverable', () => {
        expect(selectDeliverable([...thread, u("What's the weather in Miami?")])).toBeNull()
        expect(selectDeliverable([...thread, u('Thanks!')])).toBeNull()
        expect(selectDeliverable([...thread, u('never mind, forget it')])).toBeNull()
        expect(stickyDeliverable([u('What is the capital of France?'), a('Paris. Want more?'), u('try again')])).toBeNull()
        expect(stickyDeliverable([u('hi'), a('Hey. What do you need?'), u('a haircut')])).toBeNull()
    })
})

describe('requested files are built early', () => {
    it('stops searching after a few rounds and forces create_file with a gaps section', async () => {
        const bodies: Array<{ tools?: Array<{ function: { name: string } }>; tool_choice?: unknown; messages: Array<{ content: string }> }> = []
        const call = (name: string, args: unknown) => ({
            choices: [{ finish_reason: 'tool_calls', message: { content: null, tool_calls: [{ id: `c${bodies.length}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }],
        })
        vi.stubGlobal(
            'fetch',
            vi.fn(async (_u, init) => {
                const b = JSON.parse(init.body)
                bodies.push(b)
                const names = (b.tools ?? []).map((t: { function: { name: string } }) => t.function.name)
                if (names.length === 1 && names[0] === 'create_file') return new Response(JSON.stringify(call('create_file', { title: 'Flights', body: '- AA 1 MIA to LGA\n- AA 2 LGA to MIA\n\nNot found or not checked: other airlines' })))
                if (bodies.length > EARLY_BUILD_ITERATION) return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'Built the list.' } }] }))
                return new Response(JSON.stringify(call('gmail_search', { q: 'flight' })))
            })
        )
        const search = { name: 'gmail_search', description: 's', inputSchema: {}, execute: vi.fn(async () => ({ success: true, data: { emails: [] } })) }
        const create = { name: 'create_file', description: 'f', inputSchema: {}, execute: vi.fn(async () => ({ success: true, data: { status: 'queued_for_delivery' } })) }
        const stages: string[] = []
        const r = await chatWithTools(
            [u('Make a list of all my remaining flights this year')],
            { gatewayUrl: 'https://gateway.test', apiKey: 'k', model: 'auto', onStage: async (s: string, d?: string) => void stages.push(`${s}:${d}`) } as never,
            [search as never, create as never],
            ctx
        )
        expect(search.execute).toHaveBeenCalledTimes(EARLY_BUILD_ITERATION - 1)
        expect(create.execute).toHaveBeenCalledTimes(1)
        expect(stages).toContain('tool:build:early')
        const build = bodies[EARLY_BUILD_ITERATION - 1]
        expect(build.tools?.map((t) => t.function.name)).toEqual(['create_file'])
        expect(build.tool_choice).toMatchObject({ function: { name: 'create_file' } })
        expect(JSON.stringify(build.messages)).toContain('Not found or not checked')
        expect(bodies).toHaveLength(EARLY_BUILD_ITERATION + 1)
        expect(r.reply).toContain('Built the list')
        expect(r.deliverable).toEqual({ kind: 'list', state: 'completed' })
    })
})
