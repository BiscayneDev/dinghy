import { consumeWebOAuth, webOAuthCookie } from '@/lib/auth/web-oauth-state'
import { NextRequest, NextResponse } from 'next/server'
import { START_CONNECT_REQUEST, startReadyPath } from '@/lib/spectrum/start-link'
import { phoneFromChatGuid, markFirstLookPending } from '@/lib/spectrum/first-look'
import { getSession } from '@/lib/auth/session'
import {
  exchangeCode as exchangeGoogleCode,
  storeGoogleTokens,
  verifyGoogleConnection,
} from '@/lib/integrations/google'
import {
  exchangeCode as exchangeGithubCode,
  storeGithubTokens,
} from '@/lib/integrations/github'
import {
  exchangeOuraCode,
  storeOuraTokens,
} from '@/lib/integrations/oura'
import {
  exchangeWhoopCode,
  storeWhoopTokens,
} from '@/lib/integrations/whoop'
import {
  exchangeTwitterCode,
  storeTwitterTokens,
} from '@/lib/integrations/twitter'
import {
  exchangePayboxCode,
  storePayboxTokens,
  verifyPayboxConnection,
} from '@/lib/integrations/paybox'

import {
  claimConnectByState,
  releaseConnectClaim,
  completeConnect,
  markConnectTerminal,
  bindSpectrumIdentity,
} from '@/lib/connect-token'
import {
  isDockBrokerState,
  mintDockGrantTicket,
  parseDockOAuthState,
  type DockBrokerProvider,
} from '@/lib/dock-oauth-broker'

