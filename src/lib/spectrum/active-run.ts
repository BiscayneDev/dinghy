import { toolKind } from './turn-progress'
import { createServerClient } from '@/lib/supabase/server'

/**
 * Steer while working. Each inbound text already runs in its own function
 * invocation, so a second text mid-task is answered without waiting. What was
 * missing: the new turn did not know the earlier request was still running, so
 * it could redo the work or answer a question about it blindly. This reads the
 * run-stage breadcrumbs (migration 067) to find runs still in flight for the
 * chat and gives the new turn a short note about them. Metadata only.
 */

export type StageRow = { run_id: string; message_id: string | null; stage: string; detail?: string | null; created_at: string }

const TERMINAL = new Set(['reply_attempted', 'deadline', 'failed'])
/** Beyond this gap, a stage is too old to imply ongoing work. */
export const ACTIVE_RUN_WINDOW_MS = 95_000
const LOOKUP_TIMEOUT_MS = 750

export type ActiveRun = { runId: string; messageId: string | null; startedAt: number }

/** A diagnostic read can miss an update. Never infer success, delivery or a safe retry. */
function snapshots(rows: StageRow[], currentMessageId?: string) {
    const byRun = new Map<string, StageRow[]>()
    for (const row of rows) {
        if (!row.message_id || row.message_id === currentMessageId) continue
        const list = byRun.get(row.run_id) ?? []
        list.push(row)
        byRun.set(row.run_id, list)
    }
    return Array.from(byRun.values(), list => {
        list.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
        // A trailing housekeeping tool (e.g. imagery) cannot restart an answered turn.
        const last = list.find(r => TERMINAL.has(r.stage)) ?? list[0]
        return {
            runId: last.run_id, messageId: last.message_id, startedAt: Date.parse(list[list.length - 1].created_at),
            last, updated: Date.parse(last.created_at), tool: list.find(r => r.stage === 'tool'),
        }
    }).sort((a, b) => b.updated - a.updated)
}

export function activeRunsFrom(rows: StageRow[], now: number, currentMessageId?: string): ActiveRun[] {
    return snapshots(rows, currentMessageId)
        .filter(r => !TERMINAL.has(r.last.stage) && now - r.updated <= ACTIVE_RUN_WINDOW_MS)
        .map(({ runId, messageId, startedAt }) => ({ runId, messageId, startedAt }))
        .sort((a, b) => a.startedAt - b.startedAt)
}

/**
 * The note for the system prompt. earlierRequest is the user's previous text
 * (from history), shortened; null when unknown.
 */
export function steerNote(runs: ActiveRun[] | null, earlierRequest: string | null): string | null {
    if (!runs) return 'Progress lookup unavailable. Do not assume earlier work stopped or succeeded. For a follow-up, ask which task before repeating any action. Handle independent new requests normally.'
    if (runs.length === 0) return null
    const what = earlierRequest ? ` ("${earlierRequest.replace(/\s+/g, ' ').trim().slice(0, 160)}")` : ''
    return (
        `Heads up: an earlier request from this chat${what} has recent activity in a parallel run. The outcome is unknown. ` +
        `Do not redo it, restart it, or answer it here, and do not repeat any send or change it may be making. ` +
        `Answer only the newest message. If the newest message is about that running task, report recent activity without promising a result. ` +
        `If it asks to stop or change it, say plainly that a running action cannot be pulled back, and tell them to check before retrying.`
    )
}

/** Last user text before the current one, from loaded history. */
export function earlierUserText(history: { role: string; content: string }[], current: string): string | null {
    for (let i = history.length - 1; i >= 0; i--) {
        const m = history[i]
        if (m.role !== 'user') continue
        if (m.content === current) continue
        return m.content
    }
    return null
}

/** Null means the read was incomplete. An empty successful read is a different answer. */
async function readStages(chatGuid: string, since: number, target?: string, withDetail = false): Promise<StageRow[] | null> {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        let query = createServerClient()
            .from('dinghy_run_stages')
            .select<string, StageRow>(withDetail ? 'run_id,message_id,stage,created_at,detail' : 'run_id,message_id,stage,created_at')
            .eq('chat_guid', chatGuid)
            .gte('created_at', new Date(since).toISOString())
        if (target) query = query.eq('message_id', target)
        const result = await Promise.race([
            query.order('created_at', { ascending: false }).abortSignal(controller.signal).limit(61),
            new Promise<null>(resolve => { timer = setTimeout(() => { controller.abort(); resolve(null) }, LOOKUP_TIMEOUT_MS) }),
        ])
        if (!result || result.error || !Array.isArray(result.data) || result.data.length > 60) return null
        const rows = result.data
        if (rows.some(r => !r.run_id || !r.stage || !Number.isFinite(Date.parse(r.created_at)) || (target && r.message_id !== target))) return null
        return rows
    } catch {
        return null
    } finally {
        clearTimeout(timer)
    }
}

