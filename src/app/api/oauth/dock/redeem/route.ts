import { NextRequest, NextResponse } from 'next/server'
import { redeemDockGrantTicket } from '@/lib/dock-oauth-broker'

export async function POST(request: NextRequest): Promise<NextResponse> {
  let body: { ticket?: unknown; code_verifier?: unknown }
  try {
    body = (await request.json()) as { ticket?: unknown; code_verifier?: unknown }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const ticket = typeof body.ticket === 'string' ? body.ticket.trim() : ''
  const codeVerifier = typeof body.code_verifier === 'string' ? body.code_verifier.trim() : ''
  if (!ticket || !codeVerifier) {
    return NextResponse.json({ error: 'Missing ticket or code_verifier' }, { status: 400 })
  }

  const grant = redeemDockGrantTicket({ ticket, codeVerifier })
  if (!grant) {
    return NextResponse.json({ error: 'Invalid or expired OAuth grant ticket' }, { status: 400 })
  }

  return NextResponse.json({
    jti: grant.jti,
    provider: grant.provider,
    dockState: grant.dockState,
    accessToken: grant.accessToken,
    refreshToken: grant.refreshToken,
    refreshTicket: grant.refreshTicket,
    expiresAt: grant.expiresAt,
    accountId: grant.accountId,
    scopes: grant.scopes,
  })
}
