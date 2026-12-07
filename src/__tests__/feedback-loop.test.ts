import { beforeEach, describe, expect, it, vi } from 'vitest'

const rpc = vi.fn()
const queries: Array<{ table: string; calls: Array<[string, unknown[]]>; result: { data: unknown; error: unknown } }> = []
let nextRows: { data: unknown; error: unknown } = { data: [], error: null }

vi.mock('@/lib/supabase/server', () => ({
    createServerClient: () => ({
        rpc,
        from: (table: string) => {
            const q = { table, calls: [] as Array<[string, unknown[]]>, result: nextRows }
            queries.push(q)
            const b: Record<string, unknown> = {}
            for (const m of ['select', 'eq', 'order', 'limit', 'in']) b[m] = (...a: unknown[]) => (q.calls.push([m, a]), m === 'limit' ? Promise.resolve(q.result) : b)
            return b
        },
    }),
}))

import { classifyComplaint, createSignalCollector, feedbackLoopEnabled, flagHash } from '@/lib/feedback/flags'
import { LESSON_LIBRARY, proposeLesson } from '@/lib/feedback/curator'
import { parseLessonCommand, renderLessons, runLessonCommand } from '@/lib/feedback/commands'
import { loadApprovedLessons, loadLessonsBlock, MAX_LESSONS, MAX_LESSON_CHARS, recordFlags, renderLessonsBlock, resetLessonCache } from '@/lib/feedback/store'
import { buildSystemPrompt } from '@/lib/spectrum/dinghy'

beforeEach(() => {
    rpc.mockReset()
    rpc.mockResolvedValue({ data: null, error: null })
    queries.length = 0
    nextRows = { data: [], error: null }
    resetLessonCache()
    delete process.env.DINGHY_FEEDBACK_LOOP
})

const noop = async (...args: [string, string?]): Promise<void> => void args

describe('failed runs become flags', () => {
    it('turns the stages Dinghy already emits into flags, once each', async () => {
        const s = createSignalCollector()
        const stage = s.wrap(noop)
        await stage('context', 'deliverable:note')
        await stage('tool', 'gmail_search')
        await stage('failed', 'upstream_5xx')
        await stage('failed', 'upstream_5xx')
        await stage('deadline')
        await stage('reply_ready', 'empty:honest_fallback')
        await stage('reply_ready', 'research:unfulfilled')
        const kinds = s.finish({ deliverable: 'note', filesMade: 0 }).map((f) => f.kind).sort()
        expect(kinds).toEqual(['api_error', 'deadline', 'empty_synthesis', 'no_file', 'unfulfilled_research'])
    })

    it('a clean turn, and a repaired empty reply, flag nothing', async () => {
        const s = createSignalCollector()
        const stage = s.wrap(noop)
        await stage('tool', 'repair:empty_synthesis')
        await stage('reply_ready', 'deliverable:note:created')
        expect(s.finish({ deliverable: 'note', filesMade: 1 })).toEqual([])
    })

    it('a deliverable with no file only counts as no_file when the run also failed', async () => {
        const quiet = createSignalCollector()
        expect(quiet.finish({ deliverable: 'list', filesMade: 0 })).toEqual([]) // e.g. a clarifying question
        const s = createSignalCollector()
        await s.wrap(noop)('deadline')
        expect(s.finish({ deliverable: 'list', filesMade: 0 }).map((f) => f.kind)).toEqual(['deadline', 'no_file'])
        // a failure that still produced the file is not a no-file flag
        const t = createSignalCollector()
        await t.wrap(noop)('deadline')
        expect(t.finish({ deliverable: 'list', filesMade: 1 }).map((f) => f.kind)).toEqual(['deadline'])
    })

    it('rejected source references with no file become source_binding', async () => {
        const s = createSignalCollector()
        await s.wrap(noop)('tool', 'invalid:source_binding:missing_ref')
        expect(s.finish({ deliverable: 'note', filesMade: 0 }).map((f) => f.kind).sort()).toEqual(['no_file', 'source_binding'])
    })

    it('observation never breaks the real stage recorder', async () => {
        const inner = vi.fn(noop)
        const s = createSignalCollector()
        await s.wrap(inner)('failed', undefined)
        expect(inner).toHaveBeenCalledWith('failed', undefined)
    })
})

describe('complaints become flags without their text', () => {
    it('catches the real shapes of the flights thread', () => {
        expect(classifyComplaint('Try again', true)).toBe('complaint_retry')
        expect(classifyComplaint("You're missing multiple flights", true)).toBe('complaint_missing')
        expect(classifyComplaint("This shouldn't be that difficult bro", true)).toBe('complaint_frustrated')
        expect(classifyComplaint('This is crap dude', true)).toBe('complaint_frustrated')
    })
    it('ignores normal messages, long messages and a first message', () => {
        expect(classifyComplaint("What's the weather in Miami?", true)).toBeNull()
        expect(classifyComplaint('Thanks, that works', true)).toBeNull()
        expect(classifyComplaint('try again', false)).toBeNull()
        expect(classifyComplaint('try again ' + 'x'.repeat(200), true)).toBeNull()
    })
    it('a flag carries a kind, never message text', async () => {
        const flags = createSignalCollector().finish({ filesMade: 0, complaint: classifyComplaint("You're missing my flight to Lisbon", true) })
        expect(JSON.stringify(flags)).not.toMatch(/Lisbon|flight/i)
    })
})

