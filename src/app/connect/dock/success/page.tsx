import type { Metadata } from 'next'
import { PaperPage } from '@/components/brand/PaperPage'

export const metadata: Metadata = {
    title: 'Dock connected · Dinghy',
    robots: { index: false, follow: false },
}

export const dynamic = 'force-dynamic'

export default async function ConnectDockSuccessPage({
    searchParams,
}: {
    searchParams: Promise<{ chief?: string; error?: string }>
}): Promise<React.JSX.Element> {
    const sp = await searchParams
    if (sp.error) {
        return (
            <PaperPage
                label="dinghy · connect"
                title="could not"
                accent="connect"
                body="That Dock connect link expired or was already used. Text Dinghy &quot;connect dock&quot; for a fresh one-tap link."
                action={{ href: '/profile', label: 'open your profile' }}
            />
        )
    }

    const chief = sp.chief?.trim() || 'your Chief of Staff'
    return (
        <PaperPage
            label="dinghy · connected"
            title="dock is"
            accent="connected"
            body={`Your Chief of Staff (${chief}) is linked to your iMessage thread. Head back to iMessage — ${chief} just sent a confirmation text.`}
            action={{ href: '/profile?connected=dock', label: 'view connected accounts' }}
            fine="Unlink any time from your profile or by texting &quot;unlink dock&quot; in iMessage."
        />
    )
}
