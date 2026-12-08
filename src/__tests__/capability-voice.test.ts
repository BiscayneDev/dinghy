import { describe, expect, it } from 'vitest'
import { buildSystemPrompt } from '@/lib/spectrum/dinghy'
import { denyMessage } from '@/lib/browser-sessions/policy'

describe('capability voice', () => {
  const full = buildSystemPrompt([], false, { google: true, wallet: false, computer: true, reminders: true })

  it('bans "I can\'t" phrasing instead of allowing it as a last resort', () => {
    expect(full).toContain('Never write "I can\'t"')
    expect(full).not.toContain('last resort')
  })

  it('routes Google to the connect link, not browser_connect', () => {
    expect(full).toContain('call google_connect')
    expect(full).toMatch(/never go(?:es)? through browser_connect/i)
  })

  it('proposes connect for a named kind of account by asking which site', () => {
    expect(full).toContain('ask which site')
  })

  it('has recurring and email-archive guidance', () => {
    expect(full).toContain('Recurring asks')
    expect(full).toContain('exactly one scoping question')
  })

  it('omits the connect line without browser tools', () => {
    const p = buildSystemPrompt([], false, { google: true, wallet: false })
    expect(p).not.toContain('call browser_connect')
  })

  it('denial for Google points at the Google connect link', () => {
    const m = denyMessage('google.com', 'identity')
    expect(m).toContain('google_connect')
    expect(m).not.toMatch(/I can't/)
  })

  it('denial for other sites avoids "can\'t" and offers alternatives', () => {
    const m = denyMessage('chase.com', 'financial')
    expect(m).toContain('what does work')
    expect(m).not.toContain("so I can't")
  })
})

describe('capability scoping lines', () => {
  const p = buildSystemPrompt([], false, { google: true, wallet: false, computer: true, reminders: true })
  it('checks browser_sessions before claiming nothing is saved', () => {
    expect(p).toContain('call browser_sessions')
  })
  it('covers cross-user, allowance, taxes and workplace chat', () => {
    expect(p).toContain("another person's login")
    expect(p).toContain('used up')
    expect(p).toContain('taxes')
    expect(p).toContain('their own account')
  })
})
