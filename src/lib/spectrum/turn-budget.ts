/**
 * The reply webhooks (spectrum, photon-v2) and the demo chat declare maxDuration = 300 and
 * run the whole turn in that one function. Keep this equal to those routes' maxDuration.
 */
export const TURN_FUNCTION_LIMIT_S = 300
/** Held back for the honest reply, outbox send and message save once the work window closes. */
export const TURN_REPLY_RESERVE_MS = 60_000
/** Work window for one turn: the function limit minus the reply reserve (240s). Was 85s, sized for a 120s limit. */
export const TURN_WORK_MS = TURN_FUNCTION_LIMIT_S * 1000 - TURN_REPLY_RESERVE_MS
export const TURN_DEADLINE_REPLY = 'This run hit its time limit before I finished the request. If it included a change or send, check whether it went through before retrying.'

export class TurnDeadlineExceeded extends Error {
    constructor() { super('turn deadline exceeded'); this.name = 'TurnDeadlineExceeded' }
}

export async function withinTurn<T>(deadlineAt: number | undefined, work: (signal?: AbortSignal) => Promise<T>): Promise<T> {
    if (deadlineAt === undefined) return work()
    const remaining = deadlineAt - Date.now()
    if (remaining <= 0) throw new TurnDeadlineExceeded()
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        return await Promise.race([
            Promise.resolve().then(() => work(controller.signal)),
            new Promise<never>((_, reject) => {
                timer = setTimeout(() => {
                    reject(new TurnDeadlineExceeded())
                    controller.abort()
                }, remaining)
            }),
        ])
    } finally {
        if (timer) clearTimeout(timer)
    }
}
