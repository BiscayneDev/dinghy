import Link from 'next/link'
import Image from 'next/image'
import { WaitlistSection } from './waitlist-section'

// 24x12 preview of public/hero-coast.jpg, shown while the full image loads.
const HERO_BLUR = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAMABgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwClo0R85YbuGRDJwsoj4Hsa05vD1jE2HuJFJ7Bc1Q0cu10AZHO1gRlqv3aMt2H86UkuDgtx1rNufNo7FR5eXVXMrWbWC12wWbmQsMuSnQdqKt+IXC3ZHlqfqT/Q0U4ttXZM172h/9k='

export default function LandingPage() {
  return (
    <>
      <style>{`
        body {
          --abyss: #060B1A;
          --deep: #0C1530;
          --card-elev: rgba(15, 26, 56, 0.72);
          --line: rgba(200,210,235,0.12);
          --line-strong: rgba(242,163,128,0.28);
          --shell: #F3EDE3;
          --mist: #B7C0D6;
          --fade: #8290AE;
          --ember: #F2A380;
          --serif: var(--font-fraunces), Georgia, serif;
          --sans: var(--font-schibsted), -apple-system, sans-serif;
          --mono: var(--font-dmmono), ui-monospace, monospace;
        }
        * { box-sizing: border-box; margin: 0; }
        body { background: var(--abyss); color: var(--shell); font: 17px/1.6 var(--sans); -webkit-font-smoothing: antialiased; overflow-x: hidden; }
        a { color: inherit; text-decoration: none; }
        .wrap { max-width: 760px; margin: 0 auto; padding: 0 24px; position: relative; z-index: 5; }
        .serif { font-family: var(--serif); font-weight: 520; font-variation-settings: 'SOFT' 100, 'WONK' 0; }
        em { font-family: var(--serif); font-style: italic; font-weight: 400; font-variation-settings: 'SOFT' 100, 'WONK' 1; color: var(--ember); }
        .label { display: flex; align-items: center; gap: 12px; font-family: var(--mono); font-weight: 500; font-size: 11px; line-height: 1; letter-spacing: 0.16em; text-transform: uppercase; color: var(--ember); white-space: nowrap; margin-bottom: 24px; }
        .label::before { content: ""; width: 28px; height: 1px; background: currentColor; opacity: .6; flex: none; }
        nav.top { position: absolute; top: 0; left: 0; right: 0; z-index: 30; max-width: 1120px; margin: 0 auto; display: flex; justify-content: space-between; align-items: center; padding: 24px 32px; }
        .mark { display: flex; align-items: center; gap: 10px; font-family: var(--serif); font-variation-settings: 'SOFT' 100; font-weight: 520; font-size: 22px; letter-spacing: -0.01em; line-height: 1; color: var(--shell); }
        .mark img { border-radius: 8px; }
        .nav-right { display: flex; align-items: center; gap: 22px; }
        .signin { font-family: var(--sans); font-size: 15px; color: var(--mist); transition: color .2s ease; }
        .signin:hover { color: var(--shell); }
        h1 { font-size: clamp(44px, 8vw, 72px); line-height: 1; letter-spacing: -0.025em; max-width: 14ch; }
        .hero-sub { font-size: 18px; color: var(--mist); max-width: 34em; margin-top: 24px; line-height: 1.55; }
        .hero-sub b { color: var(--shell); font-weight: 500; }
        .cta { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 36px; }
        .btn { display: inline-flex; align-items: center; justify-content: center; height: 48px; padding: 0 26px; border-radius: 999px; font-family: var(--sans); font-weight: 500; font-size: 15px; white-space: nowrap; transition: background .2s ease, box-shadow .2s ease, color .2s ease, transform .2s ease; }
        .btn.primary { background: #F6EFE4; color: var(--abyss); }
        .btn.primary:hover { background: #fff; transform: translateY(-1px); }
        .btn.quiet { box-shadow: inset 0 0 0 1px rgba(183,192,214,.35); color: var(--shell); }
        .btn.quiet:hover { box-shadow: inset 0 0 0 1px var(--shell); }
        .hero { position: relative; min-height: min(100svh, 920px); display: flex; flex-direction: column; overflow: hidden; }
        .hero-bg { position: absolute; inset: 0; z-index: 0; }
        .hero-bg img { object-fit: cover; object-position: 50% 58%; }
        .hero::before { content: ""; position: absolute; inset: 0; z-index: 1; pointer-events: none;
          background: linear-gradient(to bottom, rgba(6,11,26,.86) 0%, rgba(6,11,26,.74) 36%, rgba(6,11,26,.52) 52%, rgba(6,11,26,.12) 66%, rgba(6,11,26,0) 74%, rgba(6,11,26,.4) 90%, var(--abyss) 100%); }
        .hero .wrap { padding-bottom: 96px; }
        .hero h1, .hero .hero-sub, .hero .label { text-shadow: 0 1px 24px rgba(6,11,26,.55); }
        .hero .hero-sub { color: #E2E6F0; }
        .hero .btn.quiet { background: rgba(6,11,26,.42); -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px); box-shadow: inset 0 0 0 1px rgba(243,237,227,.38); }
        .hero .btn.quiet:hover { box-shadow: inset 0 0 0 1px var(--shell); }
        .hero-spacer { flex: 1 1 auto; min-height: clamp(140px, 22vw, 280px); }
        h2 { font-size: clamp(25px, 3.6vw, 33px); line-height: 1.14; letter-spacing: -0.018em; }
        h3 { font-family: var(--serif); font-weight: 520; font-size: 20px; line-height: 1.22; letter-spacing: -0.01em; color: var(--shell); }
        .panel { border: 1px solid var(--line); border-radius: 18px; background: var(--deep); padding: 34px 30px; }
        .panel p { color: var(--mist); font-size: 16px; margin-top: 12px; }
        .bento { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; margin-top: 24px; }
        .card { border: 1px solid var(--line); border-radius: 16px; background: var(--deep); padding: 24px 22px; display: flex; flex-direction: column; gap: 10px; }
        .card-tag { font-family: var(--mono); font-size: 10.5px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--ember); }
        .card p { font-size: 15px; line-height: 1.56; color: var(--mist); margin: 0; }
        .thread-demo { margin-top: 16px; border: 1px solid var(--line); border-radius: 16px; background: rgba(6, 11, 26, 0.55); padding: 20px; display: flex; flex-direction: column; gap: 10px; }
        .bubble { max-width: 86%; padding: 10px 14px; border-radius: 16px; font-size: 14.5px; line-height: 1.45; }
        .bubble.you { align-self: flex-end; background: #2463EB; color: #FFFFFF; border-bottom-right-radius: 4px; }
        .bubble.dinghy { align-self: flex-start; background: rgba(243, 237, 227, 0.09); border: 1px solid var(--line); color: var(--shell); border-bottom-left-radius: 4px; }
        .bubble .mono-line { display: block; margin-top: 6px; font-family: var(--mono); font-size: 11.5px; color: var(--ember); }
        .moat-list { list-style: none; padding: 0; margin: 24px 0 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
        .moat-item { border: 1px solid var(--line); border-radius: 14px; background: var(--card-elev); padding: 18px 18px; }
        .moat-item strong { display: block; font-size: 15px; font-weight: 600; color: var(--shell); margin-bottom: 4px; }
        .moat-item span { display: block; font-size: 14px; line-height: 1.52; color: var(--mist); }
        section.block { padding-bottom: 88px; }
        .foot { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 16px; padding: 32px 0 72px; border-top: 1px solid var(--line); color: var(--fade); font-family: var(--mono); font-weight: 500; font-size: 11px; letter-spacing: 0.16em; text-transform: uppercase; }
        .foot a { color: var(--mist); } .foot a:hover { color: var(--shell); }
        @media (max-width: 640px) {
          nav.top { padding: 20px 24px; }
          .cta .btn { flex: 1 1 100%; }
          .hero { min-height: 100svh; }
          .hero-bg { top: auto; height: min(78vw, 46svh); }
          .hero-bg img { object-position: 50% 62%; }
          .hero::before { background: linear-gradient(to bottom, var(--abyss) 0%, var(--abyss) 62%, rgba(6,11,26,0) 78%, rgba(6,11,26,0) 86%, var(--abyss) 100%); }
          .hero-spacer { min-height: 110px; }
          .bento, .moat-list { grid-template-columns: 1fr; }
          section.block { padding-bottom: 64px; }
          .panel { padding: 26px 22px; }
          .wl-btn { flex: 1 1 100% !important; }
        }
      `}</style>

      <div style={{ position: 'relative', minHeight: '100vh' }}>
        <header className="hero">
          <div className="hero-bg" aria-hidden="true">
            <Image
              src="/hero-coast.jpg"
              alt=""
              fill
              priority
              sizes="100vw"
              quality={80}
              placeholder="blur"
              blurDataURL={HERO_BLUR}
            />
          </div>
          <nav className="top">
            <Link href="/" className="mark"><Image src="/icon-192.png" alt="" width={30} height={30} />Dinghy</Link>
            <div className="nav-right">
              <Link href="/privacy" className="signin">Privacy</Link>
              <Link href="/login" className="signin">Sign in</Link>
            </div>
          </nav>

          <section className="wrap" style={{ paddingTop: '148px', paddingBottom: 0 }}>
            <div className="label">Founder beta · iMessage</div>
            <h1 className="serif">Your first mate, <em>one text away</em></h1>
            <p className="hero-sub">
              The executive AI agent for solo founders, built natively into iMessage. Triage inbox and calendar, ship GitHub PRs, and command agent swarms — <b>without handing over your data.</b>
            </p>
            <div className="cta">
              <a href="#waitlist" className="btn primary">Join the beta</a>
              <a href="#privacy-moat" className="btn quiet">How we protect your data</a>
            </div>
          </section>
          <div className="hero-spacer" />
        </header>

        <section className="wrap block">
          <div className="label">Zero UI · Real Execution</div>
          <h2 className="serif">Built for founders running a company <em>between meetings</em></h2>
          <div className="bento">
            <div className="card">
              <span className="card-tag">08:00 AM · Founder Brief</span>
              <h3>One card before your day starts</h3>
              <p>Synthesizes your calendar, VIP Gmail threads, open GitHub PRs and CI status, pending Dock swarm approvals, and Oura/WHOOP readiness.</p>
            </div>
            <div className="card">
              <span className="card-tag">Confirm with Y</span>
              <h3>Inbox, Calendar &amp; GitHub</h3>
              <p>Draft investor replies, reschedule calls, open issues, or squash-merge green PRs. The server renders the exact diff; nothing fires without your Y.</p>
            </div>
            <div className="card">
              <span className="card-tag">Source-Bound Pages</span>
              <h3>Decision memos in seconds</h3>
              <p>Research briefs, vendor comparisons, and PDFs grounded in dated citations and delivered as expiring 7-day private links you can revoke anytime.</p>
            </div>
            <div className="card">
              <span className="card-tag">Optional Dock Bridge</span>
              <h3>Command your agent crew</h3>
              <p>Pair with Dock to dispatch your Chief of Staff, stage 4-agent swarms at $0.00 until approved, and answer yes/no run gates from iMessage.</p>
            </div>
          </div>

          <div className="thread-demo" aria-label="Example iMessage workflow">
            <div className="bubble you">Is PR #350 green on dinghy? If checks passed, squash merge it and move my 3pm sync back 30m.</div>
            <div className="bubble dinghy">
              PR #350 (feat: founder brief) is passing all checks on 9876543. Staged the squash merge first — reply Y to run it:
              <span className="mono-line">Merge pull request BiscayneDev/dinghy#350 (squash)? Reply Y to merge, N to cancel.</span>
            </div>
          </div>
        </section>

        <section className="wrap block" id="privacy-moat" style={{ scrollMarginTop: '96px' }}>
          <div className="label">The Privacy Moat</div>
          <div className="panel">
            <h2 className="serif">Shipyard picks the model, <em>Dinghy</em> runs the agent, <em>PayBox</em> holds the keys.</h2>
            <p>Other personal assistants hoard your mailbox and ask for raw credentials. Dinghy is engineered so you stay in custody.</p>
            <ul className="moat-list">
              <li className="moat-item">
                <strong>Google-Derived Leak Guard</strong>
                <span>Turns that touch Gmail or Calendar are taint-tracked: verbatim passages, emails, and confirmation codes are blocked from leaking to web tools.</span>
              </li>
              <li className="moat-item">
                <strong>Passkey Custody via PayBox</strong>
                <span>Wallet balances, USDC on-ramps, and origin-bound virtual cards stay behind your PayBox passkey. Keys and card numbers never touch chat.</span>
              </li>
              <li className="moat-item">
                <strong>No Mailbox Mirror · Zero Training</strong>
                <span>OAuth tokens are AES-256-GCM encrypted at rest, connect links are single-use HMACs, and providers run under contractual no-train terms.</span>
              </li>
              <li className="moat-item">
                <strong>Inspectable Memory &amp; Instant Wipe</strong>
                <span>Text /memory to audit every saved fact, forget to drop one, export my data for a full archive, or erase my account to purge everything.</span>
              </li>
            </ul>
          </div>
        </section>

        <section className="wrap block" id="waitlist" style={{ scrollMarginTop: '96px' }}>
          <div className="label">Private beta</div>
          <div className="panel">
            <h2 className="serif">Get a seat on the <em>boat</em></h2>
            <p style={{ marginBottom: '24px' }}>
              Dinghy is onboarding solo founders and builders in waves. Leave your email and we&apos;ll text your invite as soon as a spot opens.
            </p>
            <WaitlistSection />
          </div>
        </section>

        <footer className="wrap">
          <div className="foot">
            <span>Dinghy · a Shipyard product</span>
            <div style={{ display: 'flex', gap: '20px', flexWrap: 'wrap' }}>
              <Link href="/privacy">Privacy</Link>
              <Link href="/terms">Terms</Link>
              <a href="https://dock-harness.vercel.app">Dock</a>
              <a href="https://openshipyard.xyz">Shipyard</a>
            </div>
          </div>
        </footer>
      </div>
    </>
  )
}