export async function loadActiveRuns(chatGuid: string, currentMessageId?: string, now = Date.now()): Promise<ActiveRun[] | null> {
    const rows = await readStages(chatGuid, now - ACTIVE_RUN_WINDOW_MS - 5_000)
    return rows && activeRunsFrom(rows, now, currentMessageId)
}

const lookupFailed = 'I can’t check progress right now. I haven’t restarted anything. Ask “what’s in progress?” again in a moment.'
const threadHint = 'Reply “status” to your original request to check just that task.'

// Preserve a non-sensitive hint across later stages without quoting the user's request.
function activity(tool?: StageRow): string | null {
    const kind = typeof tool?.detail === 'string' ? toolKind(tool.detail) : null
    if (kind === 'github') return 'GitHub'
    if (kind === 'file') return 'File preparation'
    if (kind === 'search' || kind === 'fetch') return 'Web research'
    return null
}

function stageText(row: StageRow): string {
    switch (row.stage) {
        case 'context': return 'gathering context'
        case 'gateway': return 'working on a response'
        case 'synthesis': return 'putting the answer together'
        case 'reply_ready': return 'preparing a reply'
        case 'tool': return 'using a tool'
        case 'deadline': return 'timed out. Check for changes before retrying'
        case 'failed': return 'failed. Check for changes before retrying'
        case 'reply_attempted': return 'I tried to reply. I can’t confirm receipt here'
        default: return 'stage unknown'
    }
}

/** Read-only shortcuts. A threaded lookup never falls back to another task in the chat. */
export async function taskProgress(
    chatGuid: string, text: string, currentId?: string, target?: string | null, now = Date.now()
): Promise<string | null> {
    const request = text.trim().toLowerCase().replace(/’/g, "'").replace(/\s+/g, ' ').replace(/[?.!]+$/, '')
    if (!/^(?:what(?:'s| is) in progress|what are you working on|what(?:'s| is) still running|follow up on (?:the|that|my) task|task status|dinghy status)$/.test(request)
        && !(target !== undefined && /^(?:status|progress|any update|follow up)$/.test(request))) return null
    if (target !== undefined && (!target || target === currentId)) return 'I couldn’t match that reply to a task. ' + threadHint

    const rows = await readStages(chatGuid, now - (target ? 86_400_000 : 300_000), target ?? undefined, true)
    if (!rows) return lookupFailed
    const tasks = snapshots(rows, currentId)
    if (!tasks.length) return target
        ? 'No task record for that message in this chat in the last day.'
        : 'No recent Dinghy activity recorded here in the last five minutes. ' + threadHint

    // Surface stalled and blocked work alongside fresh activity. Hide old reply attempts
    // unless this is a targeted check or only reply attempts remain.
    const open = tasks.filter(r => r.last.stage !== 'reply_attempted')
    const shown = target ? tasks : open.length ? open : tasks.slice(0, 1)
    const lines = shown.slice(0, 3).map(({ last, updated, tool }) => {
        const label = activity(tool)
        const age = Math.max(0, Math.floor((now - updated) / 1000))
        const when = age < 60 ? age + 's' : age < 3600 ? Math.floor(age / 60) + 'm' : Math.floor(age / 3600) + 'h'
        const stale = !TERMINAL.has(last.stage) && now - updated > ACTIVE_RUN_WINDOW_MS
        return when + ' ago · ' + (label ? label + ' · ' : '') + stageText(last) + (stale ? '. No fresh update. I can’t tell if it’s still running.' : '.')
    })
    if (shown.length > lines.length) lines.push('And ' + (shown.length - lines.length) + ' more.')
    if (!target) lines.push(threadHint)
    return ['Recent work in this chat', ...lines].join('\n')
}

/** A redo job for this delivered file (breadcrumb `redo:<hash>`) is still running: its run has no terminal stage and wrote something recently. Itinerary jobs may run up to 240s, so the look-back is longer than the general steer window. Fails open (nothing running) when the lookup fails. */
export async function redoJobRunning(chatGuid: string, hash: string, now = Date.now()): Promise<boolean> {
    try {
        const since = new Date(now - 250_000).toISOString()
        const query = createServerClient()
            .from('dinghy_run_stages')
            .select('run_id,message_id,stage,detail,created_at')
            .eq('chat_guid', chatGuid)
            .gte('created_at', since)
            .order('created_at', { ascending: false })
            .limit(200)
            .then((res: { data: (StageRow & { detail: string | null })[] | null; error: unknown }) => {
                if (res.error || !res.data) return false
                const runs = new Set(res.data.filter((r) => r.stage === 'context' && r.detail === `redo:${hash}`).map((r) => r.run_id))
                for (const id of runs) {
                    const rows = res.data.filter((r) => r.run_id === id)
                    const newest = rows.reduce((a, b) => (Date.parse(b.created_at) >= Date.parse(a.created_at) ? b : a))
                    if (!TERMINAL.has(newest.stage) && now - Date.parse(newest.created_at) <= 150_000) return true
                }
                return false
            })
        return await Promise.race([query, new Promise<boolean>((r) => setTimeout(() => r(false), LOOKUP_TIMEOUT_MS))])
    } catch {
        return false
    }
}
