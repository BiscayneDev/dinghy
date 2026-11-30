import Link from 'next/link'
import Image from 'next/image'
import { WaitlistSection } from './waitlist-section'
import { WorkLifeShowcase } from '@/components/landing/WorkLifeShowcase'

// 24x12 preview of public/hero-coast.jpg, shown while the full image loads.
const HERO_BLUR = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAMABgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwClo0R85YbuGRDJwsoj4Hsa05vD1jE2HuJFJ7Bc1Q0cu10AZHO1gRlqv3aMt2H86UkuDgtx1rNufNo7FR5eXVXMrWbWC12wWbmQsMuSnQdqKt+IXC3ZHlqfqT/Q0U4ttXZM172h/9k='

export default function LandingPage() {
  return (
    <>
      <style>{`
        body {
          --abyss: #060B1A;
          --deep: #0C1530;
          --line: rgba(200,210,235,0.13);
          --shell: #F3EDE3;
          --mist: #B7C0D6;
          --fade: #8E9CB8;
          --ember: #F2A380;
          --paper: #FBF6EE;
          --paper-ink: #0E1A33;
          --paper-accent: #B3472B;
          --serif: var(--font-fraunces), Georgia, serif;
          --sans: var(--font-schibsted), -apple-system, sans-serif;
          --mono: var(--font-dmmono), ui-monospace, monospace;
        }
        * { box-sizing: border-box; margin: 0; }
        body { background: var(--abyss); color: var(--shell); font: 17px/1.6 var(--sans); -webkit-font-smoothing: antialiased; overflow-x: hidden; }
        a { color: inherit; text-decoration: none; }
        .wrap { max-width: 760px; margin: 0 auto; padding: 0 24px; position: relative; z-index: 5; }
        .showcase-wrap { max-width: 1040px; margin: 0 auto; padding: 0 24px 88px; position: relative; z-index: 5; }
        .showcase-head { max-width: 680px; }
        .serif { font-family: var(--serif); font-weight: 520; font-variation-settings: 'SOFT' 100, 'WONK' 0; }
        em { font-family: var(--serif); font-style: italic; font-weight: 400; font-variation-settings: 'SOFT' 100, 'WONK' 1; color: var(--ember); }
        .label { display: flex; align-items: center; gap: 12px; font-family: var(--mono); font-weight: 500; font-size: 11px; line-height: 1; letter-spacing: 0.16em; text-transform: uppercase; color: var(--ember); white-space: nowrap; margin-bottom: 22px; }
        .label::before { content: ""; width: 28px; height: 1px; background: currentColor; opacity: .6; flex: none; }
        nav.top { position: absolute; top: 0; left: 0; right: 0; z-index: 30; max-width: 1120px; margin: 0 auto; display: flex; justify-content: space-between; align-items: center; padding: 24px 32px; }
        .mark { display: flex; align-items: center; gap: 10px; font-family: var(--serif); font-variation-settings: 'SOFT' 100; font-weight: 520; font-size: 22px; letter-spacing: -0.01em; line-height: 1; color: var(--shell); }
        .mark img { border-radius: 8px; }
        .nav-right { display: flex; align-items: center; gap: 22px; }
        .signin { display: inline-flex; align-items: center; min-height: 44px; font-family: var(--sans); font-size: 15px; color: var(--mist); transition: color .2s ease; }
        .signin:hover { color: var(--shell); }
        h1 { font-size: clamp(44px, 8vw, 72px); line-height: 1; letter-spacing: -0.025em; max-width: 14ch; }
        .hero-sub { font-size: 18px; color: var(--mist); max-width: 36em; margin-top: 24px; line-height: 1.56; }
        .hero-sub b { color: var(--shell); font-weight: 500; }
        .cta { display: flex; gap: 14px; align-items: center; flex-wrap: wrap; margin-top: 34px; }
        .btn { display: inline-flex; align-items: center; justify-content: center; height: 48px; padding: 0 26px; border-radius: 999px; font-family: var(--sans); font-weight: 500; font-size: 15px; white-space: nowrap; transition: background .2s ease, box-shadow .2s ease, color .2s ease, transform .2s ease; }
        .btn.primary { background: #F6EFE4; color: var(--abyss); }
        .btn.primary:hover { background: #fff; transform: translateY(-1px); }
        .btn.quiet { background: rgba(6,11,26,.42); -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px); box-shadow: inset 0 0 0 1px rgba(243,237,227,.38); color: var(--shell); }
        .btn.quiet:hover { box-shadow: inset 0 0 0 1px var(--shell); }
        .hero { position: relative; min-height: min(100svh, 920px); display: flex; flex-direction: column; overflow: hidden; }
        .hero-bg { position: absolute; inset: 0; z-index: 0; }
        .hero-bg img { object-fit: cover; object-position: 50% 58%; }
        .hero::before { content: ""; position: absolute; inset: 0; z-index: 1; pointer-events: none;
          background: linear-gradient(to bottom, rgba(6,11,26,.88) 0%, rgba(6,11,26,.76) 36%, rgba(6,11,26,.52) 52%, rgba(6,11,26,.12) 66%, rgba(6,11,26,0) 74%, rgba(6,11,26,.42) 90%, var(--abyss) 100%); }
        .hero .wrap { padding-bottom: 84px; }
        .hero h1, .hero .hero-sub, .hero .label { text-shadow: 0 1px 24px rgba(6,11,26,.65); }
        .hero .hero-sub { color: #E5E9F2; }
        .hero-spacer { flex: 1 1 auto; min-height: clamp(130px, 20vw, 250px); }
        h2 { font-size: clamp(26px, 3.6vw, 34px); line-height: 1.14; letter-spacing: -0.018em; }
        .panel { border: 1px solid var(--line); border-radius: 18px; background: var(--deep); padding: 34px 30px; }
        .panel > p { color: var(--mist); font-size: 16px; margin-top: 12px; }
        section.block { padding-bottom: 88px; }

        /* Work + Life Chiaroscuro Showcase */
        .mode-tabs { display: inline-flex; flex-wrap: wrap; gap: 6px; padding: 5px; border-radius: 12px; background: var(--deep); border: 1px solid var(--line); margin: 24px 0 18px; }
        .mode-tab { min-height: 40px; padding: 0 16px; border-radius: 8px; border: 0; cursor: pointer; font: 500 11.5px var(--mono); letter-spacing: 0.08em; text-transform: uppercase; background: transparent; color: var(--mist); transition: background .16s ease, color .16s ease; }
        .mode-tab:hover { color: var(--shell); }
        .mode-tab.active { background: var(--shell); color: var(--abyss); }
        .split-stage { display: grid; grid-template-columns: 360px minmax(0, 1fr); gap: 18px; align-items: stretch; }
        .night-pane { background: #091024; border: 1px solid var(--line); border-radius: 20px; padding: 20px; display: flex; flex-direction: column; gap: 16px; }
        .pane-kicker { font: 500 10.5px var(--mono); letter-spacing: 0.14em; text-transform: uppercase; color: var(--fade); }
        .thread-stack { display: flex; flex-direction: column; gap: 10px; flex: 1; justify-content: center; }
        .msg { max-width: 90%; padding: 11px 14px; border-radius: 16px; font-size: 14px; line-height: 1.46; }
        .msg-you { align-self: flex-end; background: #2463EB; color: #FFFFFF; border-bottom-right-radius: 4px; }
        .msg-short { max-width: fit-content; padding: 8px 16px; font-weight: 600; }
        .msg-bot { align-self: flex-start; background: rgba(243,237,227,0.08); border: 1px solid var(--line); color: var(--shell); border-bottom-left-radius: 4px; }
        .gate-line { display: block; margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--line); font: 500 11.5px/1.45 var(--mono); color: var(--ember); }
        .link-unfurl { margin-top: 4px; background: var(--paper); color: var(--paper-ink); border-radius: 14px; padding: 12px 14px; }
        .unfurl-tag { font: 500 10px var(--mono); letter-spacing: 0.12em; text-transform: uppercase; color: var(--paper-accent); }
        .unfurl-title { font: 520 17px/1.2 var(--serif); margin-top: 4px; color: var(--paper-ink); }
        .unfurl-sub { font-size: 12.5px; color: rgba(14,26,51,0.68); margin-top: 2px; }
        .pane-foot { font: 500 11px var(--mono); color: var(--fade); }

        .paper-pane { background: var(--paper); color: var(--paper-ink); border-radius: 20px; padding: 26px 28px; box-shadow: 0 24px 64px rgba(0,0,0,0.45); display: flex; flex-direction: column; justify-content: center; }
        .paper-eyebrow { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; font: 500 10.5px var(--mono); letter-spacing: 0.14em; text-transform: uppercase; color: var(--paper-accent); }
        .paper-title { font: 520 27px/1.12 var(--serif); letter-spacing: -0.015em; color: var(--paper-ink); margin-top: 8px; }
        .paper-sub { font-size: 14px; color: rgba(14,26,51,0.68); margin-top: 4px; }
        .stay-route-strip { background: #F1E8DA; border-radius: 12px; padding: 11px 14px; margin-top: 14px; display: flex; flex-direction: column; gap: 8px; }
        .sr-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 13.5px; color: var(--paper-ink); }
        .sr-divider { padding-top: 8px; border-top: 1px solid rgba(14,26,51,0.1); }
        .sr-tag { font: 500 10px var(--mono); letter-spacing: 0.12em; text-transform: uppercase; color: var(--paper-accent); min-width: 48px; }
        .sr-main { font-weight: 600; flex: 1; min-width: 160px; }
        .sr-meta { font: 500 12px var(--mono); color: rgba(14,26,51,0.68); }
        .sr-pill { padding: 2px 9px; border-radius: 999px; background: #fff; font: 500 11px var(--mono); color: var(--paper-ink); }

        .calc-card { background: #FFFFFF; border: 1px solid rgba(14,26,51,0.12); border-radius: 14px; padding: 16px; margin-top: 14px; }
        .calc-header { display: flex; justify-content: space-between; align-items: baseline; font-weight: 600; font-size: 14.5px; padding-bottom: 10px; border-bottom: 1px solid rgba(14,26,51,0.09); }
        .calc-total { font: 500 13px var(--mono); color: var(--paper-accent); font-variant-numeric: tabular-nums; }
        .calc-controls { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; }
        .ctrl-row { display: flex; justify-content: space-between; align-items: center; gap: 12px; font-size: 13.5px; color: rgba(14,26,51,0.86); }
        .stepper { display: inline-flex; align-items: center; gap: 6px; }
        .stepper button { width: 36px; height: 36px; border-radius: 8px; border: 1px solid rgba(14,26,51,0.18); background: var(--paper); color: var(--paper-ink); font-size: 16px; font-weight: 600; cursor: pointer; }
        .stepper button:hover { background: #EFE6D5; }
        .stepper-val { min-width: 24px; text-align: center; font: 500 13.5px var(--mono); font-variant-numeric: tabular-nums; }
        .toggle-pill { min-height: 36px; padding: 0 14px; border-radius: 999px; border: 1px solid rgba(14,26,51,0.2); background: transparent; color: rgba(14,26,51,0.72); font: 500 12px var(--mono); cursor: pointer; }
        .toggle-pill.on { background: var(--paper-ink); color: var(--paper); border-color: var(--paper-ink); }
        .calc-results { display: flex; justify-content: space-between; gap: 14px; flex-wrap: wrap; margin-top: 12px; padding-top: 12px; border-top: 1px solid rgba(14,26,51,0.1); }
        .res-label { display: block; font: 500 10.5px var(--mono); letter-spacing: 0.08em; text-transform: uppercase; color: rgba(14,26,51,0.66); }
        .res-amount { font: 520 21px/1.2 var(--serif); color: var(--paper-ink); font-variant-numeric: tabular-nums; }

        .paper-checklist { margin-top: 12px; display: flex; flex-direction: column; gap: 4px; }
        .check-row { display: flex; align-items: center; gap: 10px; min-height: 38px; font-size: 14px; color: var(--paper-ink); cursor: pointer; }
        .check-row input { width: 18px; height: 18px; accent-color: var(--paper-accent); flex: none; }
        .check-row span.done { text-decoration: line-through; color: rgba(14,26,51,0.55); }

        .receipt-list { margin-top: 14px; display: flex; flex-direction: column; border: 1px solid rgba(14,26,51,0.12); border-radius: 14px; background: #fff; overflow: hidden; }
        .receipt-row { padding: 13px 16px; border-bottom: 1px solid rgba(14,26,51,0.09); }
        .receipt-row:last-child { border-bottom: 0; }
        .receipt-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
        .receipt-badge { font: 500 10.5px var(--mono); letter-spacing: 0.08em; color: #1F5A2E; background: #E3F1E6; padding: 3px 8px; border-radius: 999px; }
        .receipt-main { font-weight: 600; font-size: 14.5px; color: var(--paper-ink); margin-top: 4px; }
        .receipt-meta { font-size: 13px; color: rgba(14,26,51,0.66); margin-top: 2px; }

        .brief-group { margin-top: 16px; padding-top: 12px; border-top: 1px solid rgba(14,26,51,0.12); display: flex; flex-direction: column; gap: 8px; }
        .brief-label { font: 500 10px var(--mono); letter-spacing: 0.14em; text-transform: uppercase; color: rgba(14,26,51,0.66); }
        .brief-row { display: flex; align-items: baseline; gap: 12px; font-size: 14px; color: var(--paper-ink); }
        .brief-time { font: 500 12px var(--mono); color: var(--paper-accent); min-width: 68px; }
        .brief-quiet { margin-top: 16px; padding-top: 12px; border-top: 1px solid rgba(14,26,51,0.1); font-size: 13px; color: rgba(14,26,51,0.66); }

        .cap-strip { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 20px; padding-top: 24px; margin-top: 24px; border-top: 1px solid var(--line); }
        .cap-tag { display: block; font: 500 10.5px var(--mono); letter-spacing: 0.14em; text-transform: uppercase; color: var(--ember); margin-bottom: 6px; }
        .cap-strip p { font-size: 14px; line-height: 1.5; color: var(--mist); }

        /* Privacy Ledger (No 2x2 Box Grid) */
        .ledger { margin-top: 22px; display: flex; flex-direction: column; }
        .ledger-row { padding: 18px 0; border-top: 1px solid var(--line); display: grid; grid-template-columns: 200px minmax(0, 1fr); gap: 20px; align-items: baseline; }
        .ledger-row:last-child { padding-bottom: 2px; }
        .ledger-kicker { font: 500 10.5px var(--mono); letter-spacing: 0.14em; text-transform: uppercase; color: var(--ember); }
        .ledger-body strong { display: block; font-size: 15.5px; font-weight: 600; color: var(--shell); margin-bottom: 3px; }
        .ledger-body span { display: block; font-size: 14.5px; line-height: 1.54; color: var(--mist); }

        .wl-input:focus-visible { box-shadow: inset 0 0 0 2px var(--ember) !important; }
        .foot { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 16px; padding: 32px 0 72px; border-top: 1px solid var(--line); color: var(--fade); font-family: var(--mono); font-weight: 500; font-size: 11px; letter-spacing: 0.16em; text-transform: uppercase; }
        .foot a { color: var(--mist); } .foot a:hover { color: var(--shell); }

        @media (max-width: 860px) {
          .split-stage { grid-template-columns: 1fr; }
          .cap-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        }
        @media (max-width: 640px) {
          nav.top { padding: 18px 24px; }
          .cta { flex-direction: column; align-items: stretch; gap: 8px; }
          .cta .btn.primary { width: 100%; }
          .cta .btn.quiet { background: transparent; box-shadow: none; -webkit-backdrop-filter: none; backdrop-filter: none; height: 44px; padding: 0 4px; justify-content: center; color: var(--mist); text-decoration: underline; text-underline-offset: 4px; }
          .hero { min-height: 100svh; }
          .hero-bg { top: auto; height: min(76vw, 44svh); }
          .hero-bg img { object-position: 50% 62%; }
          .hero::before { background: linear-gradient(to bottom, var(--abyss) 0%, var(--abyss) 60%, rgba(6,11,26,0) 76%, rgba(6,11,26,0) 86%, var(--abyss) 100%); }
          .hero-spacer { min-height: 96px; }
          .mode-tab { min-height: 44px; flex: 1 1 auto; text-align: center; }
          .paper-pane { padding: 22px 20px; }
          .stepper button { width: 44px; height: 44px; }
          .toggle-pill { min-height: 44px; }
          .cap-strip { grid-template-columns: 1fr; gap: 16px; }
          .ledger-row { grid-template-columns: 1fr; gap: 6px; }
          section.block, .showcase-wrap { padding-bottom: 64px; }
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

          <section className="wrap" style={{ paddingTop: '144px', paddingBottom: 0 }}>
            <div className="label">Founder beta · iMessage</div>
            <h1 className="serif">Your first mate, <em>one text away</em></h1>
            <p className="hero-sub">
              The personal AI agent for founders, built natively into iMessage. Ship GitHub PRs, triage investor mail, and direct agent swarms by day — <b>plan the bachelor party, split the villa, and spin up live interactive pages by night.</b>
            </p>
            <div className="cta">
              <a href="#waitlist" className="btn primary">Join the beta</a>
              <a href="#showcase" className="btn quiet">See it work &darr;</a>
            </div>
          </section>
          <div className="hero-spacer" />
        </header>

        <WorkLifeShowcase />

        <section className="wrap block" id="privacy-moat" style={{ scrollMarginTop: '96px' }}>
          <div className="label">The Privacy Moat</div>
          <div className="panel">
            <h2 className="serif">Shipyard picks the model, <em>Dinghy</em> runs the agent, <em>PayBox</em> holds the keys.</h2>
            <p>Other personal assistants mirror your mailbox and ask for raw credentials. Dinghy is engineered so you stay in custody.</p>
            <div className="ledger">
              <div className="ledger-row">
                <span className="ledger-kicker">01 · Taint Tracking</span>
                <div className="ledger-body">
                  <strong>Google-Derived Leak Guard</strong>
                  <span>Turns touching Gmail or Calendar are taint-tracked so verbatim passages, addresses, and codes cannot egress to web tools.</span>
                </div>
              </div>
              <div className="ledger-row">
                <span className="ledger-kicker">02 · Passkey Custody</span>
                <div className="ledger-body">
                  <strong>Keys Stay in PayBox</strong>
                  <span>Wallet balances, USDC top-ups, and origin-bound virtual cards require your PayBox passkey; keys never enter chat.</span>
                </div>
              </div>
              <div className="ledger-row">
                <span className="ledger-kicker">03 · Zero Mirror</span>
                <div className="ledger-body">
                  <strong>No Mailbox Hoarding</strong>
                  <span>OAuth tokens are AES-256-GCM encrypted at rest, connect links are single-use HMACs, and providers run under contractual zero-training terms.</span>
                </div>
              </div>
              <div className="ledger-row">
                <span className="ledger-kicker">04 · User Sovereignty</span>
                <div className="ledger-body">
                  <strong>Audit or Wipe in One Text</strong>
                  <span>Text /memory to inspect every saved fact, forget to drop one, export my data for a full archive, or erase my account to purge everything.</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="wrap block" id="waitlist" style={{ scrollMarginTop: '96px' }}>
          <div className="label">Private beta</div>
          <div className="panel">
            <h2 className="serif">Get your <em>Dinghy line</em></h2>
            <p style={{ marginBottom: '24px' }}>
              Dinghy is onboarding founders and builders in waves. Leave your details and we&apos;ll send your personal number as soon as a spot opens.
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