async function startReadyRedirect(chatGuid: string): Promise<string | null> {
  try {
    const phone = phoneFromChatGuid(chatGuid)
    if (!phone) return null
    const { createServerClient } = await import('@/lib/supabase/server')
    const { data } = await createServerClient().from('waitlist').select('start_token').eq('phone', phone).not('start_token', 'is', null).limit(1).maybeSingle()
    if (!data?.start_token) return null
    await markFirstLookPending(phone)
    return startReadyPath(data.start_token as string)
  } catch {
    return null
  }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ provider: string }> }
): Promise<NextResponse> {
  const { provider } = await params
  const code = request.nextUrl.searchParams.get('code')
  const state = request.nextUrl.searchParams.get('state')
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? ''

  // --- Shipyard Dock PKCE OAuth Broker (Google & GitHub) ---
  // Stateless AES-256-GCM + RFC-7636 PKCE S256 handoff back to allowlisted Dock origins.
  if ((provider === 'google' || provider === 'github') && isDockBrokerState(state)) {
    return handleDockOAuthBrokerCallback(provider, code, state, request)
  }

  // --- In-thread connect flow: no web session; the one-use connect token
  // consumed at the start is bound to the `state` Google echoes back. ---
  // Decide by the state value, not the cookie's presence: a leftover web
  // g_oauth_state cookie (10 min) must not hijack a chat connect into the
  // session flow (login -> profile, token dropped).
  if (provider === 'google' && state && request.cookies.get('g_oauth_state')?.value !== state) {
    return handleGoogleConnectCallback(code, state, appUrl, request)
  }
  // PayBox in-thread flow: random state bound to the token row (the web
  // session flow uses the fixed state 'paybox' + PKCE cookies).
  if (provider === 'paybox' && state && state !== 'paybox' && !request.cookies.get('paybox_cv')) {
    return handlePayboxConnectCallback(code, state, appUrl)
  }
  // Web state has a reserved prefix. All other random states retain the
  // provider-bound in-thread connect-token dispatch.
  if (provider === 'github' && state && !state.startsWith('web_')) {
    return handleGithubConnectCallback(code, state, appUrl)
  }
  // Oura / WHOOP in-thread flow: the web session flow uses fixed states
  // ('oura' / 'whoop_dock_auth'); a random state means a connect token.
  if ((provider === 'oura' && state && state !== 'oura' && !state.startsWith('web_')) || (provider === 'whoop' && state && state !== 'whoop_dock_auth' && !state.startsWith('web_'))) {
    return handleHealthConnectCallback(provider, code, state, appUrl)
  }

  const session = await getSession()
  if (!session) {
    return NextResponse.redirect(`${appUrl}/login`)
  }

  // CSRF check for the session flow: state must round-trip from our cookie.
  if (provider === 'google') {
    const expectedState = request.cookies.get('g_oauth_state')?.value
    if (!expectedState || !state || expectedState !== state) {
      return NextResponse.redirect(`${appUrl}/onboarding?error=oauth_state_mismatch`)
    }
  }

  if (!code) {
    return NextResponse.redirect(`${appUrl}/onboarding?error=no_code`)
  }

  if (provider === 'github' || provider === 'oura' || provider === 'whoop') {
    const { cookies } = await import('next/headers')
    const cookieStore = await cookies()
    const cookie = request.cookies.get(webOAuthCookie(provider))?.value
    cookieStore.delete(webOAuthCookie(provider))
    if (!(await consumeWebOAuth(provider, session.userId, state, cookie, request.cookies.get('dock_session')?.value ?? ''))) {
      return NextResponse.redirect(`${appUrl}/onboarding?error=oauth_state_mismatch`)
    }
  }

  try {
    switch (provider) {
      case 'google': {
        const result = await exchangeGoogleCode(code)
        await storeGoogleTokens(
          session.userId,
          result.accessToken,
          result.refreshToken,
          result.expiresAt,
          ['openid', 'email', 'gmail.readonly', 'gmail.send', 'calendar.readonly', 'calendar.events'],
          result.email
        )
        break
      }

      case 'github': {
        const result = await exchangeGithubCode(code)
        await storeGithubTokens(
          session.userId,
          result.accessToken,
          result.username
        )
        break
      }

      case 'oura': {
        const result = await exchangeOuraCode(code)
        await storeOuraTokens(
          session.userId,
          result.accessToken,
          result.refreshToken,
          result.expiresAt
        )
        break
      }

      case 'whoop': {
        const result = await exchangeWhoopCode(code)
        await storeWhoopTokens(
          session.userId,
          result.accessToken,
          result.refreshToken,
          result.expiresAt
        )
        break
      }

      case 'twitter': {
        // Retrieve PKCE code verifier from cookie
        const { cookies } = await import('next/headers')
        const cookieStore = await cookies()
        const codeVerifier = cookieStore.get('twitter_cv')?.value
        if (!codeVerifier) {
          return NextResponse.redirect(`${appUrl}/onboarding?error=twitter_pkce_expired`)
        }

        const result = await exchangeTwitterCode(code, codeVerifier)
        await storeTwitterTokens(
          session.userId,
          result.accessToken,
          result.refreshToken,
          result.expiresAt,
          result.userId,
          result.username
        )

        // Clear the code verifier cookie
        cookieStore.delete('twitter_cv')
        break
      }

      case 'paybox': {
        // Retrieve PKCE verifier + client_id stashed at the start of the flow
        const { cookies } = await import('next/headers')
        const cookieStore = await cookies()
        const codeVerifier = cookieStore.get('paybox_cv')?.value
        const clientId = cookieStore.get('paybox_client_id')?.value
        if (!codeVerifier || !clientId) {
          return NextResponse.redirect(`${appUrl}/onboarding?error=paybox_pkce_expired`)
        }

        const result = await exchangePayboxCode(code, codeVerifier, clientId)
        await storePayboxTokens(session.userId, result, clientId)

        cookieStore.delete('paybox_cv')
        cookieStore.delete('paybox_client_id')
        break
      }

      default:
        return NextResponse.redirect(`${appUrl}/onboarding?error=unknown_provider`)
    }

    return NextResponse.redirect(`${appUrl}/profile?connected=${provider}`)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    const { logger } = await import('@/lib/logger')
    logger.error(`OAuth callback error for ${provider}`, { error: message })
    return NextResponse.redirect(`${appUrl}/onboarding?error=oauth_failed`)
  }
}

