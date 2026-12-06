import { describe, expect, it, beforeEach } from 'vitest'
import { randomBytes } from 'crypto'
import {
  computePkceChallenge,
  isAllowedDockOrigin,
  isDockBrokerState,
  mintDockGrantTicket,
  mintDockOAuthState,
  mintGoogleRefreshTicket,
  parseDockOAuthState,
  redeemDockGrantTicket,
  unsealGoogleRefreshTicket,
} from '../dock-oauth-broker'

describe('dock-oauth-broker', () => {
  beforeEach(() => {
    process.env.ENCRYPTION_KEY = randomBytes(32).toString('hex')
  })

  it('validates allowlisted Dock origins strictly', () => {
    expect(isAllowedDockOrigin('https://dock-harness.vercel.app')).toBe(true)
    expect(isAllowedDockOrigin('https://mission-control-two-ebon.vercel.app')).toBe(true)
    expect(isAllowedDockOrigin('http://localhost:3000')).toBe(true)
    expect(isAllowedDockOrigin('https://evil.example.com')).toBe(false)
    expect(isAllowedDockOrigin('https://dock-harness.vercel.app/extra')).toBe(false)
  })

  it('mints and parses AES-256-GCM state and enforces RFC-7636 PKCE S256 on grant redemption', () => {
    const verifier = randomBytes(32).toString('base64url')
    const challenge = computePkceChallenge(verifier)
    const dockState = randomBytes(24).toString('base64url')

    const sealedState = mintDockOAuthState({
      provider: 'google',
      codeChallenge: challenge,
      dockState,
      callbackOrigin: 'https://dock-harness.vercel.app',
    })

    expect(isDockBrokerState(sealedState)).toBe(true)
    expect(sealedState.length).toBeLessThan(400)

    const parsed = parseDockOAuthState(sealedState)
    expect(parsed).toEqual({
      provider: 'google',
      codeChallenge: challenge,
      dockState,
      callbackOrigin: 'https://dock-harness.vercel.app',
    })

    const ticket = mintDockGrantTicket({
      provider: 'google',
      codeChallenge: challenge,
      dockState,
      accessToken: 'ya29.test-access',
      refreshToken: '1//0g-test-refresh',
      expiresAt: '2026-12-06T18:00:00.000Z',
      accountId: 'founder@openshipyard.xyz',
      scopes: ['openid', 'email', 'calendar.events'],
    })

    // Wrong verifier is rejected
    expect(
      redeemDockGrantTicket({
        ticket,
        codeVerifier: randomBytes(32).toString('base64url'),
      }),
    ).toBeNull()

    // Exact PKCE S256 verifier succeeds and mints a sealed refreshTicket
    const redeemed = redeemDockGrantTicket({ ticket, codeVerifier: verifier })
    expect(redeemed).not.toBeNull()
    expect(redeemed?.provider).toBe('google')
    expect(redeemed?.accountId).toBe('founder@openshipyard.xyz')
    expect(redeemed?.accessToken).toBe('ya29.test-access')
    expect(redeemed?.refreshTicket).toBeTruthy()
    expect(unsealGoogleRefreshTicket(redeemed!.refreshTicket!)).toBe('1//0g-test-refresh')
  })

  it('also mints and redeems GitHub PKCE grants without refresh tickets', () => {
    const verifier = randomBytes(32).toString('base64url')
    const challenge = computePkceChallenge(verifier)
    const dockState = randomBytes(24).toString('base64url')

    const ticket = mintDockGrantTicket({
      provider: 'github',
      codeChallenge: challenge,
      dockState,
      accessToken: 'gho_testtoken1234567890',
      refreshToken: null,
      expiresAt: null,
      accountId: 'BiscayneDev',
      scopes: ['repo', 'notifications', 'read:user'],
    })

    const redeemed = redeemDockGrantTicket({ ticket, codeVerifier: verifier })
    expect(redeemed?.provider).toBe('github')
    expect(redeemed?.accountId).toBe('BiscayneDev')
    expect(redeemed?.refreshTicket).toBeNull()
    expect(mintGoogleRefreshTicket('rt')).toBeTruthy()
  })
})
