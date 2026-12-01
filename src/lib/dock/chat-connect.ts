/**
 * Stateless, HMAC-signed tokens and CSRF cookies for one-tap chat-initiated
 * Dock pairing (`Dinghy iMessage -> Dock /connect/dinghy -> Dinghy callback`).
 *
 * Pure crypto + URL helpers so Vitest exercises every tampered/expired/wrong-state
 * edge case without I/O.
 */

import { createHmac, randomBytes, timingSafeEqual } from 'crypto'

export const DOCK_CHAT_CONNECT_TTL_MS = 15 * 60 * 1000
export const DOCK_OAUTH_COOKIE_NAME = 'dinghy_dock_oauth'

const DEFAULT_DINGHY_ORIGIN = 'https://www.getdinghy.sh'

function resolveSecret(explicitSecret?: string): string {
    const s = (explicitSecret ?? process.env.ENCRYPTION_KEY ?? '').trim()
    if (!s) throw new Error('ENCRYPTION_KEY is not set — cannot sign Dock connect token')
    return s
}

function hmacBase64Url(secret: string, payload: string): string {
    return createHmac('sha256', secret).update(payload, 'utf8').digest('base64url')
}

function constantTimeMatch(a: string, b: string): boolean {
    if (!a || !b || a.length !== b.length) return false
    return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'))
}

export interface DockChatConnectClaims {
    chatGuid: string
    userId: string
    exp: number
}

export function signDockChatConnectToken(
    input: { chatGuid: string; userId: string; nowMs?: number },
    secretOverride?: string
): string {
    const secret = resolveSecret(secretOverride)
    const now = input.nowMs ?? Date.now()
    const body = {
        v: 1,
        k: 'dock_chat_connect',
        chatGuid: input.chatGuid,
        userId: input.userId,
        nonce: randomBytes(12).toString('base64url'),
        exp: now + DOCK_CHAT_CONNECT_TTL_MS,
    }
    const encoded = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url')
    return `${encoded}.${hmacBase64Url(secret, encoded)}`
}

export function verifyDockChatConnectToken(
    token: string | null | undefined,
    nowMs = Date.now(),
    secretOverride?: string
): DockChatConnectClaims | null {
    if (typeof token !== 'string' || !token || token.length > 2048) return null
    const dot = token.indexOf('.')
    if (dot <= 0 || dot >= token.length - 1 || token.indexOf('.', dot + 1) !== -1) return null
    const encoded = token.slice(0, dot)
    const sig = token.slice(dot + 1)
    const secret = resolveSecret(secretOverride)
    if (!constantTimeMatch(sig, hmacBase64Url(secret, encoded))) return null
    try {
        const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
            v?: unknown
            k?: unknown
            chatGuid?: unknown
            userId?: unknown
            exp?: unknown
        }
        if (
            parsed.v !== 1 ||
            parsed.k !== 'dock_chat_connect' ||
            typeof parsed.chatGuid !== 'string' ||
            !parsed.chatGuid ||
            typeof parsed.userId !== 'string' ||
            !parsed.userId ||
            typeof parsed.exp !== 'number' ||
            !Number.isFinite(parsed.exp) ||
            parsed.exp <= nowMs
        ) {
            return null
        }
        return { chatGuid: parsed.chatGuid, userId: parsed.userId, exp: parsed.exp }
    } catch {
        return null
    }
}

export function buildDockChatConnectLink(
    input: { chatGuid: string; userId: string; appOrigin?: string; nowMs?: number },
    secretOverride?: string
): string {
    const token = signDockChatConnectToken(input, secretOverride)
    const origin = (
        input.appOrigin ??
        process.env.NEXT_PUBLIC_APP_URL ??
        DEFAULT_DINGHY_ORIGIN
    )
        .trim()
        .replace(/\/+$/, '')
    return `${origin}/connect/dock/link?connect=${encodeURIComponent(token)}`
}

export interface DockOAuthCookieClaims {
    state: string
    chatGuid: string
    userId: string
    exp: number
}

export function newDockOAuthState(): string {
    return `dk_${randomBytes(18).toString('base64url')}`
}

export function signDockOAuthCookie(
    input: { state: string; chatGuid: string; userId: string; nowMs?: number },
    secretOverride?: string
): string {
    const secret = resolveSecret(secretOverride)
    const now = input.nowMs ?? Date.now()
    const body = {
        v: 1,
        k: 'dock_oauth_cookie',
        state: input.state,
        chatGuid: input.chatGuid,
        userId: input.userId,
        exp: now + DOCK_CHAT_CONNECT_TTL_MS,
    }
    const encoded = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url')
    return `${encoded}.${hmacBase64Url(secret, encoded)}`
}

export function verifyDockOAuthCookie(
    cookieValue: string | null | undefined,
    expectedState: string | null | undefined,
    nowMs = Date.now(),
    secretOverride?: string
): DockOAuthCookieClaims | null {
    if (
        typeof cookieValue !== 'string' ||
        !cookieValue ||
        cookieValue.length > 2048 ||
        typeof expectedState !== 'string' ||
        !expectedState
    ) {
        return null
    }
    const dot = cookieValue.indexOf('.')
    if (dot <= 0 || dot >= cookieValue.length - 1 || cookieValue.indexOf('.', dot + 1) !== -1) return null
    const encoded = cookieValue.slice(0, dot)
    const sig = cookieValue.slice(dot + 1)
    const secret = resolveSecret(secretOverride)
    if (!constantTimeMatch(sig, hmacBase64Url(secret, encoded))) return null
    try {
        const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
            v?: unknown
            k?: unknown
            state?: unknown
            chatGuid?: unknown
            userId?: unknown
            exp?: unknown
        }
        if (
            parsed.v !== 1 ||
            parsed.k !== 'dock_oauth_cookie' ||
            typeof parsed.state !== 'string' ||
            !constantTimeMatch(parsed.state, expectedState) ||
            typeof parsed.chatGuid !== 'string' ||
            !parsed.chatGuid ||
            typeof parsed.userId !== 'string' ||
            !parsed.userId ||
            typeof parsed.exp !== 'number' ||
            !Number.isFinite(parsed.exp) ||
            parsed.exp <= nowMs
        ) {
            return null
        }
        return {
            state: parsed.state,
            chatGuid: parsed.chatGuid,
            userId: parsed.userId,
            exp: parsed.exp,
        }
    } catch {
        return null
    }
}
