import type { Metadata } from 'next'
import { PaperPage } from '@/components/brand/PaperPage'
import { AutoHopClient } from './AutoHopClient'

const SITE_URL = 'https://www.getdinghy.sh'

export const metadata: Metadata = {
    title: 'Connect your Dock workspace',
    description: 'One tap to link your Chief of Staff and multi-agent workspace to Dinghy.',
    openGraph: {
        type: 'website',
        title: 'Connect your Dock workspace',
        description: 'One tap to link your Chief of Staff and multi-agent workspace to Dinghy.',
        siteName: 'Dinghy',
        images: [
            {
                url: '/api/og',
                width: 1200,
                height: 630,
                alt: 'Dinghy · Your first mate, one text away',
                type: 'image/png',
            },
        ],
    },
    twitter: {
        card: 'summary_large_image',
        title: 'Connect your Dock workspace',
        description: 'One tap to link your Chief of Staff and multi-agent workspace to Dinghy.',
        images: ['/api/og'],
    },
    robots: { index: false, follow: false },
    metadataBase: new URL(SITE_URL),
}

export const dynamic = 'force-dynamic'

export default async function ConnectDockLinkPage({
    searchParams,
}: {
    searchParams: Promise<{ connect?: string }>
}): Promise<React.JSX.Element> {
    const { connect } = await searchParams
    const authHref = connect ? `/api/integrations/dock/auth?connect=${encodeURIComponent(connect)}` : null

    return (
        <PaperPage
            label="dinghy · connect"
            title="connect"
            accent="dock"
            body="One tap to link your Dock multi-agent workspace and Chief of Staff to this iMessage thread."
            action={authHref ? { href: authHref, label: 'connect with dock' } : null}
            missing="This link is missing its token. Text Dinghy &quot;connect dock&quot; for a fresh one."
            fine="Nothing moves money or opens PRs without your explicit yes in iMessage."
        >
            {authHref ? <AutoHopClient href={authHref} /> : null}
        </PaperPage>
    )
}
