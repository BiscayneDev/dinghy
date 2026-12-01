import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('@/spectrum/store', () => ({
    createConnectLink: vi.fn(
        async (chat: string, _req: string, provider = 'google') =>
            `https://www.getdinghy.sh/connect/${provider}?connect=${chat}`
    ),
}))

vi.mock('@/lib/dock/tool', () => ({
    loadLinkedDockForChat: vi.fn(async () => null),
}))

import {
    buildDockChatConnectLink,
    signDockChatConnectToken,
    signDockOAuthCookie,
    verifyDockChatConnectToken,
    verifyDockOAuthCookie,
} from '@/lib/dock/chat-connect'
import { connectIntegration, detectFirstPartyBrowserTarget } from '@/lib/tools/connect-integration'
import { takeLooseConnectLink } from '@/lib/tools/google-connect'
import { browserConnect } from '@/lib/tools/browser-sessions'
import { buildSystemPrompt } from '@/lib/spectrum/dinghy'
import { gateTools } from '@/lib/spectrum/tool-gating'

const SECRET = 'ab'.repeat(32)

beforeAll(() => {
    process.env.ENCRYPTION_KEY = SECRET
})

describe('one-tap Dock chat connect HMAC tokens & CSRF cookie', () => {
    it('signs and verifies chat connect tokens and rejects tampered or expired tokens', () => {
        const now = 1_800_000_000_000
        const tok = signDockChatConnectToken({ chatGuid: 'iMessage;-;+15550001111', userId: 'u_1', nowMs: now }, SECRET)
        expect(verifyDockChatConnectToken(tok, now + 1000, SECRET)).toEqual({
            chatGuid: 'iMessage;-;+15550001111',
            userId: 'u_1',
            exp: now + 15 * 60 * 1000,
        })
        expect(verifyDockChatConnectToken(tok + 'x', now + 1000, SECRET)).toBeNull()
        expect(verifyDockChatConnectToken(tok, now + 16 * 60 * 1000, SECRET)).toBeNull()
    })

    it('binds OAuth state in httpOnly cookie and rejects state mismatch', () => {
        const now = 1_800_000_000_000
        const cookie = signDockOAuthCookie(
            { state: 'dk_state_1234567890abcdef', chatGuid: 'chat_1', userId: 'u_1', nowMs: now },
            SECRET
        )
        expect(verifyDockOAuthCookie(cookie, 'dk_state_1234567890abcdef', now + 5000, SECRET)?.chatGuid).toBe('chat_1')
        expect(verifyDockOAuthCookie(cookie, 'dk_wrong_state_value_0000', now + 5000, SECRET)).toBeNull()
    })

    it('builds canonical www.getdinghy.sh/connect/dock/link URLs', () => {
        const url = new URL(
            buildDockChatConnectLink(
                { chatGuid: 'chat_1', userId: 'u_1', appOrigin: 'https://www.getdinghy.sh' },
                SECRET
            )
        )
        expect(url.origin + url.pathname).toBe('https://www.getdinghy.sh/connect/dock/link')
        expect(verifyDockChatConnectToken(url.searchParams.get('connect'), Date.now(), SECRET)?.userId).toBe('u_1')
    })
})

describe('universal connect_integration tool & browser_connect anti-hallucination guard', () => {
    it('queues a one-tap Dock link without asking for a workspace URL', async () => {
        const res = await connectIntegration.execute(
            { service: 'dock' },
            { userId: 'u_1', chatGuid: 'chat_dock_1', tokens: {} } as never
        )
        expect(res.success).toBe(true)
        expect(JSON.stringify(res.data)).toContain('no workspace URL')
        const queued = takeLooseConnectLink('chat_dock_1')
        expect(queued).toContain('/connect/dock/link?connect=')
    })

    it('queues native one-tap links for GitHub, PayBox, Oura, and WHOOP', async () => {
        for (const svc of ['github', 'paybox', 'oura', 'whoop'] as const) {
            const res = await connectIntegration.execute(
                { service: svc },
                { userId: 'u_1', chatGuid: `chat_${svc}`, tokens: {} } as never
            )
            expect(res.success).toBe(true)
            const queued = takeLooseConnectLink(`chat_${svc}`)
            expect(queued).toBe(`https://www.getdinghy.sh/connect/${svc}?connect=chat_${svc}`)
        }
    })

    it('blocks browser_connect on app.dock.us / dock / github / paybox and redirects to connect_integration', async () => {
        expect(detectFirstPartyBrowserTarget('app.dock.us')).toBe('dock')
        expect(detectFirstPartyBrowserTarget('https://dock.us/login')).toBe('dock')
        expect(detectFirstPartyBrowserTarget('github.com')).toBe('github')

        const blocked = await browserConnect.execute(
            { site: 'app.dock.us' },
            { userId: 'u_1', chatGuid: 'chat_1', tokens: {} } as never
        )
        expect(blocked.success).toBe(false)
        expect(blocked.error).toContain('connect_integration')
        expect(blocked.error).toContain('service="dock"')
    })

    it('keeps connect_integration active through gateTools on short follow-ups ("We should connect it then")', async () => {
        const { toolsFor } = await import('@/lib/spectrum/imessage-tools')
        const all = toolsFor({ userId: 'u_1', chatGuid: 'chat_1', tokens: {} } as never)
        const gated = gateTools(all, ['We should connect it then', 'Do we have Dock connected yet?'])
        const names = gated.active.map((t) => t.name)
        expect(names).toContain('connect_integration')
        expect(names).toContain('connection_status')
        expect(names).toContain('google_connect')
    })

    it('instructs the model about first-party Dock (never dock.us) even before Dock is paired', () => {
        const p = buildSystemPrompt([], false, { google: false, wallet: false, computer: true })
        expect(p).toContain('never dock.us')
        expect(p).toContain('service="dock"')
        expect(p).toContain('connection_status')
    })
})
