'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  computeLiveSplitShares,
  type ExtractedPageFeatures,
  type RsvpStatus,
  type SharedPageState,
} from '@/lib/files/first-party-page-shared'
import styles from './multiplayer.module.css'

const GUEST_NAME_KEY = 'dinghy:guest-name'

const WEIGHT_PRESETS = [
  { value: '1|Full stay', weight: 1, label: 'Full stay' },
  { value: '0.67|Short stay', weight: 0.67, label: 'Short stay (2/3)' },
  { value: '0.5|Half stay', weight: 0.5, label: 'Half stay (1/2)' },
  { value: '2|+1 guest (2x)', weight: 2, label: '+1 guest (2x)' },
] as const

export function MultiplayerSurface({
  token,
  html,
  initialState,
  features,
}: {
  token: string
  html: string
  initialState: SharedPageState
  features: ExtractedPageFeatures
}) {
  const [sharedState, setSharedState] = useState<SharedPageState>(initialState)
  const [guestName, setGuestName] = useState('')
  const [stayPreset, setStayPreset] = useState<string>(WEIGHT_PRESETS[0].value)
  const [syncStatus, setSyncStatus] = useState<'live' | 'saving' | 'saved'>('live')
  const [error, setError] = useState<string | null>(null)
  const [frameHeight, setFrameHeight] = useState<number>(680)
  const frameRef = useRef<HTMLIFrameElement>(null)
  const latestStateRef = useRef<SharedPageState>(sharedState)
  latestStateRef.current = sharedState

  useEffect(() => {
    try {
      const saved = localStorage.getItem(GUEST_NAME_KEY)
      if (saved) setGuestName(saved)
    } catch {}
  }, [])

  // Poll shared state every 8s while visible so everyone in the group chat sees live updates.
  useEffect(() => {
    const id = window.setInterval(async () => {
      if (document.visibilityState !== 'visible') return
      try {
        const res = await fetch(`/api/p/${encodeURIComponent(token)}/state`, { cache: 'no-store' })
        if (!res.ok) return
        const data = (await res.json()) as { ok?: boolean; sharedState?: SharedPageState }
        if (data.ok && data.sharedState) {
          setSharedState(data.sharedState)
        }
      } catch {}
    }, 8_000)
    return () => window.clearInterval(id)
  }, [token])

  const sendMutation = useCallback(
    async (payload: Record<string, unknown>) => {
      setSyncStatus('saving')
      setError(null)
      try {
        const res = await fetch(`/api/p/${encodeURIComponent(token)}/state`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
        const data = (await res.json()) as { ok?: boolean; sharedState?: SharedPageState; error?: string }
        if (!res.ok || !data.ok || !data.sharedState) {
          setError(data.error ?? 'Could not save update.')
          setSyncStatus('live')
          return
        }
        setSharedState(data.sharedState)
        setSyncStatus('saved')
      } catch {
        setError('Network error while saving.')
        setSyncStatus('live')
      }
    },
    [token]
  )

  // Measure rendered document height + observe font/layout growth inside iframe.
  const resizeObserverRef = useRef<ResizeObserver | null>(null)
  const measureFrame = useCallback(() => {
    const doc = frameRef.current?.contentDocument
    if (!doc?.body) return
    doc.documentElement.style.overflowY = 'hidden'
    doc.body.style.overflowY = 'hidden'
    const next = Math.max(480, doc.body.offsetHeight, doc.body.scrollHeight, doc.documentElement.offsetHeight)
    setFrameHeight(next + 24)
  }, [])

  const attachFrameObserver = useCallback(() => {
    measureFrame()
    const doc = frameRef.current?.contentDocument
    if (doc?.body && typeof ResizeObserver !== 'undefined') {
      resizeObserverRef.current?.disconnect()
      const ro = new ResizeObserver(() => measureFrame())
      ro.observe(doc.body)
      resizeObserverRef.current = ro
    }
    if (doc?.fonts?.ready) {
      void doc.fonts.ready.then(() => measureFrame())
    }
    frameRef.current?.contentWindow?.postMessage({ kind: 'dinghy-pages-saved-request' }, '*')
    window.setTimeout(measureFrame, 300)
  }, [measureFrame])

  useEffect(() => {
    // SSR srcDoc iframes frequently finish loading before React hydration attaches onLoad.
    if (frameRef.current?.contentDocument?.readyState === 'complete') {
      attachFrameObserver()
    }
    return () => {
      resizeObserverRef.current?.disconnect()
    }
  }, [attachFrameObserver])

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frameRef.current?.contentWindow || !e.data || typeof e.data !== 'object') return
      const d = e.data as Record<string, unknown>
      if (typeof d.key !== 'string' || !/^[a-f0-9]{24}$/.test(d.key)) return
      if (d.kind === 'dinghy-pages-saved-ready') {
        frameRef.current?.contentWindow?.postMessage(
          { kind: 'dinghy-pages-saved-init', key: d.key, state: latestStateRef.current.pagesState ?? {} },
          '*'
        )
      } else if (d.kind === 'dinghy-pages-saved-state' && d.state && typeof d.state === 'object') {
        void sendMutation({ kind: 'pages', state: d.state })
      }
      window.setTimeout(measureFrame, 80)
    }
    window.addEventListener('message', onMessage)
    window.addEventListener('resize', measureFrame)
    return () => {
      window.removeEventListener('message', onMessage)
      window.removeEventListener('resize', measureFrame)
    }
  }, [measureFrame, sendMutation])

  const rsvps = useMemo(() => Object.values(sharedState.rsvps ?? {}), [sharedState.rsvps])
  const liveSplit = useMemo(
    () => computeLiveSplitShares(features.splitTotalCents, sharedState.rsvps),
    [features.splitTotalCents, sharedState.rsvps]
  )

  const currentGuestStatus = useMemo(() => {
    const clean = guestName.trim().toLowerCase()
    if (!clean) return null
    return rsvps.find((r) => r.name.toLowerCase() === clean)?.status ?? null
  }, [guestName, rsvps])

  async function handleRsvp(status: RsvpStatus) {
    const clean = guestName.trim()
    if (!clean) {
      setError('Enter your name first so the group sees who responded.')
      return
    }
    try {
      localStorage.setItem(GUEST_NAME_KEY, clean)
    } catch {}
    const [weightStr, label] = stayPreset.split('|')
    const weight = Number(weightStr) || 1
    const rsvpLabel = status === 'in' && weight !== 1 ? label : undefined
    setSharedState((prev) => ({
      ...prev,
      rsvps: {
        ...(prev.rsvps ?? {}),
        [`opt:${clean.toLowerCase()}`]: {
          name: clean,
          status,
          weight,
          ...(rsvpLabel ? { label: rsvpLabel } : {}),
          updatedAt: new Date().toISOString(),
        },
      },
    }))
    await sendMutation({
      kind: 'rsvp',
      name: clean,
      status,
      weight,
      label: rsvpLabel,
    })
  }

  async function handleVote(optionId: string) {
    const clean = guestName.trim()
    if (!clean) {
      setError('Enter your name above before voting.')
      return
    }
    try {
      localStorage.setItem(GUEST_NAME_KEY, clean)
    } catch {}
    setSharedState((prev) => {
      const cur = prev.votes?.[optionId] ?? []
      const exists = cur.some((v) => v.toLowerCase() === clean.toLowerCase())
      const nextArr = exists ? cur.filter((v) => v.toLowerCase() !== clean.toLowerCase()) : [...cur, clean]
      return { ...prev, votes: { ...(prev.votes ?? {}), [optionId]: nextArr } }
    })
    await sendMutation({ kind: 'vote', optionId, voter: clean })
  }

  async function handleCheck(itemId: string, checked: boolean) {
    setSharedState((prev) => ({
      ...prev,
      checks: { ...(prev.checks ?? {}), [itemId]: checked },
    }))
    await sendMutation({ kind: 'check', itemId, checked })
  }

  const showDock =
    features.isGroupPlan || features.votableOptions.length > 0 || features.checklistItems.length > 0

  return (
    <>
      <div className={styles.frameWrap}>
        <iframe
          ref={frameRef}
          title="Dinghy interactive document"
          scrolling="no"
          sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
          srcDoc={html}
          onLoad={attachFrameObserver}
          className={styles.docFrame}
          style={{ height: `${frameHeight}px` }}
        />
      </div>

      {showDock && (
        <section id="group-board" className={styles.dockOuter} aria-label="Live group coordination" style={{ scrollMarginTop: '24px' }}>
          <div className={styles.dockCard}>
            <div>
              <div className={styles.dockHead}>
                <span className={styles.eyebrow}>Live group board</span>
                <span className={styles.syncNote}>
                  {syncStatus === 'saving'
                    ? 'Syncing…'
                    : syncStatus === 'saved'
                      ? 'Saved for everyone'
                      : 'Shared across link · No login'}
                </span>
              </div>
              <h2 className={styles.dockTitle}>
                {features.isGroupPlan ? 'Who’s in & live split' : 'Shared checklist & votes'}
              </h2>
            </div>

            {(features.isGroupPlan || features.votableOptions.length > 0) && (
              <div className={styles.rsvpControls}>
                <input
                  type="text"
                  className={styles.nameInput}
                  placeholder="Your first name"
                  aria-label="Your name"
                  maxLength={36}
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                />
                {features.isGroupPlan && (
                  <>
                    {features.splitTotalCents !== null && (
                      <select
                        aria-label="Stay share weight"
                        className={styles.weightSelect}
                        value={stayPreset}
                        onChange={(e) => setStayPreset(e.target.value)}
                      >
                        {WEIGHT_PRESETS.map((p) => (
                          <option key={p.value} value={p.value}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    )}
                    <div className={styles.statusButtons}>
                      <button
                        type="button"
                        className={`${styles.statusBtn} ${currentGuestStatus === 'in' ? styles.statusBtnActive : ''}`}
                        onClick={() => void handleRsvp('in')}
                      >
                        I&rsquo;m in
                      </button>
                      <button
                        type="button"
                        className={`${styles.statusBtn} ${currentGuestStatus === 'maybe' ? styles.statusBtnActive : ''}`}
                        onClick={() => void handleRsvp('maybe')}
                      >
                        Maybe
                      </button>
                      <button
                        type="button"
                        className={`${styles.statusBtn} ${currentGuestStatus === 'out' ? styles.statusBtnActive : ''}`}
                        onClick={() => void handleRsvp('out')}
                      >
                        Out
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {error && (
              <p role="alert" className={styles.errorMsg}>
                {error}
              </p>
            )}

            {rsvps.length > 0 && (
              <div className={styles.rosterSection}>
                <span className={styles.subLabel}>
                  Group responses ({rsvps.filter((r) => r.status === 'in').length} in
                  {rsvps.some((r) => r.status === 'maybe')
                    ? ` · ${rsvps.filter((r) => r.status === 'maybe').length} maybe`
                    : ''}
                  )
                </span>
                <div className={styles.rosterPills}>
                  {rsvps.map((r) => (
                    <span
                      key={r.name}
                      className={`${styles.guestPill} ${
                        r.status === 'maybe'
                          ? styles.guestPillMaybe
                          : r.status === 'out'
                            ? styles.guestPillOut
                            : ''
                      }`}
                    >
                      <strong>{r.name}</strong>
                      <span className={styles.guestTag}>
                        {r.status === 'in'
                          ? r.label ?? 'In'
                          : r.status === 'maybe'
                            ? 'Maybe'
                            : 'Out'}
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {liveSplit.length > 0 && (
              <div className={styles.splitLedger}>
                <div className={styles.splitHead}>
                  <span>Live RSVP-adjusted split</span>
                  <span>
                    ${((features.splitTotalCents ?? 0) / 100).toLocaleString('en-US')} total
                  </span>
                </div>
                {liveSplit.map((row) => (
                  <div key={row.name} className={styles.splitRow}>
                    <span>
                      {row.name}
                      {row.label ? ` (${row.label})` : ''}
                    </span>
                    <span className={styles.splitAmt}>{row.formatted}</span>
                  </div>
                ))}
              </div>
            )}

            {features.votableOptions.length > 0 && (
              <div className={styles.rosterSection}>
                <span className={styles.subLabel}>Tap to vote on options</span>
                <div className={styles.voteGrid}>
                  {features.votableOptions.map((opt) => {
                    const voters = sharedState.votes?.[opt.id] ?? []
                    const clean = guestName.trim().toLowerCase()
                    const voted = clean !== '' && voters.some((v) => v.toLowerCase() === clean)
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        className={`${styles.voteBtn} ${voted ? styles.voteBtnVoted : ''}`}
                        onClick={() => void handleVote(opt.id)}
                      >
                        <div>
                          <span className={styles.voteName}>{opt.name}</span>
                          {opt.meta && <span className={styles.voteMeta}>{opt.meta}</span>}
                        </div>
                        <span className={styles.voteCount}>
                          {voters.length === 0
                            ? 'Vote +'
                            : `${voters.length} ${voters.length === 1 ? 'vote' : 'votes'} (${voters.join(', ')})`}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            {features.checklistItems.length > 0 && (
              <div className={styles.rosterSection}>
                <span className={styles.subLabel}>Shared group checklist</span>
                <div className={styles.checkList}>
                  {features.checklistItems.map((item) => {
                    const isChecked = sharedState.checks?.[item.id] ?? item.defaultChecked
                    return (
                      <label key={item.id} className={styles.checkRow}>
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={(e) => void handleCheck(item.id, e.target.checked)}
                        />
                        <span className={isChecked ? styles.checkDone : ''}>{item.label}</span>
                      </label>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        </section>
      )}
    </>
  )
}
