'use client'

import { useState } from 'react'
import { START_TASKS, startSmsLink } from '@/lib/spectrum/start-link'
import StartButton from './start-button'
import styles from './start.module.css'

export function PersonalLine({ line, display }: { line: string; display: string }) {
  const [status, setStatus] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(line)
      setStatus('Copied')
    } catch {
      setStatus('Select the number to copy it')
    }
  }
  return <div className={styles.number}>
    <span>{display}</span>
    <button type="button" onClick={copy}>Copy number</button>
    <small role="status">{status}</small>
  </div>
}

export function FirstText({ line }: { line: string }) {
  const [active, setActive] = useState(START_TASKS.length - 1)
  // Keep edits per starter, only for the lifetime of this page.
  const [drafts, setDrafts] = useState<string[]>(() => START_TASKS.map(task => task.text))
  const draft = drafts[active]
  return <>
    <label className={styles.eyebrow} htmlFor="first-text">Your first text</label>
    <div className={styles.options} role="group" aria-label="Choose a starter">
      {START_TASKS.map((task, index) => (
        <button key={task.label} type="button" aria-pressed={index === active}
          onClick={() => setActive(index)}>{task.label}</button>
      ))}
    </div>
    <textarea id="first-text" autoComplete="off" maxLength={500} rows={4}
      placeholder="What can I take off your plate?" value={draft}
      onChange={event => {
        const text = event.target.value
        setDrafts(previous => previous.map((value, i) => i === active ? text : value))
      }} />
    <StartButton href={startSmsLink(line, draft.trim())} label="Open in Messages" />
  </>
}
