'use client'

import { useState, type FormEvent } from 'react'
import { normalizeEmail, normalizeName, normalizePhone, normalizeTwitterHandle } from '@/lib/waitlist'

export function WaitlistSection() {
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [twitter, setTwitter] = useState('')
  const [phone, setPhone] = useState('')
  const [status, setStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle')
  const [message, setMessage] = useState('')

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    const cleanName = normalizeName(name)
    if (!cleanName) {
      setStatus('error')
      setMessage('Please enter your name.')
      return
    }
    const cleanEmail = normalizeEmail(email)
    if (!cleanEmail) {
      setStatus('error')
      setMessage('Please enter a valid email address.')
      return
    }
    const phoneRaw = phone.trim()
    const cleanPhone = normalizePhone(phoneRaw)
    if (!cleanPhone) {
      setStatus('error')
      setMessage("Enter the mobile number you'll text Dinghy from.")
      return
    }
    const handle = normalizeTwitterHandle(twitter)
    if (handle === null) {
      setStatus('error')
      setMessage("That X handle doesn't look right - letters, numbers and _ only, up to 15.")
      return
    }

    setStatus('loading')
    try {
      const res = await fetch('/api/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail, name: cleanName, phone: cleanPhone, twitter: handle }),
      })
      const data = await res.json()
      if (!res.ok) {
        setStatus('error')
        setMessage(data.error || 'Something went wrong. Please try again.')
        return
      }
      setStatus('success')
      setEmail('')
      setName('')
      setTwitter('')
      setPhone('')
      setMessage("You're on the list. Watch your inbox for your invite.")
    } catch {
      setStatus('error')
      setMessage('Something went wrong. Please try again.')
    }
  }

  if (status === 'success') {
    return (
      <div role="status">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 6L9 17l-5-5" />
        </svg>
        {message}
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit}>
      <input
        type="text"
        required
        autoComplete="name"
        aria-label="Name"
        placeholder="Your name"
        maxLength={80}
        value={name}
        onChange={(e) => setName(e.target.value)}
        disabled={status === 'loading'}
      />
      <input
        type="tel"
        autoComplete="tel"
        inputMode="tel"
        aria-label="Mobile number"
        placeholder="Mobile number"
        required
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        disabled={status === 'loading'}
      />
      <input
        type="text"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        aria-label="X / Twitter handle (optional)"
        placeholder="X handle (optional)"
        value={twitter}
        onChange={(e) => setTwitter(e.target.value)}
        disabled={status === 'loading'}
      />
      <input
        type="email"
        required
        autoComplete="email"
        aria-label="Email"
        placeholder="you@example.com"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        disabled={status === 'loading'}
      />
      <button
        type="submit"
        disabled={status === 'loading'}
      >
        {status === 'loading' ? 'Joining…' : 'Request beta access'}
      </button>
      <p>Use the phone you’ll text Dinghy from. Your invitation will arrive by email.</p>
      {status === 'error' && <p role="alert">{message}</p>}
    </form>
  )
}
