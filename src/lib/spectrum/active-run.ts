import { createServerClient } from '@/lib/supabase/server'

/**
 * Steer while working. Each inbound text already runs in its own function
 * invocation, so a second text mid-task is answered without waiting. What was
 * missing: the new turn did not know the earlier request was still running, so
 * it could redo the work or answer a question about it blindly. This reads the
 * run-stage breadcrumbs (migration 067) to find runs still in flight for the
 * chat and gives the new turn a short note about them. Metadata only.
 */

export type StageRow = { run_id: string; message_id: string | null; stage: string; created_at: string }

const TERMINAL = new Set(['reply_attempted', 'deadline', 'failed'])
/** Measured from the last stage breadcrumb, not the turn start. Every model call (15s cap, 30s with retry) and tool (15s) is bounded far below this, so a run silent for longer is dead or finished, however long the turn budget in turn-budget.ts is. */
export const ACTIVE_RUN_WINDOW_MS = 95_000
const LOOKUP_TIMEOUT_MS = 750

export type ActiveRun = { runId: string; messageId: string | null; startedAt: number }

/** Runs whose newest breadcrumb is non-terminal and recent, excluding this message's own run. */
export function activeRunsFrom(rows: StageRow[], now: number, currentMessageId?: string): ActiveRun[] {
    const byRun = new Map<string, StageRow[]>()
    for (const r of rows) byRun.set(r.run_id, [...(byRun.get(r.run_id) ?? []), r])
    const out: ActiveRun[] = []
    for (const [runId, list] of byRun) {
        // Housekeeping breadcrumbs (file delivery, imagery) are logged under a
        // fresh run id with no message id. They are not a user request in
        // flight, so they must never read as one: a recent file send otherwise
        // makes the steer note claim the earlier text is still being worked on
        // long after its run finished.
        const messageId = list.find((r) => r.message_id)?.message_id ?? null
        if (messageId === null) continue
        const times = list.map((r) => Date.parse(r.created_at)).filter((t) => Number.isFinite(t))
        if (times.length === 0) continue
        const newest = list.reduce((a, b) => (Date.parse(b.created_at) >= Date.parse(a.created_at) ? b : a))
        if (TERMINAL.has(newest.stage)) continue
        if (now - Math.max(...times) > ACTIVE_RUN_WINDOW_MS) continue
        if (currentMessageId && messageId === currentMessageId) continue
        out.push({ runId, messageId, startedAt: Math.min(...times) })
    }
    return out.sort((a, b) => a.startedAt - b.startedAt)
}

/**
 * The note for the system prompt. earlierRequest is the user's previous text
 * (from history), shortened; null when unknown.
 */
export function steerNote(runs: ActiveRun[], earlierRequest: string | null): string | null {
    if (runs.length === 0) return null
    const what = earlierRequest ? ` ("${earlierRequest.replace(/\s+/g, ' ').trim().slice(0, 160)}")` : ''
    return (
        `Heads up: an earlier request from this chat${what} is still being worked on in a parallel run and will answer on its own. ` +
        `Do not redo it, restart it, or answer it here, and do not repeat any send or change it may be making. ` +
        `Answer only the newest message. If the newest message is about that running task, say it is still in progress. ` +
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

/** Fails open: any error or a slow lookup means "nothing running". */
export async function loadActiveRuns(chatGuid: string, currentMessageId?: string, now = Date.now()): Promise<ActiveRun[]> {
    try {
        const since = new Date(now - ACTIVE_RUN_WINDOW_MS - 5_000).toISOString()
        const query = createServerClient()
            .from('dinghy_run_stages')
            .select('run_id,message_id,stage,created_at')
            .eq('chat_guid', chatGuid)
            .gte('created_at', since)
            .order('created_at', { ascending: false })
            .limit(60)
            .then((res: { data: StageRow[] | null; error: unknown }) => (res.error || !res.data ? [] : activeRunsFrom(res.data, now, currentMessageId)))
        return await Promise.race([query, new Promise<ActiveRun[]>((r) => setTimeout(() => r([]), LOOKUP_TIMEOUT_MS))])
    } catch {
        return []
    }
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
