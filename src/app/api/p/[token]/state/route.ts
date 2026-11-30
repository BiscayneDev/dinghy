import { NextRequest, NextResponse } from 'next/server'
import {
  applyPageMutation,
  loadPublicPageByToken,
  validatePageMutation,
} from '@/lib/files/first-party-page'

export const dynamic = 'force-dynamic'

const RATE_WINDOW_MS = 60_000
const RATE_MAX_WRITES = 35
const ipBuckets = new Map<string, { count: number; resetAt: number }>()

function allowWrite(ip: string, now = Date.now()): boolean {
  if (ipBuckets.size > 2000) {
    for (const [k, v] of ipBuckets) if (v.resetAt <= now) ipBuckets.delete(k)
  }
  const cur = ipBuckets.get(ip)
  if (!cur || cur.resetAt <= now) {
    ipBuckets.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS })
    return true
  }
  if (cur.count >= RATE_MAX_WRITES) return false
  cur.count += 1
  return true
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
): Promise<NextResponse> {
  const { token } = await params
  const page = await loadPublicPageByToken(token)
  if (!page) {
    return NextResponse.json({ ok: false, error: 'Page not found or expired' }, { status: 404 })
  }
  return NextResponse.json(
    {
      ok: true,
      sharedState: page.sharedState,
      updatedAt: page.sharedStateUpdatedAt,
    },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } }
  )
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
): Promise<NextResponse> {
  const ip = (request.headers.get('x-forwarded-for') ?? 'local').split(',')[0]?.trim() || 'local'
  if (!allowWrite(ip)) {
    return NextResponse.json({ ok: false, error: 'Too many updates. Wait a moment and try again.' }, { status: 429 })
  }

  const rawText = await request.text()
  if (rawText.length > 8_192) {
    return NextResponse.json({ ok: false, error: 'Payload too large.' }, { status: 413 })
  }

  let parsedBody: unknown
  try {
    parsedBody = JSON.parse(rawText)
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON.' }, { status: 400 })
  }

  const validated = validatePageMutation(parsedBody)
  if ('error' in validated) {
    return NextResponse.json({ ok: false, error: validated.error }, { status: 400 })
  }

  const { token } = await params
  const existing = await loadPublicPageByToken(token)
  if (!existing) {
    return NextResponse.json({ ok: false, error: 'Page not found, expired, or revoked.' }, { status: 404 })
  }

  try {
    const updated = await applyPageMutation(token, validated)
    if (!updated) {
      return NextResponse.json({ ok: false, error: 'Page not found, expired, or revoked.' }, { status: 404 })
    }
    return NextResponse.json(
      { ok: true, sharedState: updated, updatedAt: new Date().toISOString() },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } }
    )
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Update failed'
    const status = /limit_reached|too_large/.test(msg) ? 422 : 400
    return NextResponse.json({ ok: false, error: msg.replace(/_/g, ' ') }, { status })
  }
}
