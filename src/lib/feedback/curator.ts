import type { FlagKind } from './flags'

/**
 * The curator (Beacon shape: a curator only ever PROPOSES). Deterministic: a fixed
 * library maps a flag kind to a short lesson. No model call, no user text, so nothing
 * private can reach a lesson and a Dinghy request never waits on a curator.
 */
export type LessonTemplate = { key: string; text: string }

const RETRY_MISSING =
    'When the user retries or says something is missing, check the gap they named first, use what they already told you, and do not ask a question they already answered.'

export const LESSON_LIBRARY: Record<FlagKind, LessonTemplate> = {
    api_error: {
        key: 'api_error',
        text: 'When a tool or model step fails, retry once with a narrower step and say what was not checked. Never end with only "try again".',
    },
    deadline: {
        key: 'deadline',
        text: 'Watch the clock: by about half the time, stop searching and answer, or build the file, from what you have. State the gaps.',
    },
    empty_synthesis: {
        key: 'empty_synthesis',
        text: 'Always end with a written answer from what you found, even a partial one. Say what is missing instead of going quiet.',
    },
    no_file: {
        key: 'no_file',
        text: 'When a file was asked for, make it with what you have, with a "Not found or not checked" section. Never reply that it was not completed.',
    },
    source_binding: {
        key: 'source_binding',
        text: 'If source references are rejected, fix them once. If that fails, still finish the file and list the sources plainly.',
    },
    unfulfilled_research: {
        key: 'unfulfilled_research',
        text: 'If research does not reach a conclusion, give the best-supported finding so far and name the specific gap.',
    },
    complaint_retry: { key: 'complaint_retry_missing', text: RETRY_MISSING },
    complaint_missing: { key: 'complaint_retry_missing', text: RETRY_MISSING },
    complaint_frustrated: {
        key: 'complaint_frustrated',
        text: 'When the user is frustrated with a result, do not apologize at length. Fix the specific problem and deliver the finished result.',
    },
}

export function proposeLesson(kind: FlagKind): LessonTemplate {
    return LESSON_LIBRARY[kind]
}
