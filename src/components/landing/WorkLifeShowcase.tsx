'use client'

import { useState } from 'react'

type TabId = 'bachelor' | 'work' | 'brief'

export function WorkLifeShowcase() {
  const [tab, setTab] = useState<TabId>('bachelor')
  const [fullGuests, setFullGuests] = useState(6)
  const [shortGuests, setShortGuests] = useState(2)
  const [includeBoat, setIncludeBoat] = useState(true)
  const [checks, setChecks] = useState<Record<string, boolean>>({
    captain: true,
    brisket: false,
  })

  const villaTotal = 1450 * 3 // $4,350 across 3 nights
  const boatTotal = includeBoat ? 1200 : 0
  const totalHeadcount = Math.max(1, fullGuests + shortGuests)
  const totalGuestNights = Math.max(1, fullGuests * 3 + shortGuests * 2)
  const perNightShare = villaTotal / totalGuestNights
  const boatPerPerson = boatTotal / totalHeadcount
  const fullShare = Math.round(perNightShare * 3 + boatPerPerson)
  const shortShare = Math.round(perNightShare * 2 + boatPerPerson)

  return (
    <section className="showcase-wrap block" id="showcase" style={{ scrollMarginTop: '72px' }}>
      <div className="showcase-head">
        <div className="label">Work by day · Life by night</div>
        <h2 className="serif">
          Text in plain English. Get <em>real execution and live UI.</em>
        </h2>
      </div>

      <div className="mode-tabs" role="tablist" aria-label="Dinghy capabilities">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'bachelor'}
          className={`mode-tab ${tab === 'bachelor' ? 'active' : ''}`}
          onClick={() => setTab('bachelor')}
        >
          01 · Bachelor party UI
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'work'}
          className={`mode-tab ${tab === 'work' ? 'active' : ''}`}
          onClick={() => setTab('work')}
        >
          02 · PR #350 &amp; calendar
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'brief'}
          className={`mode-tab ${tab === 'brief' ? 'active' : ''}`}
          onClick={() => setTab('brief')}
        >
          03 · 08:00 AM founder log
        </button>
      </div>

      <div className="split-stage">
        <div className="night-pane" aria-label="iMessage thread">
          <div className="pane-kicker">IMESSAGE · PERSONAL DINGHY LINE</div>

          {tab === 'bachelor' && (
            <div className="thread-stack">
              <div className="msg msg-you">
                Plan 3 nights in Austin for 8 guys — Lake Travis villa, Friday boat charter, BBQ spots, and a split calculator since 2 guys fly out Sunday morning.
              </div>
              <div className="msg msg-bot">
                Built an interactive Austin page with verified stays, Friday charter route, and a live 6-vs-2 night split calculator.
              </div>
              <div className="link-unfurl">
                <div className="unfurl-tag">DINGHY PAGE · REVOCABLE 7D LINK</div>
                <div className="unfurl-title">Lake Travis Weekend · 8 Guests</div>
                <div className="unfurl-sub">Interactive split calculator, charter route &amp; checklist &rarr;</div>
              </div>
            </div>
          )}

          {tab === 'work' && (
            <div className="thread-stack">
              <div className="msg msg-you">
                Is PR #350 green on dinghy? If checks passed, squash merge it, move my 3pm sync back 30m, and have @Chief stage the pricing swarm.
              </div>
              <div className="msg msg-bot">
                PR #350 passed all 6 checks. Staged the merge and reschedule, and @Chief staged the pricing brief ($0.00 until approved):
                <span className="gate-line">Merge BiscayneDev/dinghy#350 (squash) + move 3:00 PM sync to 3:30 PM? Reply Y to execute, N to cancel.</span>
              </div>
              <div className="msg msg-you msg-short">Y</div>
              <div className="msg msg-bot">
                Merged #350 (9876543), updated 3:30 PM calendar invite, and @Chief queued 4 specialists.
              </div>
            </div>
          )}

          {tab === 'brief' && (
            <div className="thread-stack">
              <div className="msg msg-bot">
                Readiness is 89 after 7h40m sleep — clear runway before 10:30. One green PR, one Dock gate from Chief, and two investor threads worth your eye.
              </div>
              <div className="link-unfurl">
                <div className="unfurl-tag">MORNING CARD · 08:00 LOCAL</div>
                <div className="unfurl-title">Monday · Miami 76° Clear</div>
                <div className="unfurl-sub">Calendar, VIP Gmail, GitHub CI &amp; Dock gates</div>
              </div>
              <div className="pane-foot">Sent automatically at 08:00 · Reply &ldquo;mute mornings&rdquo; anytime</div>
            </div>
          )}
        </div>

        <div className="paper-pane" aria-live="polite">
          {tab === 'bachelor' && (
            <div className="paper-inner">
              <div className="paper-eyebrow">
                <span>GENERATED UI · SANDBOXED WORKER</span>
                <span>EXPIRES IN 7 DAYS</span>
              </div>
              <h3 className="paper-title">Lake Travis Weekend</h3>
              <p className="paper-sub">Austin, TX · 3 nights · Source-bound stays, route &amp; live cost math</p>

              <div className="stay-route-strip">
                <div className="sr-row">
                  <span className="sr-tag">STAY</span>
                  <span className="sr-main">The Cliffhouse on Lake Travis</span>
                  <span className="sr-meta">$1,450/nt · 3 nights</span>
                </div>
                <div className="sr-row sr-divider">
                  <span className="sr-tag">ROUTE</span>
                  <span className="sr-main">Hurst Harbor Charter &rarr; Terry Black&rsquo;s BBQ</span>
                  <span className="sr-pill">22 min</span>
                </div>
              </div>

              <div className="calc-card">
                <div className="calc-header">
                  <span>Villa &amp; charter split</span>
                  <span className="calc-total">${(villaTotal + boatTotal).toLocaleString()} total</span>
                </div>

                <div className="calc-controls">
                  <div className="ctrl-row">
                    <span>Full-stay guests (3 nights)</span>
                    <div className="stepper">
                      <button
                        type="button"
                        aria-label="Decrease full-stay guests"
                        onClick={() => setFullGuests((n) => Math.max(1, n - 1))}
                      >
                        &minus;
                      </button>
                      <span className="stepper-val">{fullGuests}</span>
                      <button
                        type="button"
                        aria-label="Increase full-stay guests"
                        onClick={() => setFullGuests((n) => Math.min(12, n + 1))}
                      >
                        +
                      </button>
                    </div>
                  </div>

                  <div className="ctrl-row">
                    <span>Early Sunday departures (2 nights)</span>
                    <div className="stepper">
                      <button
                        type="button"
                        aria-label="Decrease early-departure guests"
                        onClick={() => setShortGuests((n) => Math.max(0, n - 1))}
                      >
                        &minus;
                      </button>
                      <span className="stepper-val">{shortGuests}</span>
                      <button
                        type="button"
                        aria-label="Increase early-departure guests"
                        onClick={() => setShortGuests((n) => Math.min(6, n + 1))}
                      >
                        +
                      </button>
                    </div>
                  </div>

                  <div className="ctrl-row">
                    <span>Friday pontoon charter ($1,200)</span>
                    <button
                      type="button"
                      className={`toggle-pill ${includeBoat ? 'on' : ''}`}
                      onClick={() => setIncludeBoat((v) => !v)}
                    >
                      {includeBoat ? 'Included' : 'Skipped'}
                    </button>
                  </div>
                </div>

                <div className="calc-results">
                  <div>
                    <span className="res-label">Full weekend (3 nt)</span>
                    <strong className="res-amount">${fullShare.toLocaleString()} / person</strong>
                  </div>
                  {shortGuests > 0 && (
                    <div style={{ textAlign: 'right' }}>
                      <span className="res-label">Fri–Sun morning (2 nt)</span>
                      <strong className="res-amount">${shortShare.toLocaleString()} / person</strong>
                    </div>
                  )}
                </div>
              </div>

              <div className="paper-checklist">
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={checks.captain}
                    onChange={(e) => setChecks((c) => ({ ...c, captain: e.target.checked }))}
                  />
                  <span className={checks.captain ? 'done' : ''}>Confirm Friday 2:00 PM Hurst Harbor captain</span>
                </label>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={checks.brisket}
                    onChange={(e) => setChecks((c) => ({ ...c, brisket: e.target.checked }))}
                  />
                  <span className={checks.brisket ? 'done' : ''}>Pre-order 6 lbs brisket at Terry Black&rsquo;s</span>
                </label>
              </div>
            </div>
          )}

          {tab === 'work' && (
            <div className="paper-inner">
              <div className="paper-eyebrow">
                <span>SERVER-RENDERED DIFF · HUMAN GATE</span>
                <span>CONFIRMED WITH Y</span>
              </div>
              <h3 className="paper-title">Execution Receipt</h3>
              <p className="paper-sub">Nothing mutates external state until you confirm the exact server-rendered draft.</p>

              <div className="receipt-list">
                <div className="receipt-row">
                  <div className="receipt-top">
                    <span className="sr-tag">GITHUB</span>
                    <span className="receipt-badge">MERGED · 9876543</span>
                  </div>
                  <div className="receipt-main">BiscayneDev/dinghy #350 — feat: founder morning brief</div>
                  <div className="receipt-meta">6/6 checks green · Squash-merged into main after Y confirmation</div>
                </div>

                <div className="receipt-row">
                  <div className="receipt-top">
                    <span className="sr-tag">CALENDAR</span>
                    <span className="receipt-badge">UPDATED · INVITES SENT</span>
                  </div>
                  <div className="receipt-main">Partner Sync moved 3:00 PM &rarr; 3:30 PM EDT</div>
                  <div className="receipt-meta">Google Calendar · Attendees notified automatically</div>
                </div>

                <div className="receipt-row">
                  <div className="receipt-top">
                    <span className="sr-tag">DOCK BRIDGE</span>
                    <span className="receipt-badge">STAGED · $0.00 SPENT</span>
                  </div>
                  <div className="receipt-main">@Chief staged 4-specialist Usage Pricing Swarm</div>
                  <div className="receipt-meta">Market, Technical, Ops &amp; Finance · Awaiting run approval</div>
                </div>
              </div>
            </div>
          )}

          {tab === 'brief' && (
            <div className="paper-inner">
              <div className="paper-eyebrow">
                <span>MONDAY, NOV 30 · 8:00 AM</span>
                <span>MIAMI · 76° CLEAR</span>
              </div>
              <h3 className="paper-title">
                Readiness is 89 — <em style={{ color: '#B3472B' }}>clear runway this morning.</em>
              </h3>

              <div className="brief-group">
                <div className="brief-label">ON DECK</div>
                <div className="brief-row">
                  <span className="brief-time">10:30 am</span>
                  <span>Partner Sync · Deck v3 linked</span>
                </div>
                <div className="brief-row">
                  <span className="brief-time">2:00 pm</span>
                  <span>Design review with Remmy</span>
                </div>
              </div>

              <div className="brief-group">
                <div className="brief-label">WORTH A LOOK</div>
                <div className="brief-row">
                  <span className="sr-tag">PR</span>
                  <span><strong>BiscayneDev/dinghy</strong> — #350 green and ready to squash</span>
                </div>
                <div className="brief-row">
                  <span className="sr-tag">DOCK</span>
                  <span><strong>Chief</strong> — q4-pricing-swarm waiting on yes or no</span>
                </div>
                <div className="brief-row">
                  <span className="sr-tag">REPLY</span>
                  <span><strong>Marc</strong> — follow-up on ZDR inference routing</span>
                </div>
              </div>

              <div className="brief-quiet">14 other unread from github, linear, vercel — nothing urgent.</div>
            </div>
          )}
        </div>
      </div>

      <div className="cap-strip">
        <div>
          <span className="cap-tag">GENERATIVE PAGES</span>
          <p>Live calculators, stays, routes, checklists, and revocable 7-day links.</p>
        </div>
        <div>
          <span className="cap-tag">CONFIRM WITH Y</span>
          <p>Server-rendered previews before any email, invite, or PR merge runs.</p>
        </div>
        <div>
          <span className="cap-tag">08:00 AM BRIEF</span>
          <p>Calendar, VIP mail, GitHub CI, Dock gates, and Oura/WHOOP recovery.</p>
        </div>
        <div>
          <span className="cap-tag">DOCK BRIDGE</span>
          <p>Pair your Chief of Staff to stage 4-agent swarms straight from text.</p>
        </div>
      </div>
    </section>
  )
}