/**
 * Complete an in-thread (connect-token) Google flow: verify the live
 * connection BEFORE claiming success, then confirm in-thread and resume
 * the original request (telegram directly; imessage via the Spectrum
 * process's resume poll).
 */
async function handleGoogleConnectCallback(
  code: string | null,
  state: string,
  appUrl: string,
  request: NextRequest
): Promise<NextResponse> {
  const { logger } = await import('@/lib/logger')

  if (!code) {
    return NextResponse.redirect(`${appUrl}/onboarding?error=connect_no_code`)
  }

  const connect = await claimConnectByState(state)
  if (!connect) {
    return NextResponse.redirect(`${appUrl}/onboarding?error=connect_state_invalid`)
  }

  try {
    // ⚠️ Once the authorization code is exchanged it is consumed (single-use).
    // Any failure AFTER this point cannot be retried with the same code.
    // We mark the attempt terminal and require a fresh connect token.
    const result = await exchangeGoogleCode(code)

    // Bind the chat identity to a Dinghy user before storing tokens.
    let userId: string | null = null
    if (connect.platform === 'imessage') {
      userId = await bindSpectrumIdentity(connect.chatId)
    } else {
      const { getOrCreateUserByTelegramId } = await import('@/lib/connect-user')
      userId = await getOrCreateUserByTelegramId(BigInt(connect.chatId))
    }
    if (!userId) {
      // Code already consumed — cannot retry. Mark terminal.
      await markConnectTerminal(connect.id, { failed: true })
      logger.error('connect flow: failed to bind identity', { platform: connect.platform })
      await notifyConnectFailure(connect)
      return NextResponse.redirect(`${appUrl}/onboarding?error=connect_identity_failed`)
    }

    // The browser running OAuth supplies its current IANA timezone. Save only
    // on first connect; a later laptop/airport visit must not silently move
    // someone's daily brief. Users can change their timezone explicitly.
    if (connect.platform === 'imessage') {
      const tz = decodeURIComponentSafe(request.cookies.get('dinghy_connect_tz')?.value)
      if (tz && isIanaTimezone(tz)) {
        const { createServerClient } = await import('@/lib/supabase/server')
        const db = createServerClient()
        const { data: current } = await db.from('users').select('timezone').eq('id', userId).maybeSingle()
        if (!current?.timezone || current.timezone === 'UTC') {
          const { error: tzError } = await db.from('users').update({ timezone: tz }).eq('id', userId)
          if (tzError) logger.error('connect flow: timezone save failed', { error: tzError.message })
        }
      }
    }

    await storeGoogleTokens(
      userId,
      result.accessToken,
      result.refreshToken,
      result.expiresAt,
      ['openid', 'email', 'gmail.readonly', 'gmail.send', 'calendar.readonly', 'calendar.events'],
      result.email
    )

    // Never claim connected until a live call against the fresh tokens passes.
    const verified = await verifyGoogleConnection(result.accessToken, result.refreshToken)
    if (!verified) {
      // Code consumed — cannot retry with same consent. Mark terminal and
      // tell the user to start a fresh connect from their chat.
      await markConnectTerminal(connect.id, { failed: true })
      logger.error('connect flow: live verification failed', { platform: connect.platform })
      await notifyConnectFailure(connect)
      return NextResponse.redirect(`${appUrl}/onboarding?error=connect_verification_failed`)
    }

    // Complete ONLY after live verification passed.
    await completeConnect(connect.id)
    await notifyConnectSuccess(connect)
    // iMessage connects land on a branded done page — the chat is their
    // home, not the Telegram onboarding card.
    if (connect.platform === 'imessage') {
      if (connect.pendingRequest === START_CONNECT_REQUEST) {
        // Connected from the start page: back to it, where the number is waiting.
        const back = await startReadyRedirect(connect.chatId)
        if (back) return NextResponse.redirect(`${appUrl}${back}`)
      }
      return NextResponse.redirect(`${appUrl}/connect/success`)
    }
    return NextResponse.redirect(`${appUrl}/onboarding?connected=google&via=chat`)
  } catch (err) {
    // Code may or may not have been consumed — either way, the auth code is
    // single-use and a retry with the same state would fail. Mark terminal.
    await markConnectTerminal(connect.id, { failed: true })
    const message = err instanceof Error ? err.message : String(err)
    logger.error('connect flow callback error', { error: message })
    await notifyConnectFailure(connect)
    return NextResponse.redirect(`${appUrl}/onboarding?error=connect_failed`)
  }
}

