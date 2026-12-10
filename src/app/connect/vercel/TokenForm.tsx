'use client'

import { useState } from 'react'
import styles from './TokenForm.module.css'

/** Masked paste field for a Vercel token. Posts once; never echoes it. */
export function TokenForm({ linkToken }: { linkToken: string }): React.JSX.Element {
    const [key, setKey] = useState('')
    const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle')
    const [error, setError] = useState<string | null>(null)

    async function submit(e: React.FormEvent): Promise<void> {
        e.preventDefault()
        setState('saving')
        setError(null)
        try {
            const res = await fetch('/api/integrations/vercel/token-link', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ t: linkToken, token: key }),
            })
            const j = (await res.json().catch(() => ({}))) as { error?: string }
            if (!res.ok) {
                setError(j.error ?? 'Something went wrong. Try again.')
                setState('idle')
                return
            }
            setKey('')
            setState('saved')
        } catch {
            setError('Network hiccup. Try again.')
            setState('idle')
        }
    }

    if (state === 'saved') {
        return <p className={styles.saved}>Saved. Head back to your texts, Dinghy has it from here.</p>
    }

    return (
        <form className={styles.form} onSubmit={submit}>
            <label className={styles.label} htmlFor="vtoken">Vercel token</label>
            <input
                id="vtoken"
                className={styles.input}
                type="password"
                name="vtoken"
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                placeholder="token"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                required
            />
            {error && <p className={styles.error}>{error}</p>}
            <button className={styles.button} type="submit" disabled={state === 'saving' || !key.trim()}>
                {state === 'saving' ? 'saving…' : 'save token'}
            </button>
        </form>
    )
}
