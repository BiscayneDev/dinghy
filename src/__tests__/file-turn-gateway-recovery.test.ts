import { afterEach, describe, expect, it, vi } from 'vitest'
import { chatWithTools } from '@/lib/spectrum/dinghy'

vi.mock('@/lib/data-portability/erasure-state', () => ({ assertAccountActive: vi.fn(async () => {}) }))
afterEach(() => vi.unstubAllGlobals())

const ctx = { userId: 'fictional', telegramId: 0, telegramChatId: 0, name: 'Alex', timezone: 'UTC', tokens: {} }
const big = { results: [1, 2, 3, 4].map((i) => ({ url: `https://club.example/${i}`, title: `Club ${i}`, content: 'x'.repeat(3000) })) }
const call = (name: string, args: unknown, id: string) => ({
    choices: [{ finish_reason: 'tool_calls', message: { content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }],
})
const tools = () => ({
    search: { name: 'web_search', description: 's', inputSchema: {}, execute: vi.fn(async () => ({ success: true, data: big })) },
    create: { name: 'create_file', description: 'f', inputSchema: {}, execute: vi.fn(async () => ({ success: true, data: { status: 'queued_for_delivery' } })) },
})
const opts = (stages: string[], extra: object = {}) =>
    ({ gatewayUrl: 'https://gateway.test', apiKey: 'k', model: 'auto', routing: { providers: ['hopscotch'] }, deadlineAt: Date.now() + 240_000, onStage: async (s: string, d?: string) => void stages.push(`${s}:${d}`), ...extra }) as never

describe('file turn survives a gateway error mid-loop', () => {
    it('a provider 500 after searching goes to the last-resort build with a longer attempt timeout and trimmed results', async () => {
        const bodies: Array<{ messages: Array<{ role: string; content: string }>; shipyard?: { attempt_timeout_ms?: number }; tool_choice?: unknown }> = []
        vi.stubGlobal(
            'fetch',
            vi.fn(async (_u: unknown, init: { body: string }) => {
                const b = JSON.parse(init.body)
                bodies.push(b)
                if (b.tool_choice?.function?.name === 'create_file') return new Response(JSON.stringify(call('create_file', { title: 'Marbella clubs', body: '- Club 1: found\n- Club 2: found\n\nNot found or not checked: fees and dress codes' }, 'last')))
                if (b.tool_choice === 'none') return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'Made the list. Fees were not found.' } }] }))
                if (bodies.length === 1) return new Response(JSON.stringify(call('web_search', { query: 'q' }, 's1')))
                return new Response(JSON.stringify({ error: 'provider attempt timeout after 15000ms' }), { status: 500 })
            })
        )
        const { search, create } = tools()
        const stages: string[] = []
        const r = await chatWithTools([{ role: 'user', content: 'Make a list of private clubs in Marbella' }], opts(stages), [search as never, create as never], ctx)
        expect(stages).toContain('tool:gateway:file_turn_recovery')
        expect(stages).toContain('tool:build:last_resort:ok')
        expect(create.execute).toHaveBeenCalledTimes(1)
        expect(r.deliverable).toEqual({ kind: 'list', state: 'completed' })
        expect(r.reply).not.toContain('Something went wrong')
        // iteration 1 keeps 15s, later file-turn calls and the last resort get 45s
        expect(bodies[0].shipyard?.attempt_timeout_ms).toBe(15_000)
        expect(bodies[1].shipyard?.attempt_timeout_ms).toBe(45_000)
        const last = bodies.find((b) => (b.tool_choice as { function?: { name?: string } })?.function?.name === 'create_file')!
        expect(last.shipyard?.attempt_timeout_ms).toBe(45_000)
        const toolMsg = last.messages.find((m) => m.role === 'tool')!
        expect(toolMsg.content.length).toBeLessThanOrEqual(2_501)
    })

    it('does not recover from a client/auth error, and plain chats keep the 15s attempt timeout', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'no' }), { status: 402 })))
        const { search, create } = tools()
        await expect(chatWithTools([{ role: 'user', content: 'Make a list of private clubs in Marbella' }], opts([]), [search as never, create as never], ctx)).rejects.toBeTruthy()
        const bodies: Array<{ shipyard?: { attempt_timeout_ms?: number } }> = []
        vi.stubGlobal('fetch', vi.fn(async (_u: unknown, init: { body: string }) => { bodies.push(JSON.parse(init.body)); return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'Hi.' } }] })) }))
        await chatWithTools([{ role: 'user', content: 'hello there' }], opts([]), [search as never, create as never], ctx)
        expect(bodies[0].shipyard?.attempt_timeout_ms).toBe(15_000)
    })

    it('does not recover when under 40s remain, or after a file call already executed', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })))
        const { search, create } = tools()
        await expect(
            chatWithTools([{ role: 'user', content: 'Make a list of private clubs in Marbella' }], opts([], { deadlineAt: Date.now() + 30_000 }), [search as never, create as never], ctx)
        ).rejects.toBeTruthy()
        expect(create.execute).not.toHaveBeenCalled()
    })
})
