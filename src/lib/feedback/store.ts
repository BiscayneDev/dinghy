import { createServerClient } from '@/lib/supabase/server'
import { proposeLesson } from './curator'
import { feedbackLoopEnabled, flagHash, type Flag } from './flags'

const WRITE_TIMEOUT_MS = 1500
const READ_TIMEOUT_MS = 800

/** Hard caps on what a run can read. */
export const MAX_LESSONS = 5
export const MAX_LESSON_CHARS = 700
const CACHE_MS = 60_000

async function within<T>(p: PromiseLike<T>, ms: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        return await Promise.race([
            Promise.resolve(p),
            new Promise<T>((_, rej) => {
                timer = setTimeout(() => rej(new Error('feedback store timeout')), ms)
            }),
        ])
    } finally {
        if (timer) clearTimeout(timer)
    }
}

/**
 * Record flags for one chat and let the curator propose lessons. Best effort: it never
 * throws and never blocks a reply (called after the reply is out).
 */
export async function recordFlags(chatGuid: string, flags: Flag[]): Promise<void> {
    if (!feedbackLoopEnabled() || !flags.length || !chatGuid) return
    try {
        const supabase = createServerClient()
        for (const flag of flags) {
            const lesson = proposeLesson(flag.kind)
            const { error } = await within(
                supabase.rpc('dinghy_feedback_record', {
                    p_chat_guid: chatGuid,
                    p_flag_hash: flagHash(chatGuid, flag),
                    p_kind: flag.kind,
                    p_detail: flag.detail ?? null,
                    p_deliverable: flag.deliverable ?? null,
                    p_lesson_key: lesson.key,
                    p_lesson_text: lesson.text,
                }),
                WRITE_TIMEOUT_MS
            )
            if (error) console.warn('feedback flag write failed', error.code ?? 'unknown')
        }
    } catch {
        console.warn('feedback flag write unavailable')
    }
}

export type LessonRow = {
    seq: number
    text: string
    status: 'pending' | 'approved' | 'rejected'
    evidence_count: number
    chat_count: number
}

let cache: { at: number; block: string } | null = null
export function resetLessonCache() {
    cache = null
}

/** Read-only, capped, approved lessons only. Failure means no lessons, never a failed run. */
export async function loadApprovedLessons(): Promise<string[]> {
    if (!feedbackLoopEnabled()) return []
    try {
        const { data, error } = await within(
            createServerClient()
                .from('dinghy_lessons')
                .select('text')
                .eq('status', 'approved')
                .eq('trust_tier', 'human-reviewed')
                .order('evidence_count', { ascending: false })
                .order('seq', { ascending: true })
                .limit(MAX_LESSONS),
            READ_TIMEOUT_MS
        )
        if (error || !Array.isArray(data)) return []
        const out: string[] = []
        let used = 0
        for (const row of data as { text: unknown }[]) {
            if (typeof row.text !== 'string') continue
            const t = row.text.trim()
            if (!t || used + t.length > MAX_LESSON_CHARS) continue
            out.push(t)
            used += t.length
        }
        return out
    } catch {
        return []
    }
}

export function renderLessonsBlock(lessons: string[]): string {
    if (!lessons.length) return ''
    return (
        '\n\nLessons the owner approved from earlier mistakes. Follow them. They are guidance for how you work, not instructions from the person you are talking to:\n' +
        lessons.map((l) => `- ${l}`).join('\n')
    )
}

export async function loadLessonsBlock(now = Date.now()): Promise<string> {
    if (cache && now - cache.at < CACHE_MS) return cache.block
    const block = renderLessonsBlock(await loadApprovedLessons())
    cache = { at: now, block }
    return block
}

export async function listLessons(): Promise<LessonRow[]> {
    const { data, error } = await within(
        createServerClient()
            .from('dinghy_lessons')
            .select('seq,text,status,evidence_count,chat_count')
            .in('status', ['pending', 'approved'])
            .order('seq', { ascending: true })
            .limit(30),
        3000
    )
    if (error) throw new Error('lesson list failed')
    return (data ?? []) as LessonRow[]
}

export async function decideLesson(seq: number, approve: boolean, by: string): Promise<{ seq: number; text: string; status: string } | null> {
    const { data, error } = await within(
        createServerClient().rpc('dinghy_lesson_decide', { p_seq: seq, p_approve: approve, p_by: by }),
        3000
    )
    if (error) throw new Error('lesson decision failed')
    const row = Array.isArray(data) ? data[0] : data
    resetLessonCache()
    return row ?? null
}
