import Image from 'next/image'
import Link from 'next/link'
import { WaitlistSection } from './waitlist-section'
import { WorkLifeShowcase } from '@/components/landing/WorkLifeShowcase'
import s from './landing.module.css'

export const viewport = { themeColor: '#faf8f1' }

function Brand() {
  return <Link href="/" className={s.mark}><Image src="/icon-192.png" alt="" width={30} height={30} />Dinghy</Link>
}

export default function LandingPage() {
  return (
    <div className={s.home}>
      <header className={s.bar}>
        <Brand />
        <nav aria-label="Main">
          <a href="#showcase">Personal</a>
          <a href="#dock">Company</a>
          <Link href="/privacy">Privacy</Link>
        </nav>
        <div className={s.actions}>
          <Link href="/login">Sign in</Link>
          <a href="#waitlist" className={s.button}>Join beta ↓</a>
        </div>
      </header>
      <main>
        <section className={s.hero}>
          <div className={s.intro}>
            <a className={s.label} href="https://openshipyard.xyz/">By Open Shipyard</a>
            <h1>Your personal<br/>chief of staff,<br/><em>one text away.</em></h1>
            <p>Start the day with a brief in iMessage. Hand off the little things to Dinghy. When you need your team, bring in Dock by name.</p>
            <div className={s.actions}>
              <a className={s.button} href="#showcase">Try a conversation ↓</a>
              <a className={s.link} href="#dock">See Dock at work</a>
            </div>
          </div>
          <div className={s.scene}>
            <Image src="/hero-coast.jpg" alt="A boat crossing a quiet bay at sunset" fill priority unoptimized />
            <div className={s.brief}>
              <div className={s.threadHeader}>
                <Image src="/icon-192.png" alt="" width={30} height={30} />
                <strong>Dinghy</strong><span>Example · 7:30 AM</span>
              </div>
              <p>Good morning. Your 9 moved to 11, so you’ve got an hour for the pitch deck after school drop-off.</p>
              <a href="#showcase">Explore your morning ↓</a>
            </div>
          </div>
        </section>

        <WorkLifeShowcase />

        <section className={s.split} id="privacy-moat">
          <div>
            <p className={s.label}>Personal by choice</p>
            <h2>You decide what<br/><em>Dinghy knows.</em></h2>
            <Link href="/privacy" className={s.link}>Read the privacy policy ↗</Link>
          </div>
          <div className={s.questions}>
            <details open>
              <summary>What can Dinghy remember?</summary>
              <p>Tell Dinghy you prefer a window seat or that Fridays are for family. Text <code>/memory</code> to see saved details, or ask Dinghy to forget one.</p>
            </details>
            <details>
              <summary>Do I have to connect my accounts?</summary>
              <p>You can plan a weekend or set a reminder with just a text. Connect Gmail or Calendar when you want help with your inbox or schedule.</p>
            </details>
            <details>
              <summary>Do I need Dock?</summary>
              <p>Dinghy works on its own. If you pair Dock, address work requests to your Chief of Staff by name. Text <code>unlink dock</code> to disconnect your workspace.</p>
            </details>
          </div>
        </section>

        <section className={s.beta} id="waitlist">
          <div className={s.split}>
            <div>
              <p className={s.label}>Private beta</p>
              <h2>Get your<br/><em>Dinghy number.</em></h2>
              <p>We’re sending invitations in waves. Join the list and we’ll email you when your spot opens.</p>
            </div>
            <WaitlistSection />
          </div>
        </section>
      </main>
      <footer className={s.bar}>
        <Brand />
        <nav aria-label="Footer">
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
          <a href="https://openshipyard.xyz/#work">Dock ↗</a>
          <a href="https://openshipyard.xyz/">Open Shipyard ↗</a>
        </nav>
      </footer>
    </div>
  )
}
