import type { ImageResponse } from 'next/og'
import { NextRequest } from 'next/server'
import { clip, renderOgCard } from '@/lib/brand/og-card'
import { loadPublicPageByToken } from '@/lib/files/first-party-page'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
): Promise<ImageResponse> {
  const { token } = await params
  const page = await loadPublicPageByToken(token)

  if (!page || page.googleDerived) {
    return renderOgCard({
      label: 'dinghy page',
      title: 'a private page from dinghy',
      foot: 'made by dinghy · getdinghy.sh',
    })
  }

  const goingCount = Object.values(page.sharedState.rsvps ?? {}).filter((r) => r.status === 'in').length
  const kindLabel = page.kind === 'itinerary' ? 'itinerary' : 'live page'
  const label = goingCount > 0 ? `${kindLabel} · ${goingCount} in` : kindLabel

  return renderOgCard({
    label,
    title: clip(page.title.toLowerCase(), 76),
    sub: page.subtitle ? clip(page.subtitle, 108) : undefined,
    foot: 'made by dinghy · getdinghy.sh',
  })
}
