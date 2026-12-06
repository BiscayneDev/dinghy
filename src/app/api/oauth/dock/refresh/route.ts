import { NextRequest, NextResponse } from 'next/server'
import { getOAuth2Client } from '@/lib/integrations/google'
import { mintGoogleRefreshTicket, unsealGoogleRefreshTicket } from '@/lib/dock-oauth-broker'

export async function POST(request: NextRequest): Promise<NextResponse> {
  let body: { refreshTicket?: unknown }
  try {
    body = (await request.json()) as { refreshTicket?: unknown }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const rawTicket = typeof body.refreshTicket === 'string' ? body.refreshTicket.trim() : ''
  const refreshToken = unsealGoogleRefreshTicket(rawTicket)
  if (!refreshToken) {
    return NextResponse.json({ error: 'Invalid refresh ticket' }, { status: 400 })
  }

  try {
    const client = getOAuth2Client()
    client.setCredentials({ refresh_token: refreshToken })
    const { credentials } = await client.refreshAccessToken()
    if (!credentials.access_token) {
      return NextResponse.json({ error: 'Google token refresh returned no access_token' }, { status: 502 })
    }
    const nextRefresh = credentials.refresh_token || refreshToken
    return NextResponse.json({
      accessToken: credentials.access_token,
      expiresAt: credentials.expiry_date ? new Date(credentials.expiry_date).toISOString() : null,
      refreshTicket: mintGoogleRefreshTicket(nextRefresh),
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Google token refresh failed'
    return NextResponse.json({ error: msg }, { status: 502 })
  }
}
