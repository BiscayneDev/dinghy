import type { Metadata } from 'next'
import Link from 'next/link'
import { CoastShell, shellStyles } from '@/components/brand/CoastShell'
import styles from '../legal.module.css'

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description: 'How Dinghy protects your messages, connected accounts, and Google user data.',
}

export default function PrivacyPolicy() {
  return (
    <CoastShell
      home
      right={
        <Link href="/" className={shellStyles.navlink}>
          &larr; Home
        </Link>
      }
    >
      <div className={styles.kicker}>Privacy &amp; Data Architecture</div>
      <h1 className={styles.title}>
        Built to work for you, <em>never on you</em>
      </h1>
      <p className={styles.updated}>Last updated: November 30, 2026</p>

      <div className={styles.summaryGrid}>
        <div className={styles.summaryCard}>
          <div className={styles.summaryTag}>Zero Model Training</div>
          <p className={styles.summaryText}>
            Your messages, Gmail, Calendar, and GitHub data are never sold, used for ads, or used to train AI models.
          </p>
        </div>
        <div className={styles.summaryCard}>
          <div className={styles.summaryTag}>Confirm Before Acting</div>
          <p className={styles.summaryText}>
            Outgoing emails, calendar invites, GitHub writes, and spend approvals show an exact server-rendered preview and wait for your explicit yes.
          </p>
        </div>
        <div className={styles.summaryCard}>
          <div className={styles.summaryTag}>Passkey Custody</div>
          <p className={styles.summaryText}>
            PayBox holds wallet keys and virtual cards behind your passkey. Dinghy never sees raw card numbers or private keys.
          </p>
        </div>
        <div className={styles.summaryCard}>
          <div className={styles.summaryTag}>In-Chat Control</div>
          <p className={styles.summaryText}>
            Text <span className={styles.code}>/memory</span>, <span className={styles.code}>forget &hellip;</span>, <span className={styles.code}>export my data</span>, or <span className={styles.code}>erase my account</span> any time.
          </p>
        </div>
      </div>

      <div className={styles.prose}>
        <section className={styles.section}>
          <h2 className={styles.h2}>What Dinghy is</h2>
          <p className={styles.p}>
            Dinghy is an AI first mate for founders and builders, reached over iMessage. When you connect accounts, Dinghy can read and summarize your email, calendar, GitHub repositories, and wearable recovery, prepare research briefs, and execute external actions only after you confirm. Dinghy is operated by Biscayne Ventures (&ldquo;we&rdquo;) at getdinghy.sh.
          </p>
        </section>

        <section className={styles.section}>
          <h2 className={styles.h2}>Information we collect</h2>
          <p className={styles.p}>
            <strong>Your chat identity:</strong> the phone number or Apple ID handle you text Dinghy from, your first name if provided on the beta waitlist, and your timezone.
          </p>
          <p className={styles.p}>
            <strong>Messages and inspectable memory:</strong> your iMessage thread with Dinghy so it retains context, plus concise durable facts you share. You can inspect everything remembered by texting <span className={styles.code}>/memory</span> and remove any item immediately with <span className={styles.code}>forget &lt;topic&gt;</span> or <span className={styles.code}>forget everything</span>.
          </p>
          <p className={styles.p}>
            <strong>Connected account credentials:</strong> when you connect Google, GitHub, Oura, WHOOP, PayBox, or a paired Dock workspace, we store OAuth/connector tokens encrypted at rest with AES-256-GCM. Single-use connect links are stored only as SHA-256 hashes and expire automatically.
          </p>
          <p className={styles.p}>
            <strong>Generated files and reminders:</strong> documents you ask Dinghy to publish (hosted on expiring 7-day links you can revoke in chat) and reminders you schedule.
          </p>
        </section>

        <section className={styles.section}>
          <h2 className={styles.h2}>Google user data &amp; Limited Use</h2>
          <p className={styles.p}>If you connect a Google account, Dinghy requests least-privilege OAuth scopes:</p>
          <ul className={styles.list}>
            <li><strong>Gmail read</strong> &mdash; to search, read, and summarize email on request and for your optional morning briefing.</li>
            <li><strong>Gmail send</strong> &mdash; to send an email or reply only after you review the exact server-rendered draft and reply Y.</li>
            <li><strong>Google Calendar</strong> &mdash; to read schedule availability and create, update, or cancel events you request.</li>
            <li><strong>Basic profile (email address)</strong> &mdash; to identify which Google account is connected when multiple accounts are linked.</li>
          </ul>
          <p className={styles.p}>
            <strong>Isolation and egress protection:</strong> email and calendar content is fetched live when needed; we do not mirror your mailbox. Turns that read Google data are tagged <span className={styles.code}>google_derived</span>: an automated egress leak guard blocks verbatim email spans, addresses, and confirmation numbers from being copied into web searches or third-party tool calls, and vector embeddings are withheld unless an explicitly verified private endpoint is configured.
          </p>
          <p className={styles.p}>
            <strong>First look on connect:</strong> when you first link Google, Dinghy inspects recent calendar titles/times and inbox headers (sender and subject, never message bodies) without calling an AI model so it recognizes key contacts.
          </p>
          <p className={styles.p}>
            <strong>Who processes it:</strong> relevant context is routed through the Shipyard Inference gateway to generate your reply under zero-training provider terms. We never sell Google user data, never use it for advertising, and never use it to train AI models. Humans at Biscayne Ventures do not read your Google data except with your explicit permission, when required for security/abuse response, or to comply with law.
          </p>
          <p className={styles.p}>
            Dinghy&rsquo;s use and transfer of information received from Google APIs to any other app adheres to the{' '}
            <a className={styles.link} href="https://developers.google.com/terms/api-services-user-data-policy">
              Google API Services User Data Policy
            </a>
            , including the Limited Use requirements.
          </p>
        </section>

        <section className={styles.section}>
          <h2 className={styles.h2}>Optional Dock pairing</h2>
          <p className={styles.p}>
            Dinghy runs standalone. If you pair a Dock multi-agent workspace, Dinghy stores only your paired Chief of Staff handle and an encrypted connector token &mdash; never Dock&rsquo;s model keys. Tasks you address to your Chief of Staff are relayed over HTTPS and approvals return to your iMessage thread for explicit yes/no confirmation. Text <span className={styles.code}>unlink dock</span> at any time to sever the link.
          </p>
        </section>

        <section className={styles.section}>
          <h2 className={styles.h2}>Infrastructure providers</h2>
          <p className={styles.p}>Each subprocessor handles data solely to operate Dinghy:</p>
          <ul className={styles.list}>
            <li><strong>Supabase</strong> &mdash; PostgreSQL storage with Row-Level Security and AES-256-GCM token encryption</li>
            <li><strong>Vercel</strong> &mdash; serverless application hosting</li>
            <li><strong>Shipyard Inference</strong> &mdash; model routing to contractual no-train inference providers</li>
            <li><strong>Photon / Spectrum</strong> &mdash; iMessage transport</li>
            <li><strong>E2B</strong> &mdash; isolated per-user sandboxed computer when you ask Dinghy to run code or browse</li>
            <li><strong>PayBox</strong> &mdash; passkey-authenticated wallet reads, USDC on-ramps, and origin-bound virtual cards</li>
          </ul>
        </section>

        <section className={styles.section}>
          <h2 className={styles.h2}>Data portability, retention &amp; instant deletion</h2>
          <p className={styles.p}>We retain account data only while your account remains active:</p>
          <ul className={styles.list}>
            <li>
              <strong>Export in chat:</strong> text <span className={styles.code}>export my data</span> to receive a portable archive of your profile, memories, reminders, and thread history.
            </li>
            <li>
              <strong>Disconnect integrations:</strong> disconnect any provider on your <Link className={styles.link} href="/profile">profile</Link> or revoke Google directly at{' '}
              <a className={styles.link} href="https://myaccount.google.com/permissions">
                myaccount.google.com/permissions
              </a>.
            </li>
            <li>
              <strong>Erase account:</strong> use the account erasure control on <Link className={styles.link} href="/profile">/profile</Link>, text <span className={styles.code}>erase my account</span>, or email{' '}
              <a className={styles.link} href="mailto:halsey@biscayneventures.xyz">
                halsey@biscayneventures.xyz
              </a>{' '}
              to permanently purge tokens, messages, memories, and hosted files.
            </li>
          </ul>
        </section>

        <section className={styles.section}>
          <h2 className={styles.h2}>Children, updates &amp; contact</h2>
          <p className={styles.p}>
            Dinghy is not directed to anyone under 13. If we update this policy we will revise the date above, and we will notify you in chat before any material change affecting connected account data takes effect. Questions:{' '}
            <a className={styles.link} href="mailto:halsey@biscayneventures.xyz">
              halsey@biscayneventures.xyz
            </a>{' '}
            &middot; <Link className={styles.link} href="/terms">Terms of Service</Link>.
          </p>
        </section>
      </div>
    </CoastShell>
  )
}
