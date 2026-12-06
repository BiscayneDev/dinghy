/**
 * One interim text for a long turn. The work window is 240s, so a heavy turn can leave the
 * person waiting in silence. After PROGRESS_AFTER_MS with no answer, send a single plain
 * message that says what Dinghy has actually done and what it is doing now. Never repeats,
 * never sends once the turn has answered or failed, and is not saved to history (a saved
 * assistant row would make the turn look answered).
 */
export const PROGRESS_AFTER_MS = 40_000

type Kind = 'email' | 'calendar' | 'search' | 'fetch' | 'places' | 'file' | 'sandbox' | 'github' | 'wallet' | 'health' | 'x' | 'weather'

const LOOKED_THROUGH: Partial<Record<Kind, string>> = {
    email: 'your email',
    calendar: 'your calendar',
    github: 'GitHub',
    wallet: 'your wallet',
    health: 'your health data',
}

const NOW: Record<Kind, string> = {
    email: 'reading your email',
    calendar: 'checking your calendar',
    search: 'searching the web',
    fetch: 'reading a source',
    places: 'looking up places',
    file: 'putting your file together',
    sandbox: 'working in my sandbox',
    github: 'checking GitHub',
    wallet: 'checking your wallet',
    health: 'pulling your health data',
    x: 'reading X',
    weather: 'checking the weather',
}

export function toolKind(name: string): Kind | null {
    if (name === 'web_search') return 'search'
    if (name === 'web_fetch') return 'fetch'
    if (name === 'find_places') return 'places'
    if (name === 'create_file' || name === 'generate_ui') return 'file'
    if (name === 'weather') return 'weather'
    if (name.startsWith('gmail_') || name === 'email' || name.startsWith('email_')) return 'email'
    if (name.startsWith('gcal_') || name === 'calendar') return 'calendar'
    if (name.startsWith('computer')) return 'sandbox'
    if (name.startsWith('github')) return 'github'
    if (name.startsWith('wallet') || name.startsWith('paybox') || name === 'token_price') return 'wallet'
    if (name.startsWith('health_')) return 'health'
    if (name.startsWith('twitter_') || name.startsWith('x_') || name === 'x') return 'x'
    return null
}

function join(parts: string[]): string {
    if (parts.length <= 1) return parts.join('')
    return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

export interface ProgressState {
    order: Kind[]
    searches: number
    fetches: number
    last: Kind | null
}

export function progressMessage(s: ProgressState): string {
    const looked = s.order.filter((k) => LOOKED_THROUGH[k]).map((k) => LOOKED_THROUGH[k]!)
    const done: string[] = []
    if (looked.length) done.push(`looked through ${join(looked)}`)
    if (s.searches) done.push(`run ${s.searches} ${s.searches === 1 ? 'search' : 'searches'}`)
    if (s.fetches) done.push(`read ${s.fetches} ${s.fetches === 1 ? 'page' : 'pages'}`)
    if (!done.length && !s.last) return "Still on it. This one takes more work than most. I'll text you the answer as soon as it's ready."
    const parts = ['Still on it.']
    if (done.length) parts.push(`So far I've ${join(done)}.`)
    if (s.last) parts.push(`Right now I'm ${NOW[s.last]}.`)
    parts.push("I'll text you the answer as soon as it's pulled together.")
    return parts.join(' ')
}

export interface TurnProgress {
    note(toolName: string): void
    /** Stops the timer and waits for an in-flight send, so the final reply always goes out after it. */
    stop(): Promise<void>
}

export function startTurnProgress(send: (text: string) => Promise<unknown>, delayMs = PROGRESS_AFTER_MS): TurnProgress {
    const state: ProgressState = { order: [], searches: 0, fetches: 0, last: null }
    let stopped = false
    let sending: Promise<unknown> | null = null
    const timer = setTimeout(() => {
        if (stopped) return
        sending = Promise.resolve()
            .then(() => send(progressMessage(state)))
            .catch(() => undefined)
    }, delayMs)
    timer.unref?.()
    return {
        note(name) {
            const k = toolKind(name)
            if (!k) return
            if (k === 'search') state.searches++
            if (k === 'fetch') state.fetches++
            if (!state.order.includes(k)) state.order.push(k)
            state.last = k
        },
        async stop() {
            stopped = true
            clearTimeout(timer)
            if (sending) await sending
        },
    }
}
