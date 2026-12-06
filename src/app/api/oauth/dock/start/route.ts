import { NextRequest, NextResponse } from 'next/server'
import { getAuthUrl as getGoogleAuthUrl, GOOGLE_OAUTH_SCOPES } from '@/lib/integrations/google'
import { getAuthUrl as getGithubAuthUrl } from '@/lib/integrations/github'
import {
  isAllowedDockOrigin,
  isValidDockStateNonce,
  isValidPkceChallenge,
  mintDockOAuthState,
  type DockBrokerProvider,
} from '@/lib/dock-oauth-broker'

export async function GET(request: NextRequest): Promise<NextResponse> {
  const sp = request.nextUrl.searchParams
  const provider = sp.get('provider') as DockBrokerProvider | null
  const codeChallenge = sp.get('code_challenge') ?? ''
  const dockState = sp.get('dock_state') ?? ''
  const callbackOrigin = sp.get('callback_origin') ?? ''

  if (provider !== 'google' && provider !== 'github') {
    return NextResponse.json({ error: 'Unsupported provider' }, { status: 400 })
  }
  if (!isAllowedDockOrigin(callbackOrigin)) {
    return NextResponse.json({ error: 'Disallowed callback_origin' }, { status: 400 })
  }
  if (!isValidPkceChallenge(codeChallenge) || !isValidDockStateNonce(dockState)) {
    return NextResponse.json({ error: 'Invalid PKCE parameters' }, { status: 400 })
  }

  const sealedState = mintDockOAuthState({
    provider,
    codeChallenge,
    dockState,
    callbackOrigin,
  })

  if (provider === 'google') {
    const authUrl = getGoogleAuthUrl(GOOGLE_OAUTH_SCOPES, sealedState, {
      forceConsent: true,
      selectAccount: true,
    })
    return NextResponse.redirect(authUrl)
  }

  const ghAuthUrl = getGithubAuthUrl(['repo', 'notifications', 'read:user'], sealedState)
  return NextResponse.redirect(ghAuthUrl)
}