interface ConnectOutcome {
  platform: 'telegram' | 'imessage'
  chatId: string
  pendingRequest: string | null
}

async function notifyConnectSuccess(_connect: ConnectOutcome): Promise<void> {
  // iMessage: the Spectrum sweep polls claimPendingResume(chatGuid) and sends
  // the confirmation + resumed answer itself.
}

async function notifyConnectFailure(_connect: ConnectOutcome): Promise<void> {
  // iMessage: failed attempts expire cleanly; user requests a fresh link in chat.
}

/**
 * Complete an in-thread (iMessage) PayBox connect. Mirrors the Google flow:
 * claim by state (provider-bound), exchange with the server-side PKCE
 * verifier, bind the chat identity (fail-closed on the beta allowlist),
 * store tokens, verify with a live list-credentials call, and only then
 * mark complete so the sweep resumes the original request.
 */
async function handlePayboxConnectCallback(
  code: string | null,
  state: string,
  appUrl: string
): Promise<NextResponse> {
  const { logger } = await import('@/lib/logger')
  if (!code) return NextResponse.redirect(`${appUrl}/onboarding?error=connect_no_code`)

  const connect = await claimConnectByState(state, 'paybox')
  if (!connect || !connect.pkceVerifier || !connect.oauthClientId) {
    if (connect) await markConnectTerminal(connect.id, { failed: true })
    return NextResponse.redirect(`${appUrl}/onboarding?error=connect_state_invalid`)
  }
  if (connect.platform !== 'imessage') {
    await markConnectTerminal(connect.id, { failed: true })
    return NextResponse.redirect(`${appUrl}/onboarding?error=connect_state_invalid`)
  }

  try {
    // Code is single-use from here: any failure is terminal.
    const result = await exchangePayboxCode(code, connect.pkceVerifier, connect.oauthClientId)
    const userId = await bindSpectrumIdentity(connect.chatId)
    if (!userId) {
      await markConnectTerminal(connect.id, { failed: true })
      logger.error('paybox connect: failed to bind identity')
      return NextResponse.redirect(`${appUrl}/onboarding?error=connect_identity_failed`)
    }
    await storePayboxTokens(userId, result, connect.oauthClientId)

    if (!(await verifyPayboxConnection(result.accessToken))) {
      await markConnectTerminal(connect.id, { failed: true })
      logger.error('paybox connect: live verification failed')
      return NextResponse.redirect(`${appUrl}/onboarding?error=connect_verification_failed`)
    }

    await completeConnect(connect.id)
    return NextResponse.redirect(`${appUrl}/connect/paybox/success`)
  } catch (err) {
    await markConnectTerminal(connect.id, { failed: true })
    logger.error('paybox connect callback error', { error: err instanceof Error ? err.message : String(err) })
    return NextResponse.redirect(`${appUrl}/onboarding?error=connect_failed`)
  }
}

/**
 * Complete an in-thread (iMessage) GitHub connect: claim by state
 * (provider-bound), exchange the code, bind the chat identity (fail-closed on
 * the beta allowlist), store the token, verify with a live /user call, and
 * only then mark complete so the sweep resumes the original request.
 */
