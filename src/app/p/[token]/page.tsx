import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import {
  appBaseUrl,
  extractPageFeatures,
  loadPublicPageByToken,
} from '@/lib/files/first-party-page'
import { renderHtml } from '@/lib/files/render'
import { MultiplayerSurface } from './MultiplayerSurface'
import styles from './multiplayer.module.css'

export const dynamic = 'force-dynamic'

function formatShortExpiry(iso: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' })
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ token: string }>
}): Promise<Metadata> {
  const { token } = await params
  const page = await loadPublicPageByToken(token)
  if (!page) {
    return {
      title: 'Expired or unavailable',
      robots: { index: false, follow: false },
    }
  }

  const base = appBaseUrl()
  const ogUrl = `${base}/api/og/p/${encodeURIComponent(token)}`

  return {
    title: page.title,
    description: page.subtitle ?? 'Interactive page created over iMessage with Dinghy.',
    robots: { index: false, follow: false },
    openGraph: {
      title: page.title,
      description: page.subtitle ?? 'Interactive page created over iMessage with Dinghy.',
      url: `${base}/p/${encodeURIComponent(token)}`,
      siteName: 'Dinghy',
      ...(page.googleDerived
        ? {}
        : {
            images: [{ url: ogUrl, width: 1200, height: 630, alt: page.title }],
          }),
    },
    twitter: {
      card: 'summary_large_image',
      title: page.title,
      ...(page.googleDerived ? {} : { images: [ogUrl] }),
    },
  }
}

export default async function SharedDinghyPage({
  params,
}: {
  params: Promise<{ token: string }>
}) {
  const { token } = await params
  const page = await loadPublicPageByToken(token)
  if (!page) notFound()

  const pdfHref = `/api/p/${encodeURIComponent(token)}/pdf`
  const html = renderHtml(
    {
      title: page.title,
      ...(page.subtitle ? { subtitle: page.subtitle } : {}),
      body: page.markdown,
    },
    {
      imageryState: 'fallback',
      ...(page.replyLine ? { replyLine: page.replyLine } : {}),
    }
  )
  const features = extractPageFeatures(page.markdown, page.kind)
  const expiryLabel = formatShortExpiry(page.expiresAt)

  return (
    <div className={styles.shell}>
      <header className={styles.topbar}>
        <div className={styles.topbarInner}>
          <Link href="/" className={styles.brand}>
            <Image src="/icon-192.png" alt="" width={26} height={26} />
            Dinghy
          </Link>
          <div className={styles.topbarRight}>
            {expiryLabel && (
              <span className={styles.expiryBadge}>Revocable · Expires {expiryLabel}</span>
            )}
            {(features.isGroupPlan || features.votableOptions.length > 0 || features.checklistItems.length > 0) && (
              <a href="#group-board" className={styles.jumpBtn}>
                Group RSVP &darr;
              </a>
            )}
            <a href={pdfHref} className={styles.pdfBtn}>
              Download PDF
            </a>
          </div>
        </div>
      </header>

      <MultiplayerSurface
        token={token}
        html={html}
        initialState={page.sharedState}
        features={features}
      />

      <footer className={styles.viralFoot}>
        <span className={styles.viralLeft}>Built in one text over iMessage with Dinghy</span>
        <Link href="/#waitlist" className={styles.viralCta}>
          Get your own Dinghy line &rarr;
        </Link>
      </footer>
    </div>
  )
}
