import { NextRequest, NextResponse } from 'next/server'
import { DOCK_OAUTH_COOKIE_NAME, verifyDockOAuthCookie } from '@/lib/dock/chat-connect'
import { dockDepsViaOutbox } from '@/lib/dock/runtime'
import { recordGrantIfAlways, redeemPairing, unlinkChat } from '@/lib/dock/service'

export const dynamic = 'force-dynamic'

const CODE_RE = /^[A-Za-z0-9-]{6,20}$/

export async function GET(request: NextRequest): Promise<NextResponse> {
    const code = (request.nextUrl.searchParams.get('pair') ?? '').trim().toUpperCase()
    const state = (request.nextUrl.searchParams.get('state') ?? '').trim()
    const rawCookie = request.cookies.get(DOCK_OAUTH_COOKIE_NAME)?.value ?? null

    const claims = verifyDockOAuthCookie(rawCookie, state)
    if (!claims || !CODE_RE.test(code)) {
        const failRes = NextResponse.redirect(new URL('/connect/dock/success?error=invalid', request.url))
        failRes.cookies.delete(DOCK_OAUTH_COOKIE_NAME)
        return failRes
    }

    const deps = dockDepsViaOutbox()
    try {
        // If this chat already had an older Dock link, cleanly replace it so reconnecting is 1-tap.
        const existing = await deps.store.getLinkByChat(claims.chatGuid)
        if (existing) {
            await unlinkChat(deps, claims.chatGuid).catch(() => null)
        }

        const out = await redeemPairing(deps, {
            chatGuid: claims.chatGuid,
            code,
            userId: claims.userId,
        })

        if (!out.ok) {
            const failRes = NextResponse.redirect(
                new URL(`/connect/dock/success?error=${encodeURIComponent(out.reason)}`, request.url)
            )
            failRes.cookies.delete(DOCK_OAUTH_COOKIE_NAME)
            return failRes
        }

        await recordGrantIfAlways(deps, {
            decision: 'always',
            chatGuid: claims.chatGuid,
            workspaceRef: out.workspaceRef,
        }).catch(() => null)

        await deps
            .send(
                claims.chatGuid,
                `Dock is connected. Your Chief of Staff is ${out.chief}. Text @${out.chief} anytime, or ask me to hand work to Dock.`
            )
            .catch(() => null)

        const okUrl = new URL('/connect/dock/success', request.url)
        okUrl.searchParams.set('chief', out.chief)
        const okRes = NextResponse.redirect(okUrl)
        okRes.cookies.delete(DOCK_OAUTH_COOKIE_NAME)
        return okRes
    } catch {
        const errRes = NextResponse.redirect(new URL('/connect/dock/success?error=server', request.url))
        errRes.cookies.delete(DOCK_OAUTH_COOKIE_NAME)
        return errRes
    }
}
