import { readFileSync } from 'fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PROGRESS_AFTER_MS, progressMessage, startTurnProgress, toolKind } from '@/lib/spectrum/turn-progress'
import { chatWithTools } from '@/lib/spectrum/dinghy'

vi.mock('@/lib/data-portability/erasure-state', () => ({ assertAccountActive: async () => {} }))
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('progress message', () => {
    it('says what was done and what is happening now', () => {
        const msg = progressMessage({ order: ['email', 'calendar', 'search'], searches: 3, fetches: 2, last: 'search' })
        expect(msg).toBe("Still on it. So far I've looked through your email and your calendar, run 3 searches and read 2 pages. Right now I'm searching the web. I'll text you the answer as soon as it's pulled together.")
    })
    it('handles a single search and no work yet', () => {
        expect(progressMessage({ order: ['search'], searches: 1, fetches: 0, last: 'search' })).toContain('run 1 search.')
        expect(progressMessage({ order: [], searches: 0, fetches: 0, last: null })).toMatch(/^Still on it\./)
    })
    it('stays plain: no markdown, no em dashes, no apology or "can\'t"', () => {
        const all = ['gmail_search', 'gcal_list_events', 'web_search', 'web_fetch', 'find_places', 'create_file', 'computer_run', 'github_list_prs', 'wallet_balance', 'health_sleep', 'x_search', 'weather']
        for (const name of all) {
            const k = toolKind(name)!
            const msg = progressMessage({ order: [k], searches: 1, fetches: 1, last: k })
            expect(msg).not.toMatch(/[*_`#—–]|sorry|can't|cannot/i)
        }
    })
    it('maps tool names to kinds and ignores internal ones', () => {
        expect(toolKind('gmail_read')).toBe('email')
        expect(toolKind('gcal_find_free_time')).toBe('calendar')
        expect(toolKind('more_tools')).toBeNull()
        expect(toolKind('memory_search')).toBeNull()
    })
})

describe('progress timing', () => {
    it('sends once after the delay, with what has run by then', async () => {
        vi.useFakeTimers()
        const send = vi.fn(async (_t: string) => {})
        const p = startTurnProgress(send)
        p.note('web_search')
        await vi.advanceTimersByTimeAsync(PROGRESS_AFTER_MS - 1)
        expect(send).not.toHaveBeenCalled()
        p.note('web_fetch')
        await vi.advanceTimersByTimeAsync(1)
        expect(send).toHaveBeenCalledTimes(1)
        expect(send.mock.calls[0][0]).toContain('run 1 search and read 1 page')
        await vi.advanceTimersByTimeAsync(PROGRESS_AFTER_MS * 5)
        await p.stop()
        expect(send).toHaveBeenCalledTimes(1)
    })
    it('sends nothing when the turn answers first', async () => {
        vi.useFakeTimers()
        const send = vi.fn(async (_t: string) => {})
        const p = startTurnProgress(send)
        await vi.advanceTimersByTimeAsync(PROGRESS_AFTER_MS - 1000)
        await p.stop()
        await vi.advanceTimersByTimeAsync(PROGRESS_AFTER_MS * 2)
        expect(send).not.toHaveBeenCalled()
    })
    it('stop waits for an in-flight send so the final reply goes out after it', async () => {
        vi.useFakeTimers()
        const order: string[] = []
        let release!: () => void
        const send = vi.fn(() => new Promise<void>((r) => { release = () => { order.push('progress'); r() } }))
        const p = startTurnProgress(send)
        await vi.advanceTimersByTimeAsync(PROGRESS_AFTER_MS)
        const stopped = p.stop().then(() => order.push('final'))
        release()
        await stopped
        expect(order).toEqual(['progress', 'final'])
    })
    it('a failing send never throws into the turn', async () => {
        vi.useFakeTimers()
        const p = startTurnProgress(async () => { throw new Error('send down') })
        await vi.advanceTimersByTimeAsync(PROGRESS_AFTER_MS)
        await expect(p.stop()).resolves.toBeUndefined()
    })
})

describe('tool loop feeds the tracker', () => {
    it('reports each tool the loop runs, by name', async () => {
        const replies = [
            { choices: [{ finish_reason: 'tool_calls', message: { content: null, tool_calls: [{ id: 'a', function: { name: 'web_search', arguments: '{}' } }] } }] },
            { choices: [{ finish_reason: 'stop', message: { content: 'Done.' } }] },
        ]
        let n = 0
        vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(replies[n++] ?? replies[1]))))
        const names: string[] = []
        const search = { name: 'web_search', description: 'x', inputSchema: { type: 'object' }, execute: vi.fn(async () => ({ success: true, data: {} })) }
        await chatWithTools(
            [{ role: 'user', content: 'hello' }],
            { gatewayUrl: 'https://gateway.test', apiKey: 'test', model: 'test', onToolCall: (x) => names.push(x) },
            [search as never],
            { userId: 'u', telegramId: 0, telegramChatId: 0, name: 'A', timezone: 'UTC', tokens: {} },
        )
        expect(names).toEqual(['web_search'])
    })
})

describe('handler wiring', () => {
    const handler = readFileSync('src/lib/spectrum/handler.ts', 'utf8')
    it('starts one tracker per turn and feeds it from the tool loop', () => {
        expect(handler.match(/startTurnProgress\(/g)).toHaveLength(1)
        expect(handler).toContain('onToolCall: (name: string) => progress.note(name)')
    })
    it('stops it before the answer, the failure notice and in finally', () => {
        expect(handler.match(/await progress\.stop\(\)/g)!.length).toBe(3)
        expect(handler.indexOf('await progress.stop()')).toBeLessThan(handler.indexOf("await onStage('reply_attempted'"))
    })
    it('does not save the interim text to history or the outbox', () => {
        expect(handler).toContain('(t) => space.send(toPlainText(t))')
    })
})
