import { createHash, randomBytes, timingSafeEqual } from 'crypto'
import { encrypt, decrypt } from '@/lib/crypto'

export type DockBrokerProvider = 'google' | 'github'

const STATE_PREFIX = 'dock_pkce_'
const STATE_TTL_MS = 10 * 60 * 1000 // 10 minutes
const GRANT_TTL_MS = 2 * 60 * 1000 // 2 minutes

const ALLOWED_DOCK_ORIGINS = new Set([
  'https://dock-harness.vercel.app',
  'https://mission-control-two-ebon.vercel.app',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
])

export function isAllowedDockOrigin(origin: string): boolean {
  try {
    const u = new URL(origin)
    return ALLOWED_DOCK_ORIGINS.has(u.origin) && origin === u.origin
  } catch {
    return false
  }
}

export function isValidPkceChallenge(challenge: string): boolean {
  return /^[A-Za-z0-9_-]{43,128}$/.test(challenge)
}

export function isValidDockStateNonce(nonce: string): boolean {
  return /^[A-Za-z0-9_-]{16,128}$/.test(nonce)
}

export function computePkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier, 'utf8').digest('base64url')
}

function sealCompact(payload: unknown): string {
  const { iv, tag, ciphertext } = encrypt(JSON.stringify(payload))
  const packed = Buffer.concat([
    Buffer.from(iv, 'base64'),
    Buffer.from(tag, 'base64'),
    Buffer.from(ciphertext, 'base64'),
  ])
  return packed.toString('base64url')
}

function unsealCompact<T>(blob: string): T | null {
  try {
    const raw = Buffer.from(blob, 'base64url')
    if (raw.length <= 28) return null
    const iv = raw.subarray(0, 12).toString('base64')
    const tag = raw.subarray(12, 28).toString('base64')
    const ciphertext = raw.subarray(28).toString('base64')
    const plaintext = decrypt(ciphertext, iv, tag)
    return JSON.parse(plaintext) as T
  } catch {
    return null
  }
}

interface SealedStatePayload {
  v: 1
  kind: 'state'
  p: DockBrokerProvider
  cc: string
  ds: string
  co: string
  exp: number
}

export function isDockBrokerState(state: string | null | undefined): state is string {
  return typeof state === 'string' && state.startsWith(STATE_PREFIX)
}

export function mintDockOAuthState(input: {
  provider: DockBrokerProvider
  codeChallenge: string
  dockState: string
  callbackOrigin: string
}): string {
  if (input.provider !== 'google' && input.provider !== 'github') {
    throw new Error('Unsupported provider')
  }
  if (!isAllowedDockOrigin(input.callbackOrigin)) {
    throw new Error('Disallowed callback origin')
  }
  if (!isValidPkceChallenge(input.codeChallenge)) {
    throw new Error('Invalid PKCE code_challenge')
  }
  if (!isValidDockStateNonce(input.dockState)) {
    throw new Error('Invalid dock_state')
  }
  const payload: SealedStatePayload = {
    v: 1,
    kind: 'state',
    p: input.provider,
    cc: input.codeChallenge,
    ds: input.dockState,
    co: input.callbackOrigin,
    exp: Date.now() + STATE_TTL_MS,
  }
  return `${STATE_PREFIX}${sealCompact(payload)}`
}

export function parseDockOAuthState(state: string): {
  provider: DockBrokerProvider
  codeChallenge: string
  dockState: string
  callbackOrigin: string
} | null {
  if (!isDockBrokerState(state)) return null
  const decoded = unsealCompact<SealedStatePayload>(state.slice(STATE_PREFIX.length))
  if (!decoded || decoded.v !== 1 || decoded.kind !== 'state') return null
  if (decoded.p !== 'google' && decoded.p !== 'github') return null
  if (!isAllowedDockOrigin(decoded.co)) return null
  if (typeof decoded.exp !== 'number' || decoded.exp <= Date.now()) return null
  if (!isValidPkceChallenge(decoded.cc) || !isValidDockStateNonce(decoded.ds)) return null
  return {
    provider: decoded.p,
    codeChallenge: decoded.cc,
    dockState: decoded.ds,
    callbackOrigin: decoded.co,
  }
}

interface SealedGrantPayload {
  v: 1
  kind: 'grant'
  jti: string
  p: DockBrokerProvider
  cc: string
  ds: string
  exp: number
  at: string
  rt: string | null
  ea: string | null
  acct: string | null
  sc: string[]
}

export function mintDockGrantTicket(input: {
  provider: DockBrokerProvider
  codeChallenge: string
  dockState: string
  accessToken: string
  refreshToken: string | null
  expiresAt: string | null
  accountId: string | null
  scopes: string[]
}): string {
  const payload: SealedGrantPayload = {
    v: 1,
    kind: 'grant',
    jti: randomBytes(16).toString('hex'),
    p: input.provider,
    cc: input.codeChallenge,
    ds: input.dockState,
    exp: Date.now() + GRANT_TTL_MS,
    at: input.accessToken,
    rt: input.refreshToken,
    ea: input.expiresAt,
    acct: input.accountId,
    sc: input.scopes,
  }
  return sealCompact(payload)
}

interface SealedRefreshPayload {
  v: 1
  kind: 'google_refresh'
  rt: string
}

export function mintGoogleRefreshTicket(refreshToken: string): string {
  const payload: SealedRefreshPayload = {
    v: 1,
    kind: 'google_refresh',
    rt: refreshToken,
  }
  return sealCompact(payload)
}

export function unsealGoogleRefreshTicket(ticket: string): string | null {
  const decoded = unsealCompact<SealedRefreshPayload>(ticket)
  if (!decoded || decoded.v !== 1 || decoded.kind !== 'google_refresh') return null
  return typeof decoded.rt === 'string' && decoded.rt.length > 0 ? decoded.rt : null
}

export function redeemDockGrantTicket(input: {
  ticket: string
  codeVerifier: string
}): {
  jti: string
  provider: DockBrokerProvider
  dockState: string
  accessToken: string
  refreshToken: string | null
  refreshTicket: string | null
  expiresAt: string | null
  accountId: string | null
  scopes: string[]
} | null {
  if (!input.ticket || typeof input.codeVerifier !== 'string' || input.codeVerifier.length < 43) {
    return null
  }
  const decoded = unsealCompact<SealedGrantPayload>(input.ticket)
  if (!decoded || decoded.v !== 1 || decoded.kind !== 'grant') return null
  if (typeof decoded.exp !== 'number' || decoded.exp <= Date.now()) return null

  const actualChallenge = computePkceChallenge(input.codeVerifier)
  const a = Buffer.from(actualChallenge, 'utf8')
  const b = Buffer.from(decoded.cc, 'utf8')
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return null
  }

  return {
    jti: decoded.jti,
    provider: decoded.p,
    dockState: decoded.ds,
    accessToken: decoded.at,
    refreshToken: decoded.rt,
    refreshTicket: decoded.p === 'google' && decoded.rt ? mintGoogleRefreshTicket(decoded.rt) : null,
    expiresAt: decoded.ea,
    accountId: decoded.acct,
    scopes: Array.isArray(decoded.sc) ? decoded.sc : [],
  }
}
