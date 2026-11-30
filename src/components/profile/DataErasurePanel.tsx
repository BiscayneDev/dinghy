'use client'

import { useState } from 'react'
import { ERASE_WARNING } from '@/lib/data-portability/erasure-copy'
import styles from '@/app/profile/profile.module.css'

type Gate = { id: string; token: string }

export default function DataErasurePanel(): React.JSX.Element {
  const [gate, setGate] = useState<Gate | null>(null)
  const [phrase, setPhrase] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)

  async function post(action: 'request' | 'confirm') {
    setBusy(true)
    try {
      const r = await fetch('/api/user/data-erasure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...gate, phrase }),
      })
      const data = await r.json()
      if (!r.ok) throw new Error(data.error || 'Request failed')
      if (action === 'request') {
        setGate({ id: data.id, token: data.token })
        setStatus('Review the warning. This confirmation expires in 10 minutes.')
      } else {
        setStatus('Deletion queued. Your account is frozen. Use Check status to confirm completion.')
        setPhrase('')
      }
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Status unavailable. Check before retrying.')
    } finally {
      setBusy(false)
    }
  }

  async function check() {
    if (!gate) return
    setBusy(true)
    try {
      const r = await fetch(`/api/user/data-erasure?id=${encodeURIComponent(gate.id)}`, {
        headers: { 'X-Erasure-Receipt': gate.token },
        cache: 'no-store',
      })
      const data = await r.json()
      if (!r.ok) throw new Error(data.error || 'Status unavailable')
      const j = data.job
      setStatus(
        j.status === 'complete'
          ? `Deletion complete. ${(j.provider_notes || []).join('. ')} Copies outside Dinghy cannot be recalled.`
          : j.status === 'blocked'
            ? 'Deletion is blocked during cleanup. Your account remains frozen. Contact support with the deletion ID.'
            : 'Deletion is still queued or running. Not complete yet.'
      )
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Status unavailable')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className={styles.section}>
      <h2 className={styles.h2}>Account &amp; data erasure</h2>
      <div className={styles.erasureCard}>
        <p className={styles.desc} style={{ marginTop: 0, lineHeight: 1.55 }}>
          {ERASE_WARNING}
        </p>
        {!gate ? (
          <div className={styles.erasureActions}>
            <button type="button" className={styles.dangerOutline} onClick={() => post('request')} disabled={busy}>
              Review deletion
            </button>
          </div>
        ) : (
          <div className={styles.erasureForm}>
            <p className={styles.name} style={{ fontSize: '14px' }}>
              Type <code>DELETE MY DATA</code> to confirm. Export your data first if you want a copy.
            </p>
            <input
              className={styles.erasureField}
              aria-label="Confirmation phrase"
              placeholder="DELETE MY DATA"
              value={phrase}
              onChange={(e) => setPhrase(e.target.value)}
              autoComplete="off"
            />
            <div className={styles.erasureActions}>
              <button
                type="button"
                className={styles.dangerSolid}
                onClick={() => post('confirm')}
                disabled={busy || phrase !== 'DELETE MY DATA'}
              >
                Permanently delete
              </button>
              <button type="button" className={styles.dangerOutline} onClick={check} disabled={busy}>
                Check status
              </button>
            </div>
            <p className={styles.desc}>
              Keep this page open to verify completion. Deletion ID: <code>{gate.id}</code>
            </p>
          </div>
        )}
        {status && (
          <p role="status" className={styles.erasureStatus}>
            {status}
          </p>
        )}
      </div>
    </section>
  )
}