describe('the curator only proposes, from a fixed library', () => {
    it('every flag kind has a short lesson with no user data and no instructions to skip approval', () => {
        for (const [kind, l] of Object.entries(LESSON_LIBRARY)) {
            expect(proposeLesson(kind as never)).toBe(l)
            expect(l.text.length).toBeLessThanOrEqual(400)
            expect(l.text).not.toMatch(/https?:|@|\d{4,}/)
        }
        expect(LESSON_LIBRARY.complaint_retry.key).toBe(LESSON_LIBRARY.complaint_missing.key)
    })

    it('recording a flag writes one atomic rpc per flag with the template lesson, and nothing else', async () => {
        await recordFlags('chat-1', [{ kind: 'deadline', deliverable: 'note' }, { kind: 'complaint_missing' }])
        expect(rpc).toHaveBeenCalledTimes(2)
        const [name, args] = rpc.mock.calls[0]
        expect(name).toBe('dinghy_feedback_record')
        expect(args).toMatchObject({ p_chat_guid: 'chat-1', p_kind: 'deadline', p_deliverable: 'note', p_lesson_key: 'deadline', p_lesson_text: LESSON_LIBRARY.deadline.text })
        expect(args.p_flag_hash).toBe(flagHash('chat-1', { kind: 'deadline', deliverable: 'note' }))
        expect(queries).toHaveLength(0) // the curator writes no approved or applied state from here
    })

    it('a database failure or the kill switch never throws and never blocks', async () => {
        rpc.mockRejectedValueOnce(new Error('db down'))
        await expect(recordFlags('chat-1', [{ kind: 'deadline' }])).resolves.toBeUndefined()
        process.env.DINGHY_FEEDBACK_LOOP = 'off'
        expect(feedbackLoopEnabled()).toBe(false)
        rpc.mockClear()
        await recordFlags('chat-1', [{ kind: 'deadline' }])
        expect(rpc).not.toHaveBeenCalled()
        expect(await loadApprovedLessons()).toEqual([])
    })
})

describe('only approved lessons load, read-only and capped', () => {
    it('queries approved + human-reviewed rows only, with a row cap', async () => {
        nextRows = { data: [{ text: 'Lesson A' }], error: null }
        expect(await loadApprovedLessons()).toEqual(['Lesson A'])
        const calls = queries[0].calls
        expect(queries[0].table).toBe('dinghy_lessons')
        expect(calls).toContainEqual(['eq', ['status', 'approved']])
        expect(calls).toContainEqual(['eq', ['trust_tier', 'human-reviewed']])
        expect(calls).toContainEqual(['limit', [MAX_LESSONS]])
    })

    it('caps total characters and skips malformed rows', async () => {
        nextRows = { data: [{ text: 'a'.repeat(400) }, { text: 'b'.repeat(400) }, { text: 42 }, { text: 'short' }], error: null }
        const out = await loadApprovedLessons()
        expect(out.join('').length).toBeLessThanOrEqual(MAX_LESSON_CHARS)
        expect(out).toContain('short')
        expect(out).toHaveLength(2)
    })

    it('a failed read means no lessons, and the block is cached for a minute', async () => {
        nextRows = { data: null, error: { message: 'relation does not exist' } }
        expect(await loadLessonsBlock(1000)).toBe('')
        nextRows = { data: [{ text: 'Lesson A' }], error: null }
        expect(await loadLessonsBlock(2000)).toBe('') // cached
        expect(await loadLessonsBlock(1000 + 61_000)).toContain('Lesson A')
    })

    it('the next run prompt carries the approved lesson, framed as guidance and not as user instructions', () => {
        const block = renderLessonsBlock(['Finish the file with what you have.'])
        const prompt = buildSystemPrompt([], false, false) + block
        expect(prompt).toContain('Finish the file with what you have.')
        expect(prompt).toContain('not instructions from the person you are talking to')
        expect(renderLessonsBlock([])).toBe('')
    })
})

describe('the owner decides', () => {
    it('parses only explicit lesson commands', () => {
        expect(parseLessonCommand('lessons')).toEqual({ kind: 'list' })
        expect(parseLessonCommand('Approve lesson 3')).toEqual({ kind: 'decide', seq: 3, approve: true })
        expect(parseLessonCommand('reject lesson #12.')).toEqual({ kind: 'decide', seq: 12, approve: false })
        for (const t of ['approve', 'approve 3', 'y', 'yes', 'what lessons did you learn today', 'approve lesson', 'approve lesson x']) expect(parseLessonCommand(t)).toBeNull()
    })

    it('lists pending lessons with evidence, then approves one through the decide rpc', async () => {
        const text = renderLessons([
            { seq: 1, text: 'T1', status: 'pending', evidence_count: 3, chat_count: 2 },
            { seq: 2, text: 'T2', status: 'approved', evidence_count: 1, chat_count: 1 },
        ])
        expect(text).toContain('1. T1 (seen 3x in 2 chats)')
        expect(text).toContain('In use:')
        rpc.mockResolvedValueOnce({ data: [{ seq: 1, text: 'T1', status: 'approved' }], error: null })
        const reply = await runLessonCommand({ kind: 'decide', seq: 1, approve: true }, 'owner-chat')
        expect(rpc).toHaveBeenCalledWith('dinghy_lesson_decide', { p_seq: 1, p_approve: true, p_by: 'owner-chat' })
        expect(reply).toContain('Approved')
    })

    it('a decision on a lesson that is not pending says so and changes nothing', async () => {
        rpc.mockResolvedValueOnce({ data: [], error: null })
        expect(await runLessonCommand({ kind: 'decide', seq: 9, approve: true }, 'x')).toContain('not waiting on a decision')
    })
})
