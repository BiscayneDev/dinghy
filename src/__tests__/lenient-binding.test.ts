import { afterEach, describe, expect, it, vi } from 'vitest'
import { SourceRecords, bindFileSourcesLenient, LENIENT_SOURCES_HEADING } from '@/lib/files/source-records'
import { chatWithTools } from '@/lib/spectrum/dinghy'

vi.mock('@/lib/data-portability/erasure-state', () => ({ assertAccountActive: vi.fn(async () => {}) }))
afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

const ctx = { userId: 'fictional', telegramId: 0, telegramChatId: 0, name: 'Alex', timezone: 'UTC', tokens: {} }
const hits = { results: [{ url: 'https://club.example/one', title: 'Club One', content: 'Club One is a members club with a rooftop bar.' }, { url: 'https://club.example/two', title: 'Club Two', content: 'Club Two hosts weekly dinners.' }] }
const records = () => {
    const r = new SourceRecords()
    r.capture('web_search', hits, '2026-12-06T00:00:00Z')
    return r
}

describe('bindFileSourcesLenient', () => {
    it('keeps bindings that resolve, drops ones that do not, and appends a labeled source list', () => {
        const out = bindFileSourcesLenient({ title: 'Clubs', body: 'See {{source:src1.url}} and {{source:src9.url}} and {{source:src1.content:0:9999}}.' }, records())
        expect('error' in out).toBe(false)
        const body = (out as { input: { body: string } }).input.body
        expect(body).toContain('See https://club.example/one and  and .')
        expect(body).not.toContain('{{source:')
        expect(body).toContain(LENIENT_SOURCES_HEADING)
        expect(body).toContain('not checked against them word for word')
        expect(body).toContain('https://club.example/two')
        expect((out as { dropped: number }).dropped).toBe(2)
    })

    it('publishes plain text with the list when the model wrote no bindings at all', () => {
        const out = bindFileSourcesLenient({ title: 'Clubs', body: 'Club One looks good.' }, records()) as { input: { body: string } }
        expect(out.input.body.startsWith('Club One looks good.')).toBe(true)
        expect(out.input.body).toContain('https://club.example/one')
    })

    it('still refuses an empty body', () => {
        expect('error' in bindFileSourcesLenient({ title: 'x', body: '  ' }, records())).toBe(true)
    })
})

const call = (name: string, args: unknown, id: string) => ({
    choices: [{ finish_reason: 'tool_calls', message: { content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }],
})
const tools = () => {
    const search = { name: 'web_search', description: 's', inputSchema: {}, execute: vi.fn(async () => ({ success: true, data: hits })) }
    const create = { name: 'create_file', description: 'f', inputSchema: {}, execute: vi.fn(async () => ({ success: true, data: { status: 'queued_for_delivery' } })) }
    return { search, create }
}

describe('researched file after a failed binding repair', () => {
    it('publishes the file with plain text and a labeled source list instead of ending with no file', async () => {
        const seq = [
            call('web_search', { query: 'private clubs Marbella' }, 'a'),
            call('create_file', { title: 'Marbella clubs', body: '- Club One {{source:src9.url}}\n- Club Two' }, 'b'),
            call('create_file', { title: 'Marbella clubs', body: '- Club One {{source:src1.content:0:9999}}\n- Club Two' }, 'c'),
            { choices: [{ finish_reason: 'stop', message: { content: 'Here is the note.' } }] },
        ]
        let n = 0
        vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(seq[n++] ?? seq[3]))))
        const { search, create } = tools()
        const stages: string[] = []
        const r = await chatWithTools(
            [{ role: 'user', content: 'Write me a note about private clubs in Marbella' }],
            { gatewayUrl: 'https://gateway.test', apiKey: 'k', model: 'auto', onStage: async (s: string, d?: string) => void stages.push(`${s}:${d}`) } as never,
            [search as never, create as never],
            ctx
        )
        expect(create.execute).toHaveBeenCalledTimes(1)
        const body = (create.execute.mock.calls[0] as unknown as [{ body: string }])[0].body
        expect(body).toContain('- Club One')
        expect(body).not.toContain('{{source:')
        expect(body).toContain(LENIENT_SOURCES_HEADING)
        expect(body).toContain('https://club.example/one')
        expect(stages.some((s) => s.startsWith('tool:binding:lenient_fallback:'))).toBe(true)
        expect(r.deliverable).toEqual({ kind: 'note', state: 'completed' })
    })

    it('a file turn is not cut at 25s after its searches; it gets the remaining window', async () => {
        vi.useFakeTimers()
        vi.setSystemTime(0)
        let n = 0
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => {
                n++
                if (n === 1) return new Response(JSON.stringify(call('web_search', { query: 'q' }, 'a')))
                if (n === 2) {
                    await new Promise((res) => setTimeout(res, 40_000))
                    return new Response(JSON.stringify(call('create_file', { title: 'Plan', body: '- Day 1 at {{source:src1.url}}' }, 'b')))
                }
                return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'Done.' } }] }))
            })
        )
        const { search, create } = tools()
        const pending = chatWithTools(
            [{ role: 'user', content: 'Write me a note about private clubs in Marbella' }],
            { gatewayUrl: 'https://gateway.test', apiKey: 'k', model: 'auto', deadlineAt: 240_000 } as never,
            [search as never, create as never],
            ctx
        )
        await vi.advanceTimersByTimeAsync(41_000)
        const r = await pending
        expect(create.execute).toHaveBeenCalledTimes(1)
        expect(r.deliverable).toEqual({ kind: 'note', state: 'completed' })
    })
})

describe('last-resort file build', () => {
    it('makes the file when shape validation exhausted without one, instead of replying "not completed"', async () => {
        let forcedFiles = 0
        vi.stubGlobal(
            'fetch',
            vi.fn(async (_u: unknown, init: { body: string }) => {
                const b = JSON.parse(init.body)
                if (b.tool_choice?.function?.name === 'create_file') {
                    forcedFiles++
                    // First two attempts are prose (fail the list shape check); the last-resort attempt is a real list.
                    const body = forcedFiles <= 2 ? 'Several private clubs exist in Marbella and they are all quite nice places to visit.' : '- Club One: rooftop bar\n- Club Two: weekly dinners\n\nNot found or not checked: membership fees'
                    return new Response(JSON.stringify(call('create_file', { title: 'Clubs', body }, `f${forcedFiles}`)))
                }
                if (b.tool_choice === 'none') return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'Made the file. Fees were not found.' } }] }))
                return new Response(JSON.stringify(call('web_search', { query: 'q' }, `s${Math.random()}`)))
            })
        )
        const { search, create } = tools()
        search.execute = vi.fn(async () => ({ success: true, data: { results: [] } })) as never
        const stages: string[] = []
        const r = await chatWithTools(
            [{ role: 'user', content: 'Make a list of private clubs in Marbella' }],
            { gatewayUrl: 'https://gateway.test', apiKey: 'k', model: 'auto', onStage: async (s: string, d?: string) => void stages.push(`${s}:${d}`) } as never,
            [search as never, create as never],
            ctx
        )
        expect(stages).toContain('tool:build:last_resort:ok')
        expect(create.execute).toHaveBeenCalledTimes(1)
        expect((create.execute.mock.calls[0] as unknown as [{ body: string }])[0].body).toContain('Not found or not checked')
        expect(r.deliverable).toEqual({ kind: 'list', state: 'completed' })
        expect(r.reply).not.toContain("wasn't completed")
    })
})
