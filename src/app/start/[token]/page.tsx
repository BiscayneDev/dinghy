import Image from 'next/image'
import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { createServerClient } from '@/lib/supabase/server'
import { prettyPhone } from '@/lib/spectrum/photon-users'
import { startGooglePath, startReadyPath } from '@/lib/spectrum/start-link'
import StartButton from './start-button'
import styles from './start.module.css'

import { FirstText, PersonalLine } from './first-text'

export const viewport = { themeColor: '#faf8f1' }

export const metadata: Metadata = { title: 'Start with Dinghy', robots: { index: false, follow: false, noarchive: true } }
export const dynamic = 'force-dynamic'

export default async function StartPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  if (!/^[A-Za-z0-9_-]{32}$/.test(token)) notFound()
  const { data, error } = await createServerClient().from('waitlist')
    .select('name, dinghy_line, status, phone').eq('start_token', token).maybeSingle()
  if (error || !data || !['joined', 'invited', 'active'].includes(data.status) || !/^\+[1-9]\d{7,14}$/.test(data.dinghy_line ?? '')) notFound()
  // Already connected from this page: send them to their number. A missing column (migration 066
  // not applied yet) just means they see the connect screen.
  const { data: look } = await createServerClient().from('waitlist').select('first_look_status').eq('start_token', token).maybeSingle()
  if (look?.first_look_status) redirect(startReadyPath(token))
  const line = data.dinghy_line as string
  const firstName = (data.name ?? '').trim().split(/\s+/)[0] ?? ''
  const displayName = /^[\p{L}][\p{L}'-]{0,39}$/u.test(firstName) ? firstName : null
  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <div className={styles.brand}><Image src="/icon-192.png" alt="" width="34" height="34" /> Dinghy</div>
        <div className={styles.content}>
          <h1>{displayName ? `${displayName}, your line is ready.` : 'Your line is ready.'}</h1>
          <PersonalLine line={line} display={prettyPhone(line)} />
          <FirstText line={line} />
          <p className={styles.fine}>Review and send from the phone you signed up with. You can also text the number above directly.</p>
          <details className={styles.google}>
            <summary>Get a first look at my day with Google</summary>
            <p>I’ll check your calendar and inbox headers once for your first reply. I skip email bodies. No model reads this first look, and Google data is never used to train AI models. Disconnect anytime to stop access.</p>
            <a href="/privacy">How I use Google data</a>
            <StartButton href={startGooglePath(token)} label="Connect Google" secondary />
          </details>
        </div>
      </div>
    </main>
  )
}
