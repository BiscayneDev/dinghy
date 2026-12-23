'use client'

import { useEffect, useState } from 'react'
import styles from '../start.module.css'

interface Look { status: string; title: string; body: string; done: boolean }

export default function FirstLookCard({ token, initial }: { token: string; initial: Look }) {
  const [look, setLook] = useState<Look>(initial)
  const [paused, setPaused] = useState(false)
  useEffect(() => {
    if (look.done || paused) return
    const controller = new AbortController()
    let timeout: ReturnType<typeof setTimeout>
    let failures = 0
    const poll = async (): Promise<void> => {
      try {
        const res = await fetch(`/api/start/${encodeURIComponent(token)}/status`, {
          cache: 'no-store', signal: controller.signal,
        })
        if (!res.ok) throw new Error('Status unavailable')
        const next = await res.json() as Look
        if (controller.signal.aborted) return
        setLook(next)
        if (next.done) return
        failures = 0
      } catch {
        if (controller.signal.aborted) return
        if (++failures >= 2) return setPaused(true)
      }
      timeout = setTimeout(poll, 3000)
    }
    timeout = setTimeout(poll, 3000)
    const deadline = setTimeout(() => setPaused(true), 90000)
    return () => {
      controller.abort()
      clearTimeout(timeout)
      clearTimeout(deadline)
    }
  }, [token, look.done, paused])
  const dot = paused || look.status === 'failed' ? styles.dotFailed : look.done ? styles.dotDone : styles.dotWorking
  return (
    <div className={styles.card} role="status">
      <div className={dot} aria-hidden="true" />
      {paused ? <div>
        <strong>Still waiting for an update</strong><br />
        You can text me now or check again here.<br />
        <button onClick={() => setPaused(false)}>Check again</button>
      </div> : <div><strong>{look.title}</strong><br />{look.body}</div>}
    </div>
  )
}
