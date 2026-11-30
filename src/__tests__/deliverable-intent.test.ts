import { afterEach, describe, expect, it, vi } from 'vitest'
import { decideDeliverable, deliverableIntentEnabled, selectDeliverableModelOwned, DELIVERABLE_INTENT_FLAG } from '@/lib/files/deliverable-intent'

afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
})

const decision = (choice: string, confidence = 0.9, prob = 0.9) => ({
    provider: 'hopscotch',
    model: 'jev-1',
    answers: { deliverable: { type: 'choice', choice, confidence, probabilities: { [choice]: prob } } },
})

const call = (raw: unknown, ok = true) =>
    decideDeliverable({
        gatewayUrl: 'https://gateway.test',
        apiKey: 'test-key',
        request: 'Draft our investor memo for Friday.',
        context: '[]',
        fetch: vi.fn(async () => new Response(JSON.stringify(raw), { status: ok ? 200 : 500 })),
    })

describe('model-owned deliverable intent', () => {
    it('is flag-gated, default legacy', () => {
        expect(deliverableIntentEnabled()).toBe(false)
        vi.stubEnv(DELIVERABLE_INTENT_FLAG, 'on')
        expect(deliverableIntentEnabled()).toBe(true)
    })

    it('scopes to a sender allowlist for a single-owner live test', () => {
        vi.stubEnv(DELIVERABLE_INTENT_FLAG, 'founder-alpha')
        expect(deliverableIntentEnabled('founder-alpha')).toBe(true)
        expect(deliverableIntentEnabled('founder-beta')).toBe(false)
        expect(deliverableIntentEnabled()).toBe(false)
        vi.stubEnv(DELIVERABLE_INTENT_FLAG, 'founder-alpha, founder-beta')
        expect(deliverableIntentEnabled('founder-beta')).toBe(true)
    })

    it.each(['map', 'comparison', 'list', 'note'])('selects %s', async (kind) => {
        expect((await call(decision(kind)))?.kind).toBe(kind)
    })

    it('returns null for none', async () => {
        expect(await call(decision('none'))).toBeNull()
    })

    it('rejects uncertain, stub, unknown and unavailable decisions', async () => {
        await expect(call(decision('note', 0.5))).rejects.toThrow('unavailable or uncertain')
        await expect(call(decision('note', 0.9, 0.4))).rejects.toThrow('unavailable or uncertain')
        await expect(call({ ...decision('note'), provider: 'stub-local' })).rejects.toThrow('unavailable or uncertain')
        await expect(call(decision('brochure'))).rejects.toThrow('unknown deliverable')
        await expect(call({}, false)).rejects.toThrow('unavailable')
    })

    it('model owns selection: its answer overrides the legacy matcher on every turn', async () => {
        const legacy = vi.fn(() => ({ kind: 'note' as const, request: 'legacy matched' }))
        expect(
            await selectDeliverableModelOwned({
                gatewayUrl: 'https://gateway.test',
                apiKey: 'test-key',
                request: 'hello',
                context: '[]',
                legacy,
                fetch: vi.fn(async () => new Response(JSON.stringify(decision('none')))),
            })
        ).toBeNull()
        expect(legacy).not.toHaveBeenCalled()
        expect(
            (
                await selectDeliverableModelOwned({
                    gatewayUrl: 'https://gateway.test',
                    apiKey: 'test-key',
                    request: 'map these',
                    context: '[]',
                    legacy,
                    fetch: vi.fn(async () => new Response(JSON.stringify(decision('map')))),
                })
            )?.kind
        ).toBe('map')
        expect(legacy).not.toHaveBeenCalled()
    })

    it('legacy matcher is only the outage fallback when the decision is unavailable', async () => {
        const legacy = vi.fn(() => ({ kind: 'note' as const, request: 'legacy matched' }))
        const c = await selectDeliverableModelOwned({
            gatewayUrl: 'https://gateway.test',
            apiKey: 'test-key',
            request: 'write memo',
            context: '[]',
            legacy,
            fetch: vi.fn(async () => new Response('x', { status: 500 })),
        })
        expect(c?.kind).toBe('note')
        expect(legacy).toHaveBeenCalledTimes(1)
    })

    it('makes exactly one bounded decision call', async () => {
        const f = vi.fn(async () => new Response(JSON.stringify(decision('comparison'))))
        await decideDeliverable({
            gatewayUrl: 'https://gateway.test',
            apiKey: 'test-key',
            request: 'Compare Vercel vs Cloudflare Workers',
            context: '[]',
            fetch: f,
        })
        expect(f).toHaveBeenCalledTimes(1)
        const body = JSON.parse(((f.mock.calls[0] as unknown[])[1] as { body: string }).body)
        expect(Object.keys(body.questions)).toEqual(['deliverable'])
    })
})