async function handleGithubConnectCallback(
  code: string | null,
  state: string,
  appUrl: string
): Promise<NextResponse> {
  const { logger } = await import('@/lib/logger')
  if (!code) return NextResponse.redirect(`${appUrl}/onboarding?error=connect_no_code`)

  const connect = await claimConnectByState(state, 'github')
  if (!connect) return NextResponse.redirect(`${appUrl}/onboarding?error=connect_state_invalid`)
  if (connect.platform !== 'imessage') {
    await markConnectTerminal(connect.id, { failed: true })
    return NextResponse.redirect(`${appUrl}/onboarding?error=connect_state_invalid`)
  }

  try {
    const result = await exchangeGithubCode(code)
    const userId = await bindSpectrumIdentity(connect.chatId)
    if (!userId) {
      await markConnectTerminal(connect.id, { failed: true })
      logger.error('github connect: failed to bind identity')
      return NextResponse.redirect(`${appUrl}/onboarding?error=connect_identity_failed`)
    }
    await storeGithubTokens(userId, result.accessToken, result.username)

    const check = await fetch('https://api.github.com/user', {
      headers: { Authorization: `Bearer ${result.accessToken}`, Accept: 'application/vnd.github+json', 'User-Agent': 'dinghy' },
    }).catch(() => null)
    if (!check?.ok) {
      await markConnectTerminal(connect.id, { failed: true })
      logger.error('github connect: live verification failed')
      return NextResponse.redirect(`${appUrl}/onboarding?error=connect_verification_failed`)
    }

    await completeConnect(connect.id)
    return NextResponse.redirect(`${appUrl}/connect/github/success`)
  } catch (err) {
    await markConnectTerminal(connect.id, { failed: true })
    logger.error('github connect callback error', { error: err instanceof Error ? err.message : String(err) })
    return NextResponse.redirect(`${appUrl}/onboarding?error=connect_failed`)
  }
}

/**
 * Complete an in-thread (iMessage) Oura or WHOOP connect: claim by state
 * (provider-bound), exchange the code, bind the chat identity (fail-closed on
 * the beta allowlist), store tokens, verify with a live profile read, and only
 * then mark complete so the sweep resumes the original request.
 */
async function handleHealthConnectCallback(
  provider: 'oura' | 'whoop',
  code: string | null,
  state: string,
  appUrl: string
): Promise<NextResponse> {
  const { logger } = await import('@/lib/logger')
  if (!code) return NextResponse.redirect(`${appUrl}/onboarding?error=connect_no_code`)

  const connect = await claimConnectByState(state, provider)
  if (!connect) return NextResponse.redirect(`${appUrl}/onboarding?error=connect_state_invalid`)
  if (connect.platform !== 'imessage') {
    await markConnectTerminal(connect.id, { failed: true })
    return NextResponse.redirect(`${appUrl}/onboarding?error=connect_state_invalid`)
  }

  try {
    const result = provider === 'oura' ? await exchangeOuraCode(code) : await exchangeWhoopCode(code)
    const userId = await bindSpectrumIdentity(connect.chatId)
    if (!userId) {
      await markConnectTerminal(connect.id, { failed: true })
      logger.error(`${provider} connect: failed to bind identity`)
      return NextResponse.redirect(`${appUrl}/onboarding?error=connect_identity_failed`)
    }
    if (provider === 'oura') await storeOuraTokens(userId, result.accessToken, result.refreshToken, result.expiresAt)
    else await storeWhoopTokens(userId, result.accessToken, result.refreshToken, result.expiresAt)

    const verifyUrl = provider === 'oura'
      ? 'https://api.ouraring.com/v2/usercollection/personal_info'
      : 'https://api.prod.whoop.com/developer/v2/user/profile/basic'
    const check = await fetch(verifyUrl, { headers: { Authorization: `Bearer ${result.accessToken}` } }).catch(() => null)
    if (!check?.ok) {
      await markConnectTerminal(connect.id, { failed: true })
      logger.error(`${provider} connect: live verification failed`)
      return NextResponse.redirect(`${appUrl}/onboarding?error=connect_verification_failed`)
    }

    await completeConnect(connect.id)
    return NextResponse.redirect(`${appUrl}/connect/${provider}/success`)
  } catch (err) {
    await markConnectTerminal(connect.id, { failed: true })
    logger.error(`${provider} connect callback error`, { error: err instanceof Error ? err.message : String(err) })
    return NextResponse.redirect(`${appUrl}/onboarding?error=connect_failed`)
  }
}

