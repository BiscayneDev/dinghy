import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { projectDockReceipt as project } from '@/lib/dock/terminal-receipt'
import { signDockPayload, verifyDockSignature } from '@/lib/dock/hmac'
import { handleDockInbound } from '@/lib/dock/service'
import { harness } from './dock-harness'

const id = (n: number) => '00000000-0000-4000-8000-00000000000' + n
const fields = {
    workspace_id: id(1), connection_id: id(2), link_ref: id(3), owner_id: id(5), generation: id(6),
    client_message_id: 'a'.repeat(64), fingerprint: createHash('sha256').update('Review the draft').digest('hex'),
}
const pin = { chat: 'private', user: 'founder', ...fields }
const ack = { receipt_version: 1, agent_name: 'Chief', run_id: id(4) }
const proof = { ...fields, run_id: id(4), receipt_version: 1, agent_key: 'vic' }
const accept = { kind: 'acceptance', postStatus: 201, ack, proofStatus: 202, proof } as const
const event = {
    type: 'run.update', event_id: 'e099e791-7026-41ef-8d52-b1f2a9846397', // Dock turnKey vector
    workspace_id: id(1), link_ref: id(3),
    data: { run_id: id(4), sequence: 1, receipt_version: 1, status: 'cancelled', result_saved: false },
}
const update = { kind: 'terminal', event } as const
const accepted = project(pin, null, accept)!

it('requires a separate exact proof even for an identical prompt and a valid run ID', () => {
    expect(accepted.phase).toBe('accepted')
    expect(project(pin, accepted, { ...accept, postStatus: 200, proofStatus: 200 })).toBe(accepted)
    for (const key of Object.keys(proof)) {
        const missing = Object.fromEntries(Object.entries(proof).filter(([k]) => k !== key))
        for (const bad of [missing, { ...proof, [key]: id(9) }]) {
            expect(project(pin, null, { ...accept, proof: bad })).toBeNull()
        }
    }
    for (const bad of [null, { ...proof, extra: true }, { ...proof, client_message_id: 'b'.repeat(64) }]) {
        expect(project(pin, null, { ...accept, proof: bad })).toBeNull()
    }
    for (const bad of [null, { ...ack, run_id: id(9) }, { ...ack, agent_name: 'Chief ' }, { ...ack, extra: true }]) {
        expect(project(pin, null, { ...accept, ack: bad })).toBeNull()
    }
    expect(project(pin, null, { ...accept, postStatus: 202 })).toBeNull()
    expect(project(pin, null, { ...accept, proofStatus: 201 })).toBeNull()
    const changed = { ...accept, ack: { ...ack, run_id: id(9) }, proof: { ...proof, run_id: id(9) } }
    expect(project(pin, accepted, changed)).toMatchObject({ run: id(4), phase: 'conflict' })
})

it('requires the same current enrollment and intent even for a correctly signed event', () => {
    const rawBody = JSON.stringify(event)
    const signed = { secret: 'fixture', timestamp: '100', nowSeconds: 100, rawBody,
        signature: signDockPayload('fixture', 100, rawBody) }
    expect(verifyDockSignature(signed).ok).toBe(true)
    expect(verifyDockSignature({ ...signed, rawBody: rawBody + ' ' }).ok).toBe(false)
    expect(project(pin, null, update)).toBeNull()
    for (const key of Object.keys(pin)) {
        const value = ['client_message_id', 'fingerprint'].includes(key) ? 'b'.repeat(64) : id(9)
        expect(project({ ...pin, [key]: value }, accepted, update)).toBeNull()
    }
    expect(project(pin, accepted, { kind: 'terminal', event: null })).toBeNull()
    for (const change of [{ event_id: id(9) }, { workspace_id: id(9) }, { link_ref: id(9) }, { text: 'saved' }]) {
        expect(project(pin, accepted, { ...update, event: { ...event, ...change } })).toBeNull()
    }
    for (const change of [{ run_id: id(9) }, { sequence: 2 }, { sequence: '1' }, { status: 'running' },
        { result_saved: true }, { receipt_version: 2 }, { text: 'saved' }]) {
        expect(project(pin, accepted, { ...update, event: { ...event, data: { ...event.data, ...change } } })).toBeNull()
    }
})

it('keeps acceptance, terminal status and saved evidence distinct and quarantines every contradictory pair', () => {
    const outcomes = ['cancelled', 'failed', 'succeeded', 'saved']
    const packet = (phase: string) => ({ ...update, event: { ...event, data: { ...event.data,
        status: phase === 'saved' ? 'succeeded' : phase, result_saved: phase === 'saved' } } })
    for (const first of outcomes) {
        const receipt = project(pin, accepted, packet(first))!
        expect(receipt.phase).toBe(first)
        expect(project(pin, receipt, accept)).toBe(receipt)
        expect(project(pin, receipt, packet(first))).toBe(receipt)
        for (const other of outcomes.filter(o => o !== first)) {
            const held = project(pin, receipt, packet(other))!
            expect(held).toMatchObject({ first, phase: 'conflict' })
            expect(project(pin, held, packet(first))).toBe(held)
            expect(project(pin, held, accept)).toBe(held)
        }
    }
})

it('keeps the existing chat entry on the legacy path even if the peer adds a version', async () => {
    const previous = process.env.ENCRYPTION_KEY
    process.env.ENCRYPTION_KEY = 'ab'.repeat(32)
    try {
        const h = harness({ routes: {
            '/api/connector/pair': () => ({ status: 200, json: {
                connector_token: 'fixture', workspace_id: id(1), chief_name: 'Vic',
            } }),
            '/api/connector/runs': () => ({ status: 201, json: ack }),
        } })
        await handleDockInbound(h.deps, 'private', 'pair ABCD-1234')
        expect(await handleDockInbound(h.deps, 'private', '@Vic Review the draft')).toBe(true)
        expect(h.dock.calls.map(c => c.path)).toEqual(['/api/connector/pair', '/api/connector/runs'])
        expect(h.dock.calls[1].body).toEqual({ message: 'Review the draft', client_message_id: expect.stringMatching(/^[a-f0-9]{24}$/) })
        expect(h.sent.at(-1)?.text).toBe('Sent to Chief.')
    } finally {
        if (previous === undefined) delete process.env.ENCRYPTION_KEY
        else process.env.ENCRYPTION_KEY = previous
    }
})
