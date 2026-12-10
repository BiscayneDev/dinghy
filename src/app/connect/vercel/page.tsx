import type { Metadata } from 'next'
import { PaperPage } from '@/components/brand/PaperPage'
import { vercelLinkIsLive } from '@/lib/integrations/vercel'
import { TokenForm } from './TokenForm'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Connect Vercel',
  description: 'Paste a Vercel access token so Dinghy can read your projects and deployments.',
  robots: { index: false, follow: false },
  metadataBase: new URL('https://www.getdinghy.sh'),
}

export default async function VercelConnectPage({
  searchParams,
}: {
  searchParams: Promise<{ t?: string }>
}): Promise<React.JSX.Element> {
  const { t } = await searchParams
  const live = t ? await vercelLinkIsLive(t).catch(() => false) : false

  return (
    <PaperPage
      label="dinghy · vercel"
      title="connect"
      accent="vercel"
      body="In Vercel, open Account Settings, then Tokens, make a token named Dinghy, and paste it here. It's saved encrypted, never shown again, and never goes through your texts."
      missing={live ? undefined : 'This link expired or was already used. Ask Dinghy for a fresh one.'}
      fine="Dinghy only reads projects and deployments. It never changes anything on Vercel. Revoke the token from Vercel any time."
    >
      {live && t ? <TokenForm linkToken={t} /> : null}
    </PaperPage>
  )
}