function decodeURIComponentSafe(value: string | undefined): string | null {
  if (!value) return null
  try { return decodeURIComponent(value) } catch { return null }
}

function isIanaTimezone(value: string): boolean {
  if (value.length > 80 || !/^[A-Za-z_+\-/]+$/.test(value)) return false
  try { Intl.DateTimeFormat(undefined, { timeZone: value }); return true } catch { return false }
}

async function handleDockOAuthBrokerCallback(
  provider: DockBrokerProvider,
  code: string | null,
  state: string,
  request: NextRequest,
): Promise<NextResponse> {
  const parsed = parseDockOAuthState(state)
  if (!parsed || parsed.provider !== provider) {
    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? request.nextUrl.origin
    return NextResponse.redirect(`${appUrl}/onboarding?error=dock_oauth_state_invalid`)
  }

  const callbackBase = `${parsed.callbackOrigin}/api/connect/${provider}/callback`
  const oauthErr = request.nextUrl.searchParams.get('error')
  if (oauthErr || !code) {
    const errUrl = new URL(callbackBase)
    errUrl.searchParams.set('error', oauthErr || 'no_code')
    errUrl.searchParams.set('state', parsed.dockState)
    return NextResponse.redirect(errUrl.toString())
  }

  try {
    if (provider === 'google') {
      const result = await exchangeGoogleCode(code)
      const ok = await verifyGoogleConnection(result.accessToken, result.refreshToken)
      if (!ok) {
        const errUrl = new URL(callbackBase)
        errUrl.searchParams.set('error', 'google_verification_failed')
        errUrl.searchParams.set('state', parsed.dockState)
        return NextResponse.redirect(errUrl.toString())
      }
      const ticket = mintDockGrantTicket({
        provider: 'google',
        codeChallenge: parsed.codeChallenge,
        dockState: parsed.dockState,
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
        expiresAt: result.expiresAt ? result.expiresAt.toISOString() : null,
        accountId: result.email,
        scopes: ['openid', 'email', 'gmail.readonly', 'gmail.send', 'calendar.readonly', 'calendar.events'],
      })
      const okUrl = new URL(callbackBase)
      okUrl.searchParams.set('ticket', ticket)
      okUrl.searchParams.set('state', parsed.dockState)
      return NextResponse.redirect(okUrl.toString())
    }

    const ghResult = await exchangeGithubCode(code)
    const ticket = mintDockGrantTicket({
      provider: 'github',
      codeChallenge: parsed.codeChallenge,
      dockState: parsed.dockState,
      accessToken: ghResult.accessToken,
      refreshToken: null,
      expiresAt: null,
      accountId: ghResult.username,
      scopes: ['repo', 'notifications', 'read:user'],
    })
    const okUrl = new URL(callbackBase)
    okUrl.searchParams.set('ticket', ticket)
    okUrl.searchParams.set('state', parsed.dockState)
    return NextResponse.redirect(okUrl.toString())
  } catch (err) {
    const errUrl = new URL(callbackBase)
    errUrl.searchParams.set(
      'error',
      (err instanceof Error ? err.message : 'oauth_exchange_failed').slice(0, 140),
    )
    errUrl.searchParams.set('state', parsed.dockState)
    return NextResponse.redirect(errUrl.toString())
  }
}
