import { redirect } from 'next/navigation'
import { getSession } from '@/lib/auth/session'
import { PaperPage } from '@/components/brand/PaperPage'

export const dynamic = 'force-dynamic'

const ERROR_COPY: Record<string, string> = {
  oauth_state_mismatch: 'That sign-in session expired before returning. Start a fresh connection from chat or your profile.',
  connect_state_invalid: 'That one-use connect link was already used or expired. Ask Dinghy in iMessage for a fresh link.',
  connect_verification_failed: 'The provider returned without verifying access. Ask Dinghy for a fresh link and approve the requested scopes.',
  invalid_or_expired_token: 'That sign-in link expired. Request a new sign-in code at /login.',
}

export default async function OnboardingRedirectPage({
  searchParams,
}: {
  searchParams: Promise<{ connected?: string; via?: string; error?: string }>
}) {
  const { connected, via, error } = await searchParams
  const session = await getSession()

  if (!error && via !== 'chat' && session) {
    redirect(connected ? `/profile?connected=${encodeURIComponent(connected)}` : '/profile')
  }

  if (connected && via === 'chat') {
    return (
      <PaperPage
        label="Account connected"
        title="Connected to"
        accent="Dinghy"
        body="Your account is verified. Return to Messages — Dinghy will confirm right in your thread."
        action={{ href: '/profile', label: 'Open profile' }}
      />
    )
  }

  if (error) {
    return (
      <PaperPage
        label="Connection status"
        title="Could not finish"
        accent="connecting"
        body={ERROR_COPY[error] ?? 'The connection did not complete. Ask Dinghy in iMessage for a fresh link or sign in below.'}
        action={{ href: session ? '/profile' : '/login', label: session ? 'Back to profile' : 'Sign in' }}
      />
    )
  }

  redirect(session ? '/profile' : '/login')
}
