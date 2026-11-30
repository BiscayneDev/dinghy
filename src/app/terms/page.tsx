import type { Metadata } from 'next'
import Link from 'next/link'
import { CoastShell, shellStyles } from '@/components/brand/CoastShell'
import styles from '../legal.module.css'

export const metadata: Metadata = {
  title: 'Terms of Service',
  description: 'Terms governing use of Dinghy over iMessage and getdinghy.sh.',
}

export default function TermsOfService() {
  return (
    <CoastShell
      home
      right={
        <Link href="/" className={shellStyles.navlink}>
          &larr; Home
        </Link>
      }
    >
      <div className={styles.kicker}>Terms of Service</div>
      <h1 className={styles.title}>
        Clear rules, <em>human in command</em>
      </h1>
      <p className={styles.updated}>Last updated: November 30, 2026</p>

      <div className={styles.prose}>
        <section className={styles.section}>
          <h2 className={styles.h2}>1. Agreement</h2>
          <p className={styles.p}>
            By texting Dinghy or using getdinghy.sh, you agree to these Terms of Service. Dinghy is operated by Biscayne Ventures (&ldquo;we&rdquo;, &ldquo;us&rdquo;). If you do not agree, do not use the service.
          </p>
        </section>

        <section className={styles.section}>
          <h2 className={styles.h2}>2. The service &amp; confirmation model</h2>
          <p className={styles.p}>
            Dinghy is an AI assistant delivered over iMessage in private beta. AI outputs can contain errors; verify critical facts before relying on them. Actions that send email, issue calendar invitations, mutate GitHub repositories, use saved browser logins, or authorize spend present an explicit draft or approval prompt and execute only after you confirm. You are responsible for actions you confirm.
          </p>
        </section>

        <section className={styles.section}>
          <h2 className={styles.h2}>3. Connected accounts &amp; device security</h2>
          <p className={styles.p}>
            You may connect only accounts (Google, GitHub, PayBox, Oura, WHOOP, Dock, or website sessions) that you own or are authorized to operate. You can disconnect any integration at any time from your <Link className={styles.link} href="/profile">profile</Link> or in chat. Because Dinghy operates over your iMessage handle, keep your Apple devices and phone number secure: anyone able to send messages from your handle can instruct your Dinghy.
          </p>
        </section>

        <section className={styles.section}>
          <h2 className={styles.h2}>4. Wallet &amp; payment rails</h2>
          <p className={styles.p}>
            Wallet reads, USDC top-ups, and virtual-card payment requests are facilitated through PayBox under your own PayBox passkey credentials and daily spend caps. Biscayne Ventures does not custody your funds or hold your private keys.
          </p>
        </section>

        <section className={styles.section}>
          <h2 className={styles.h2}>5. Acceptable use</h2>
          <p className={styles.p}>
            Do not use Dinghy to violate the law, send unsolicited bulk mail, abuse third-party websites via sandboxed browsing, attempt unauthorized access to another person&rsquo;s accounts, or circumvent daily usage allowances. We may suspend or terminate access that puts users, third parties, or our infrastructure at risk.
          </p>
        </section>

        <section className={styles.section}>
          <h2 className={styles.h2}>6. Privacy</h2>
          <p className={styles.p}>
            Our collection, isolation, and deletion practices &mdash; including Google API Limited Use commitments &mdash; are detailed in our <Link className={styles.link} href="/privacy">Privacy Policy</Link>.
          </p>
        </section>

        <section className={styles.section}>
          <h2 className={styles.h2}>7. Disclaimers &amp; limitation of liability</h2>
          <p className={styles.p}>
            Dinghy is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo; without warranties of any kind, express or implied. To the maximum extent permitted by law, Biscayne Ventures is not liable for indirect, incidental, special, or consequential damages, or for external actions, messages, merges, or transactions that you confirmed.
          </p>
        </section>

        <section className={styles.section}>
          <h2 className={styles.h2}>8. Changes &amp; contact</h2>
          <p className={styles.p}>
            We may update these terms as Dinghy evolves and will post the updated effective date above. Continued use after an update constitutes acceptance. Questions:{' '}
            <a className={styles.link} href="mailto:halsey@biscayneventures.xyz">
              halsey@biscayneventures.xyz
            </a>.
          </p>
        </section>
      </div>
    </CoastShell>
  )
}
