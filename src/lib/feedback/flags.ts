import { createHash } from 'crypto'

/**
 * Feedback flags (Beacon shape: a flag says "something went wrong here").
 * Metadata only: a kind, a short code and a deliverable kind. Never message text,
 * so a flag cannot carry user data into the database or a lesson.
 */
export type FlagKind =
    | 'api_error'
    | 'deadline'
    | 'empty_synthesis'
    | 'no_file'
    | 'source_binding'
    | 'unfulfilled_research'
    | 'complaint_retry'
    | 'complaint_missing'
    | 'complaint_frustrated'

export type Flag = { kind: FlagKind; detail?: string; deliverable?: string }

export function feedbackLoopEnabled(env: Record<string, string | undefined> = process.env): boolean {
    return (env.DINGHY_FEEDBACK_LOOP ?? 'on').toLowerCase() !== 'off'
}

type Stage = 'context' | 'gateway' | 'tool' | 'synthesis' | 'reply_ready' | 'reply_attempted' | 'deadline' | 'failed'

/** Watches the run stages Dinghy already emits and keeps the failure ones. */
export function createSignalCollector() {
    const seen = new Map<FlagKind, string | undefined>()
    let sourceBindingRejections = 0
    const add = (kind: FlagKind, detail?: string) => {
        if (!seen.has(kind)) seen.set(kind, detail?.replace(/[^\w:.\-]/g, '').slice(0, 40) || undefined)
    }
    const observe = (stage: Stage, detail?: string) => {
        if (stage === 'deadline') add('deadline')
        else if (stage === 'failed') add('api_error', detail)
        else if (stage === 'reply_ready' && detail === 'empty:honest_fallback') add('empty_synthesis')
        else if (stage === 'reply_ready' && detail === 'research:unfulfilled') add('unfulfilled_research')
        else if (stage === 'tool' && detail === 'repair:file_exhausted') add('no_file')
        else if (stage === 'tool' && detail?.startsWith('invalid:source_binding')) sourceBindingRejections++
    }
    return {
        observe,
        /** Wrap the real stage recorder so every stage is also observed. */
        wrap<F extends (stage: Stage, detail?: string) => Promise<void>>(inner: F): F {
            return (async (stage: Stage, detail?: string) => {
                try { observe(stage, detail) } catch { /* observation never breaks a run */ }
                return inner(stage, detail)
            }) as F
        },
        /** Flags for the finished turn. A requested file that never got made counts as no_file. */
        finish(o: { deliverable?: string; filesMade: number; complaint?: FlagKind | null }): Flag[] {
            const failed = seen.size > 0 || sourceBindingRejections > 0
            if (sourceBindingRejections > 0 && o.deliverable && o.filesMade === 0) add('source_binding')
            if (failed && o.deliverable && o.filesMade === 0) add('no_file')
            const flags: Flag[] = [...seen].map(([kind, detail]) => ({ kind, detail, deliverable: o.deliverable }))
            if (o.complaint) flags.push({ kind: o.complaint, deliverable: o.deliverable })
            return flags
        },
    }
}

/**
 * Short complaints and retries. Returns a label only, never the text.
 * A first message in a chat is never a complaint about an earlier answer.
 */
export function classifyComplaint(text: string, hasEarlierAnswer: boolean): FlagKind | null {
    if (!hasEarlierAnswer) return null
    const t = text.trim().toLowerCase()
    if (!t || t.length > 160) return null
    if (/^(?:please |pls )?(?:try again|try that again|again|retry|do it again|run it again)\b/.test(t)) return 'complaint_retry'
    if (/\b(?:you(?:'re| are)|it(?:'s| is)|that(?:'s| is)) missing\b|\bmissing (?:some|several|multiple|a few|more|one|two)\b|\byou (?:missed|forgot|left out)\b/.test(t)) return 'complaint_missing'
    if (/\b(?:this|that|it)(?:'s| is| was)? (?:crap|trash|garbage|terrible|useless|awful|wrong|bad|a failure|broken)\b|\bshould ?n[o']?t be (?:that|this|so) (?:hard|difficult)\b|\bnot what i asked\b|\bwhy (?:is|does) (?:this|it) (?:so )?(?:hard|difficult|bad)\b|\bdude\b.*\b(?:fix|work)\b/.test(t)) return 'complaint_frustrated'
    return null
}

export function flagHash(chatGuid: string, flag: Flag): string {
    return createHash('sha256').update([chatGuid, flag.kind, flag.deliverable ?? ''].join('|')).digest('hex').slice(0, 24)
}
