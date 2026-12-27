/** Inert direct-Chief v1 contract. No transport, storage or live connector imports. */
import { createHash } from 'node:crypto'
import { z } from 'zod'

const sha = (text: string) => createHash('sha256').update(text).digest('hex')
const uuid = z.uuid().refine(value => value === value.toLowerCase())
const digest = z.string().regex(/^[0-9a-f]{64}$/)
const identity = z.string().min(1).refine(value => value === value.trim())

// Supplied from the current protected enrollment and original intent, never the packet.
const scope = z.strictObject({
    chat: identity, user: identity, owner_id: uuid, workspace_id: uuid, connection_id: uuid,
    link_ref: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/), generation: uuid,
    client_message_id: digest, fingerprint: digest,
})
const ack = z.strictObject({ receipt_version: z.literal(1), agent_name: z.literal('Chief'), run_id: uuid })
const terminal = z.strictObject({
    type: z.literal('run.update'), workspace_id: uuid, link_ref: z.string(), event_id: uuid,
    data: z.strictObject({
        receipt_version: z.literal(1), run_id: uuid, sequence: z.literal(1),
        status: z.enum(['succeeded', 'failed', 'cancelled']), result_saved: z.boolean(),
    }).refine(d => !d.result_saved || d.status === 'succeeded'),
})

type Scope = z.infer<typeof scope>
type Outcome = 'succeeded' | 'saved' | 'failed' | 'cancelled'
type Receipt = Readonly<{
    binding: string
    run: string
    phase: 'accepted' | Outcome | 'conflict'
    first?: Outcome
}>
type Evidence =
    | { kind: 'acceptance'; postStatus: number; ack: unknown; proofStatus: number; proof: unknown }
    | { kind: 'terminal'; event: unknown }

function eventId(pin: Scope, run: string) {
    // Dock turnKey uses a string revision here and a number on the wire.
    const h = sha(JSON.stringify(['chief:v1', 'response', 'direct-terminal-v1',
        pin.workspace_id, pin.connection_id, pin.link_ref, run, '1']))
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
}

/**
 * Caller must authenticate the response or verify the raw webhook signature first.
 * Only a previously protected receipt may be passed as prior. Null means reject
 * this observation and preserve any prior state. Replays return the same object.
 */
export function projectDockReceipt(current: Scope, prior: Receipt | null, evidence: Evidence): Receipt | null {
    const parsed = scope.safeParse(current)
    if (!parsed.success) return null
    const pin = parsed.data
    const binding = sha(JSON.stringify([pin.chat, pin.user, pin.owner_id, pin.workspace_id,
        pin.connection_id, pin.link_ref, pin.generation, pin.client_message_id, pin.fingerprint]))
    if (prior && prior.binding !== binding) return null
    if (prior?.phase === 'conflict') return prior

    if (evidence.kind === 'acceptance') {
        if (![200, 201].includes(evidence.postStatus) || ![200, 202].includes(evidence.proofStatus)) return null
        const parsedAck = ack.safeParse(evidence.ack)
        if (!parsedAck.success) return null
        const run = parsedAck.data.run_id
        const proof = z.strictObject({
            receipt_version: z.literal(1), agent_key: z.literal('vic'), run_id: z.literal(run),
            owner_id: z.literal(pin.owner_id), workspace_id: z.literal(pin.workspace_id),
            connection_id: z.literal(pin.connection_id), link_ref: z.literal(pin.link_ref),
            generation: z.literal(pin.generation), client_message_id: z.literal(pin.client_message_id),
            fingerprint: z.literal(pin.fingerprint),
        })
        if (!proof.safeParse(evidence.proof).success) return null
        if (!prior) return { binding, run, phase: 'accepted' }
        return prior.run === run ? prior : { ...prior, phase: 'conflict' }
    }

    if (!prior || evidence.kind !== 'terminal') return null
    const result = terminal.safeParse(evidence.event)
    if (!result.success) return null
    const event = result.data
    if (event.workspace_id !== pin.workspace_id || event.link_ref !== pin.link_ref ||
        event.data.run_id !== prior.run || event.event_id !== eventId(pin, prior.run)) return null

    // All other fields are pinned. The four valid outcomes uniquely encode status and saved.
    const phase = event.data.result_saved ? 'saved' : event.data.status
    if (prior.phase === 'accepted') return { ...prior, phase, first: phase }
    return prior.phase === phase ? prior : { ...prior, phase: 'conflict' }
}
