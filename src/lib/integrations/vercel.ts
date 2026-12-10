/**
 * Vercel, read-only. The user pastes a Vercel access token on a one-use-ish
 * Dinghy page (never in chat). The token is validated against Vercel, then
 * stored encrypted on oauth_tokens (provider 'vercel'). Every call Dinghy makes
 * with it is a GET; there is no write path in this file.
 *
 * Paste links are stateless: an HMAC-signed envelope (same key as connect
 * tokens) with the user, the chat and an issue time. They expire after 15
 * minutes and stop working once a Vercel token was saved after they were issued.
 */
import { createHmac } from 'crypto'
import { createServerClient } from '@/lib/supabase/server'
import { encryptTokenForDb } from '@/lib/crypto'
import { assertAccountActive } from '@/lib/data-portability/erasure-state'
import { enqueueOutbox } from '@/lib/spectrum/outbox'

export const VERCEL_API = 'https://api.vercel.com'
export const VERCEL_LINK_TTL_MS = 15 * 60 * 1000
export const VERCEL_SAVED_ACK =
    "vercel is connected. i can see your projects and deployments now, read-only. revoke the token any time from vercel's account tokens page."

function secret(): string {
    const s = process.env.ENCRYPTION_KEY
    if (!s) throw new Error('ENCRYPTION_KEY is not set')
    return s
}
const sign = (payload: string): string => createHmac('sha256', secret()).update(`vercel-link:${payload}`).digest('base64url')

interface LinkPayload { u: string; c: string | null; ts: number }

export function mintVercelLink(userId: string, chatGuid: string | null, now = Date.now()): string {
    const body = Buffer.from(JSON.stringify({ u: userId, c: chatGuid, ts: now } satisfies LinkPayload)).toString('base64url')
    const token = `${body}.${sign(body)}`
    const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? 'https://www.getdinghy.sh').replace(/\/+$/, '')
    return `${appUrl}/connect/vercel?t=${token}`
}

export function verifyVercelLink(token: string, now = Date.now()): LinkPayload | null {
    const parts = token.split('.')
    if (parts.length !== 2) return null
    const [body, sig] = parts
    const expected = sign(body)
    if (sig.length !== expected.length || !Buffer.from(sig).equals(Buffer.from(expected))) return null
    try {
        const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as LinkPayload
        if (typeof p.u !== 'string' || !p.u || typeof p.ts !== 'number') return null
        if (now - p.ts > VERCEL_LINK_TTL_MS || p.ts > now + 60_000) return null
        return { u: p.u, c: typeof p.c === 'string' ? p.c : null, ts: p.ts }
    } catch {
        return null
    }
}

/** Has a Vercel token been saved for this user since the link was issued? */
async function usedSince(userId: string, ts: number): Promise<boolean> {
    const { data } = await createServerClient()
        .from('oauth_tokens')
        .select('updated_at')
        .eq('user_id', userId)
        .eq('provider', 'vercel')
        .maybeSingle()
    const at = data?.updated_at ? Date.parse(data.updated_at as string) : NaN
    return Number.isFinite(at) && at >= ts
}

export async function vercelLinkIsLive(token: string): Promise<boolean> {
    const p = verifyVercelLink(token)
    if (!p) return false
    return !(await usedSince(p.u, p.ts).catch(() => false))
}

export function checkVercelToken(raw: string): string | null {
    const t = raw.trim()
    if (!t) return 'Paste the token from Vercel.'
    if (/\s/.test(t) || t.length < 16 || t.length > 512) return "That doesn't look like a Vercel token. Copy it again and paste the whole thing."
    return null
}

/** GET only. Returns parsed JSON or throws with the status. */
export async function vercelGet(path: string, accessToken: string, params?: Record<string, string | number | undefined>): Promise<unknown> {
    const url = new URL(`${VERCEL_API}${path}`)
    for (const [k, v] of Object.entries(params ?? {})) if (v !== undefined && v !== '') url.searchParams.set(k, String(v))
    const res = await fetch(url.toString(), { method: 'GET', headers: { Authorization: `Bearer ${accessToken}` } })
    if (res.status === 401 || res.status === 403) throw new Error(`Vercel refused the token (${res.status}). It may have been revoked or lacks access; send a fresh connect link.`)
    if (!res.ok) throw new Error(`Vercel API error: ${res.status}`)
    return res.json()
}

export type RedeemResult = { ok: true } | { ok: false; error: string; status: number }

export async function redeemVercelLink(token: string, rawToken: string): Promise<RedeemResult> {
    const bad = checkVercelToken(rawToken)
    if (bad) return { ok: false, error: bad, status: 400 }
    const p = verifyVercelLink(token)
    const expired = { ok: false as const, error: 'This link expired or was already used. Ask Dinghy for a fresh one.', status: 410 }
    if (!p || (await usedSince(p.u, p.ts).catch(() => false))) return expired
    try {
        await assertAccountActive(p.u)
    } catch {
        return expired
    }
    const accessToken = rawToken.trim()
    let username: string | null = null
    try {
        const me = (await vercelGet('/v2/user', accessToken)) as { user?: { username?: string } }
        username = me.user?.username ?? null
    } catch {
        return { ok: false, error: "Vercel didn't accept that token. Make a new one and paste it again.", status: 400 }
    }
    const { error } = await createServerClient().from('oauth_tokens').upsert(
        {
            user_id: p.u,
            provider: 'vercel',
            access_token: encryptTokenForDb(accessToken),
            refresh_token: null,
            expires_at: null,
            scopes: ['read'],
            provider_account_id: username,
            updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,provider' },
    )
    if (error) {
        console.error('vercel token store failed:', error.message)
        return { ok: false, error: "Couldn't save the token. Ask Dinghy for a fresh link.", status: 500 }
    }
    if (p.c) await enqueueOutbox(p.c, 'reply', VERCEL_SAVED_ACK).catch(() => null)
    return { ok: true }
}
