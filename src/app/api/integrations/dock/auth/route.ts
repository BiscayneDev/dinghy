import { NextRequest, NextResponse } from 'next/server'
import { getSession, encodeSessionCookie, SESSION_TTL_SECONDS } from '@/lib/auth/session'
import { resolveConnectIdentity } from '@/lib/dock/connect'
import { dockBaseUrl } from '@/lib/dock/runtime'
import {
    DOCK_OAUTH_COOKIE_NAME,
    newDockOAuthState,
    signDockOAuthCookie,
    verifyDockChatConnectToken,
} from '@/lib/dock/chat-connect'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest): Promise<NextResponse> {
    const connectParam = request.nextUrl.searchParams.get('connect')
    let chatGuid: string | null = null
    let userId: string | null = null
    let mintSessionForChatUser = false

    if (connectParam) {
        const claims = verifyDockChatConnectToken(connectParam)
        if (!claims) {
            return NextResponse.redirect(new URL('/connect/dock/link', request.url))
        }
        chatGuid = claims.chatGuid
        userId = claims.userId
        mintSessionForChatUser = true
    } else {
        const session = await getSession()
        if (!session) {
            return NextResponse.redirect(new URL('/login?next=%2Fapi%2Fintegrations%2Fdock%2Fauth', request.url))
        }
        const identity = await resolveConnectIdentity(session.userId)
        if (!identity) {
            return NextResponse.redirect(new URL('/profile', request.url))
        }
        chatGuid = identity.chatGuid
        userId = session.userId
    }

    const state = newDockOAuthState()
    const oauthCookie = signDockOAuthCookie({ state, chatGuid, userId })
    const target = new URL('/connect/dinghy', dockBaseUrl())
    target.searchParams.set('state', state)

    const res = NextResponse.redirect(target.toString())
    res.cookies.set(DOCK_OAUTH_COOKIE_NAME, oauthCookie, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: 900,
        path: '/',
    })

    // If started from a signed iMessage token and the user has no web session cookie yet,
    // bind their Dinghy session cookie seamlessly so /profile works without an extra OTP round-trip.
    if (mintSessionForChatUser && !request.cookies.get('dock_session')?.value) {
        res.cookies.set('dock_session', encodeSessionCookie({ userId, telegramId: 0 }), {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'lax',
            maxAge: SESSION_TTL_SECONDS,
            path: '/',
        })
    }

    return res
}
