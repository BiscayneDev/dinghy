import { z } from 'zod'

// One fictional thread. Opaque provider tokens never establish order or authority.
const token = z.string().min(1).max(256)
const message = z.strictObject({
    thread: z.literal('partner-demo'),
    event: z.string().regex(/^[a-z0-9-]{1,48}$/),
    body: z.string().max(1024),
})
const identity = { owner: z.uuid(), account: z.string() }
const page = z.strictObject({
    ...identity, messages: z.array(message).max(4),
    next: token.nullable(), cursor: token.nullable(),
})
const current = z.strictObject({ ...identity, latest: message.nullable() })
type Scope = { owner: string; account: string }
type Query = Scope & { cursor: string | null; page: string | null }
export interface FixtureSource {
    read(query: Query): Promise<unknown>
    thread(scope: Scope): Promise<unknown>
}

// Tests replace this boundary. No Google client, OAuth token or push subscription.
export const fictionalInbox: FixtureSource = {
    async read() { throw new Error('No fictional inbox configured') },
    async thread() { throw new Error('No fictional inbox configured') },
}

export function qualifies(body: string) {
    return body === 'Yes, let’s discuss the partnership next week.'
}

function verifyScope(expected: Scope, actual: Scope) {
    if (expected.owner !== actual.owner || expected.account !== actual.account) throw new Error('Wrong mailbox')
}

async function boundedRead(request: Promise<unknown>) {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        return await Promise.race([request, new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('Mailbox timeout')), 2000)
        })])
    } finally {
        clearTimeout(timer)
    }
}

async function readWindow(scope: Scope, cursor: string | null) {
    const events = new Map<string, boolean>()
    const seen = new Set<string>()
    let continuation: string | null = null
    for (let i = 0; i < 3; i++) {
        const raw = await boundedRead(fictionalInbox.read({ ...scope, cursor, page: continuation }))
        if (cursor !== null && z.strictObject({ status: z.literal(404) }).safeParse(raw).success) return null
        const data = page.parse(raw)
        verifyScope(scope, data)
        for (const mail of data.messages) {
            const match = qualifies(mail.body)
            if (events.has(mail.event) && events.get(mail.event) !== match) throw new Error('Conflicting message')
            events.set(mail.event, match)
        }
        if (data.next === null) {
            return {
                cursor: token.parse(data.cursor),
                messages: Array.from(events, ([event, qualified]) => ({ event, qualified })),
            }
        }
        if (seen.has(data.next)) throw new Error('Repeated continuation')
        seen.add(data.next)
        continuation = data.next
    }
    throw new Error('Incomplete mailbox window')
}

export async function pollWindow(scope: Scope, cursor: string | null) {
    // Discard all partial history on expiry. Only one complete, bounded snapshot can replace it.
    const result = await readWindow(scope, cursor) ?? await readWindow(scope, null)
    if (!result) throw new Error('Snapshot unavailable')
    return result
}

export async function stillOpen(scope: Scope, evidence: string) {
    const data = current.parse(await boundedRead(fictionalInbox.thread(scope)))
    verifyScope(scope, data)
    return data.latest !== null && 'synthetic:reply:' + data.latest.event === evidence && qualifies(data.latest.body)
}
