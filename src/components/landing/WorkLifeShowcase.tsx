'use client'

import Image from 'next/image'
import { useState } from 'react'
import s from '@/app/landing.module.css'

const examples = [
  {
    label: 'My morning',
    ask: 'What still needs work on the pitch?',
    reply: 'Maya asked for the new pricing slide. Her email has the numbers.',
    follow: 'Remind me after drop-off at 8:30.',
    answer: 'I’ll text you at 8:30 AM today.'
  },
  {
    label: 'Weekend plans',
    ask: 'Mom’s visiting Saturday. Find a morning by the water that won’t wear her out.',
    reply: 'How about coffee by the marina and a short harbor cruise? The dock is a five-minute walk from the café.',
    follow: 'Put it on one page I can send her. Include parking.',
    answer: 'I made a Saturday guide with the route, parking and a rainy-day option.',
    page: true
  },
  {
    label: 'My inbox',
    ask: 'Where did I put the tickets for tonight?',
    reply: 'Found the confirmation in your email. Two seats in row F. Doors open at 7 and the show starts at 8.',
    follow: 'Can we fit dinner in first?',
    answer: 'Your last call ends at 5. A 5:45 dinner near the theater gives you time to walk over before doors open.'
  }
]

function ThreadHeader({ title }: { title: string }) {
  return <div className={s.threadHeader}>
    <Image src="/icon-192.png" alt="" width={28} height={28} />
    <strong>{title}</strong><span>iMessage · Example</span>
  </div>
}

export function WorkLifeShowcase() {
  const [active, setActive] = useState(0)
  const [decision, setDecision] = useState<'approve' | 'revise' | null>(null)
  const [continued, setContinued] = useState(false)
  const chat = examples[active]
  return <>
    <section className={s.split} id="showcase">
      <div>
        <p className={s.label}>Life in iMessage</p>
        <h2>Start with<br/><em>one small ask.</em></h2>
        <p>Send a thought before you forget it. Dinghy can turn it into a timely reminder, a plan you can share or a little breathing room in your calendar.</p>
        <div className={s.options} role="group" aria-label="Sample conversations">
          {examples.map(({label}, i) =>
            <button type="button" key={label} aria-pressed={i === active} onClick={() => { setActive(i); setContinued(false) }}>{label}</button>)}
        </div>
      </div>
      <div className={s.thread}>
        <ThreadHeader title="Dinghy" />
        <div aria-live="polite" aria-atomic="true">
          <p className={s.me}>{chat.ask}</p>
          <p>{chat.reply}</p>
          {continued && <>
            <p className={s.me}>{chat.follow}</p>
            <p>{chat.answer}</p>
            {chat.page && <details className={s.guide}>
              <summary>Saturday by the water</summary>
              <p>9:30 · Park in the marina garage and take the elevator to the promenade.</p>
              <p>9:45 · Coffee on the terrace by Pier 2.</p>
              <p>10:30 · Board the harbor cruise at Pier 3. If it rains, visit the maritime museum next door.</p>
            </details>}
          </>}
        </div>
        <div className={s.replies}>
          <button onClick={() => setContinued(!continued)}>{continued ? 'Replay example ↺' : chat.follow + ' ↑'}</button>
        </div>
      </div>
    </section>
    <section className={s.dark} id="dock">
      <div className={s.split}>
        <div>
          <p className={s.label}>Dinghy + Dock</p>
          <h2>Run your company<br/><em>on the go.</em></h2>
          <p>Pair Dinghy with Dock and text your AI chief of staff by name. Ask for an update, put agents to work or send a plan back with a note.</p>
          <p>When a decision needs you, it comes right back to iMessage.</p>
          <a href="https://openshipyard.xyz/#work" className={s.link}>Explore Dock ↗</a>
        </div>
        <div className={s.thread}>
          <ThreadHeader title="Dinghy + Dock" />
          <p className={s.me}>@Chief, have the team look into why orders are running late.</p>
          <p><strong>From Dock</strong>Review · Late orders<br/>Compare warehouse delays with carrier pickups over the last 30 days.</p>
          <div aria-live="polite">
            {decision && <>
              <p className={s.me}>{decision === 'approve' ? 'Yes Late orders' : 'No Late orders — include back orders too.'}</p>
              <p>{decision === 'approve' ? 'Approved. Chief is checking the last 30 days.' : 'I sent your note to Chief. The original plan won’t run.'}</p>
              {decision === 'approve' && <p><strong>Chief · Dock · Later</strong>Most late orders missed the Friday pickup. Moving packing up an hour would have caught 18 of 21.</p>}
            </>}
          </div>
          <div className={s.replies}>
            {decision ? <button onClick={() => setDecision(null)}>Replay example ↺</button> : <>
              <button onClick={() => setDecision('approve')}>Approve brief</button>
              <button onClick={() => setDecision('revise')}>Add back orders</button>
            </>}
          </div>
        </div>
      </div>
    </section>
  </>
}
