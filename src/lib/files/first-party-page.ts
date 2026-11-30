import { createHash, randomBytes } from 'node:crypto'
import { createServerClient } from '@/lib/supabase/server'
import { assertAccountActive } from '@/lib/data-portability/erasure-state'
import {
  computeLiveSplitShares,
  type ExtractedPageFeatures,
  type RsvpEntry,
  type RsvpStatus,
  type SharedChecklistItem,
  type SharedPageState,
  type VotableOption,
} from './first-party-page-shared'

export {
  computeLiveSplitShares,
  type ExtractedPageFeatures,
  type RsvpEntry,
  type RsvpStatus,
  type SharedChecklistItem,
  type SharedPageState,
  type VotableOption,
}

export const PAGE_TOKEN_RE = /^dp_[A-Za-z0-9_-]{24,48}$/
const DEFAULT_APP_URL = 'https://www.getdinghy.sh'
const DEFAULT_TTL_SECONDS = 7 * 24 * 60 * 60

export interface PublicPageRecord {
  id: string
  userId: string
  title: string
  subtitle: string | null
  kind: 'file' | 'itinerary'
  format: string
  markdown: string
  url: string | null
  pdfStoragePath: string | null
  replyLine: string | null
  googleDerived: boolean
  expiresAt: string | null
  createdAt: string
  sharedState: SharedPageState
  sharedStateUpdatedAt: string | null
}

export function appBaseUrl(): string {
  const raw = (process.env.NEXT_PUBLIC_APP_URL ?? '').trim().replace(/\/+$/, '')
  if (/^https:\/\/[a-z0-9.-]+$/i.test(raw) || /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(raw)) {
    return raw
  }
  return DEFAULT_APP_URL
}

/** First-party /p/[token] hosting is enabled when explicitly turned on, or in runtime when here.now is unset. */
export function firstPartyPagesEnabled(): boolean {
  if (process.env.DINGHY_FIRST_PARTY_PAGES === '0') return false
  if (process.env.DINGHY_FIRST_PARTY_PAGES === '1') return true
  if (process.env.VITEST === 'true') return false
  if (process.env.HERENOW_API_KEY) return false
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY)
}

export function mintPageToken(): string {
  return `dp_${randomBytes(24).toString('base64url')}`
}

export function hashPageToken(token: string): string | null {
  const clean = token.trim()
  if (!PAGE_TOKEN_RE.test(clean)) return null
  return createHash('sha256').update(clean).digest('hex')
}

export function pageUrlForToken(token: string): string {
  return `${appBaseUrl()}/p/${token}`
}

export function tokenFromPageLink(input: string): string | null {
  const s = input.trim()
  if (PAGE_TOKEN_RE.test(s)) return s
  if (s.startsWith('/p/')) {
    const seg = s.slice(3).split(/[/?#]/)[0] ?? ''
    return PAGE_TOKEN_RE.test(seg) ? seg : null
  }
  try {
    const u = new URL(s)
    const m = u.pathname.match(/^\/p\/(dp_[A-Za-z0-9_-]{24,48})\/?$/)
    return m ? m[1] : null
  } catch {
    return null
  }
}

export function sanitizeGuestName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F<>`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 36)
  return cleaned.length >= 1 ? cleaned : null
}

export function guestIdFromName(name: string): string {
  return createHash('sha256').update(name.toLowerCase().trim()).digest('hex').slice(0, 16)
}

function parseDollarsToCents(raw: string): number | null {
  const m = raw.replace(/[$,\s]/g, '').match(/^(\d{1,9})(?:\.(\d{1,2}))?/)
  if (!m) return null
  const whole = Number(m[1])
  const frac = Number((m[2] ?? '').padEnd(2, '0'))
  const cents = whole * 100 + frac
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null
}

/** Deterministic feature extraction from Dinghy Markdown + :::stay / :::options / :::calc / :::pages blocks. */
export function extractPageFeatures(markdown: string, kind: 'file' | 'itinerary' = 'file'): ExtractedPageFeatures {
  let splitTotalCents: number | null = null
  const votableOptions: VotableOption[] = []
  const checklistItems: SharedChecklistItem[] = []

  const blockRe = /^:::([a-z-]+)[^\S\r\n]*\r?\n([\s\S]*?)\r?\n:::/gm
  let match: RegExpExecArray | null
  while ((match = blockRe.exec(markdown)) !== null) {
    const blockName = match[1]
    const lines = match[2]
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)

    if (blockName === 'calc') {
      for (const line of lines) {
        const cells = line.split('|').map((c) => c.trim())
        if (cells[0]?.toLowerCase() === 'split' && cells[1]) {
          const parsed = parseDollarsToCents(cells[1])
          if (parsed !== null && splitTotalCents === null) splitTotalCents = parsed
        }
      }
    } else if (blockName === 'stay' || blockName === 'options') {
      for (const line of lines) {
        if (votableOptions.length >= 8) break
        const cells = line.split('|').map((c) => c.trim())
        const name = cells[0]
        const price = cells[1]
        if (!name || /^unknown$/i.test(name)) continue
        const id = `${blockName}-${createHash('sha256').update(`${blockName}:${name}`).digest('hex').slice(0, 10)}`
        if (!votableOptions.some((o) => o.id === id)) {
          votableOptions.push({ id, name, ...(price && !/^unknown$/i.test(price) ? { meta: price } : {}) })
        }
      }
    } else if (blockName === 'pages') {
      try {
        const parsed = JSON.parse(lines.join('\n')) as {
          components?: Array<{ id?: string; type?: string; rows?: Array<{ id?: string; label?: string }> }>
        }
        for (const comp of parsed.components ?? []) {
          if (comp.type !== 'checklist' || !Array.isArray(comp.rows)) continue
          for (const row of comp.rows) {
            if (checklistItems.length >= 20) break
            if (typeof row.id === 'string' && typeof row.label === 'string' && row.label.trim()) {
              const id = `pages-${comp.id ?? 'c'}-${row.id}`.slice(0, 72)
              checklistItems.push({ id, label: row.label.trim(), defaultChecked: false })
            }
          }
        }
      } catch {
        // Ignore non-JSON or generated worker specs here.
      }
    }
  }

  const mdTaskRe = /^[ \t]*[-*]\s+\[([ xX])\]\s+(.+)$/gm
  let taskMatch: RegExpExecArray | null
  while ((taskMatch = mdTaskRe.exec(markdown)) !== null) {
    if (checklistItems.length >= 20) break
    const label = taskMatch[2].replace(/\s+/g, ' ').trim()
    if (!label) continue
    const id = `md-${createHash('sha256').update(label).digest('hex').slice(0, 12)}`
    if (!checklistItems.some((c) => c.id === id)) {
      checklistItems.push({ id, label, defaultChecked: taskMatch[1].toLowerCase() === 'x' })
    }
  }

  const isGroupPlan =
    kind === 'itinerary' ||
    splitTotalCents !== null ||
    votableOptions.length > 0 ||
    /\b(?:bachelor|bachelorette|offsite|retreat|itinerary|villa|guests|group trip|weekend in|nights in)\b/i.test(markdown)

  return {
    isGroupPlan,
    splitTotalCents,
    votableOptions,
    checklistItems,
  }
}

export async function publishFirstPartyPage(opts: {
  userId: string
  chatGuid?: string | null
  title: string
  subtitle?: string
  kind?: 'file' | 'itinerary'
  markdown: string
  pdfStoragePath?: string | null
  replyLine?: string | null
  googleDerived?: boolean
  redo?: { opId: string; googleDerived: boolean }
  ttlSeconds?: number
}): Promise<{ id: string; token: string; url: string; expiresAt: string }> {
  await assertAccountActive(opts.userId)
  const token = mintPageToken()
  const tokenHash = hashPageToken(token)!
  const url = pageUrlForToken(token)
  const ttl = opts.ttlSeconds ?? DEFAULT_TTL_SECONDS
  const expiresAt = new Date(Date.now() + ttl * 1000).toISOString()

  const { data, error } = await createServerClient()
    .from('dinghy_files')
    .insert({
      user_id: opts.userId,
      chat_guid: opts.chatGuid ?? null,
      title: opts.title.slice(0, 140),
      subtitle: opts.subtitle ? opts.subtitle.slice(0, 240) : null,
      kind: opts.kind ?? 'file',
      format: 'page',
      url,
      markdown: opts.markdown.slice(0, 60_000),
      share_token_hash: tokenHash,
      pdf_storage_path: opts.pdfStoragePath ?? null,
      reply_line: opts.replyLine ?? null,
      google_derived_page: Boolean(opts.googleDerived || opts.redo?.googleDerived),
      expires_at: expiresAt,
      ...(opts.redo ? { redo_op_id: opts.redo.opId, redo_google_derived: opts.redo.googleDerived } : {}),
    })
    .select('id')
    .single()

  if (error || !data?.id) {
    throw new Error(`first-party page publish failed: ${error?.message ?? 'no id'}`)
  }

  return { id: String(data.id), token, url, expiresAt }
}

export async function revokeFirstPartyPage(linkOrToken: string, userId: string): Promise<{ url: string; title?: string }> {
  const token = tokenFromPageLink(linkOrToken)
  const tokenHash = token ? hashPageToken(token) : null
  if (!token || !tokenHash) throw new Error('not a Dinghy file link')

  const db = createServerClient()
  const { data: row, error } = await db
    .from('dinghy_files')
    .select('id, user_id, title, url, revoked_at')
    .eq('share_token_hash', tokenHash)
    .maybeSingle()

  if (error) throw new Error('Could not verify file ownership')
  if (!row || row.user_id !== userId) throw new Error('not one of your files')

  const now = new Date().toISOString()
  const { error: upErr } = await db
    .from('dinghy_files')
    .update({ revoked_at: now })
    .eq('id', row.id)
    .eq('user_id', userId)

  if (upErr) throw new Error('Could not revoke file')
  return { url: row.url ?? pageUrlForToken(token), ...(row.title ? { title: String(row.title) } : {}) }
}

export async function loadPublicPageByToken(token: string, nowMs = Date.now()): Promise<PublicPageRecord | null> {
  const tokenHash = hashPageToken(token)
  if (!tokenHash) return null

  const { data, error } = await createServerClient()
    .from('dinghy_files')
    .select(
      'id, user_id, title, subtitle, kind, format, markdown, url, pdf_storage_path, reply_line, google_derived_page, expires_at, created_at, deleted_at, revoked_at, shared_state, shared_state_updated_at'
    )
    .eq('share_token_hash', tokenHash)
    .is('deleted_at', null)
    .is('revoked_at', null)
    .maybeSingle()

  if (error || !data) return null
  if (data.expires_at && Date.parse(String(data.expires_at)) <= nowMs) return null

  const userId = String(data.user_id)
  try {
    await assertAccountActive(userId)
  } catch {
    return null
  }

  return {
    id: String(data.id),
    userId,
    title: String(data.title),
    subtitle: typeof data.subtitle === 'string' ? data.subtitle : null,
    kind: data.kind === 'itinerary' ? 'itinerary' : 'file',
    format: String(data.format),
    markdown: String(data.markdown ?? ''),
    url: typeof data.url === 'string' ? data.url : null,
    pdfStoragePath: typeof data.pdf_storage_path === 'string' ? data.pdf_storage_path : null,
    replyLine: typeof data.reply_line === 'string' ? data.reply_line : null,
    googleDerived: Boolean(data.google_derived_page),
    expiresAt: typeof data.expires_at === 'string' ? data.expires_at : null,
    createdAt: String(data.created_at),
    sharedState:
      data.shared_state && typeof data.shared_state === 'object' && !Array.isArray(data.shared_state)
        ? (data.shared_state as SharedPageState)
        : {},
    sharedStateUpdatedAt: typeof data.shared_state_updated_at === 'string' ? data.shared_state_updated_at : null,
  }
}

export type PageStateMutation =
  | { kind: 'rsvp'; name: string; status: RsvpStatus; weight?: number; label?: string; remove?: boolean }
  | { kind: 'check'; itemId: string; checked: boolean }
  | { kind: 'vote'; optionId: string; voter: string }
  | { kind: 'pages'; state: Record<string, { query?: string; checked?: string[]; ids?: string[] }> }

export function validatePageMutation(body: unknown): PageStateMutation | { error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Invalid request body' }
  const b = body as Record<string, unknown>

  if (b.kind === 'rsvp') {
    const name = sanitizeGuestName(b.name)
    if (!name) return { error: 'Enter your name (1–36 characters).' }
    const status = b.status === 'in' || b.status === 'maybe' || b.status === 'out' ? b.status : null
    if (!status && b.remove !== true) return { error: 'Invalid RSVP status.' }
    const rawWeight = typeof b.weight === 'number' && Number.isFinite(b.weight) ? b.weight : 1
    const weight = Math.min(4, Math.max(0.25, Math.round(rawWeight * 100) / 100))
    const label = typeof b.label === 'string' ? b.label.replace(/[\u0000-\u001F<>`]/g, '').trim().slice(0, 32) : undefined
    return { kind: 'rsvp', name, status: status ?? 'out', weight, ...(label ? { label } : {}), remove: b.remove === true }
  }

  if (b.kind === 'check') {
    const itemId = typeof b.itemId === 'string' ? b.itemId.trim().slice(0, 80) : ''
    if (!/^[A-Za-z0-9_:-]{2,80}$/.test(itemId)) return { error: 'Invalid checklist item ID.' }
    if (typeof b.checked !== 'boolean') return { error: 'checked must be boolean.' }
    return { kind: 'check', itemId, checked: b.checked }
  }

  if (b.kind === 'vote') {
    const optionId = typeof b.optionId === 'string' ? b.optionId.trim().slice(0, 80) : ''
    if (!/^[A-Za-z0-9_:-]{2,80}$/.test(optionId)) return { error: 'Invalid option ID.' }
    const voter = sanitizeGuestName(b.voter)
    if (!voter) return { error: 'Enter your name first so your vote is counted.' }
    return { kind: 'vote', optionId, voter }
  }

  if (b.kind === 'pages') {
    if (!b.state || typeof b.state !== 'object' || Array.isArray(b.state)) return { error: 'Invalid pages state.' }
    const rawState = b.state as Record<string, unknown>
    const cleaned: Record<string, { query?: string; checked?: string[]; ids?: string[] }> = {}
    for (const [compId, val] of Object.entries(rawState).slice(0, 12)) {
      if (!/^[A-Za-z0-9_:-]{1,48}$/.test(compId) || !val || typeof val !== 'object' || Array.isArray(val)) continue
      const v = val as Record<string, unknown>
      cleaned[compId] = {
        ...(typeof v.query === 'string' ? { query: v.query.slice(0, 200) } : {}),
        ...(Array.isArray(v.checked)
          ? { checked: v.checked.filter((x): x is string => typeof x === 'string').map((x) => x.slice(0, 48)).slice(0, 32) }
          : {}),
        ...(Array.isArray(v.ids)
          ? { ids: v.ids.filter((x): x is string => typeof x === 'string').map((x) => x.slice(0, 48)).slice(0, 32) }
          : {}),
      }
    }
    return { kind: 'pages', state: cleaned }
  }

  return { error: 'Unsupported state update kind.' }
}

export async function applyPageMutation(token: string, mutation: PageStateMutation): Promise<SharedPageState | null> {
  const tokenHash = hashPageToken(token)
  if (!tokenHash) return null

  let payload: Record<string, unknown>
  if (mutation.kind === 'rsvp') {
    payload = {
      guestId: guestIdFromName(mutation.name),
      remove: Boolean(mutation.remove),
      entry: {
        name: mutation.name,
        status: mutation.status,
        weight: mutation.weight ?? 1,
        ...(mutation.label ? { label: mutation.label } : {}),
        updatedAt: new Date().toISOString(),
      },
    }
  } else if (mutation.kind === 'check') {
    payload = { itemId: mutation.itemId, checked: mutation.checked }
  } else if (mutation.kind === 'vote') {
    payload = { optionId: mutation.optionId, voter: mutation.voter }
  } else {
    payload = { state: mutation.state }
  }

  const { data, error } = await createServerClient().rpc('dinghy_merge_page_state', {
    p_token_hash: tokenHash,
    p_kind: mutation.kind,
    p_payload: payload,
  })

  if (error) throw new Error(error.message)
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  return data as SharedPageState
}

/** Structured summary returned to Dinghy in iMessage when the founder asks about a shared page. */
export function summarizeSharedPage(page: {
  title: string
  url: string | null
  markdown: string
  kind?: 'file' | 'itinerary'
  sharedState: SharedPageState
  sharedStateUpdatedAt: string | null
}) {
  const features = extractPageFeatures(page.markdown, page.kind ?? 'file')
  const rsvpList = Object.values(page.sharedState.rsvps ?? {})
  const going = rsvpList.filter((r) => r.status === 'in')
  const maybe = rsvpList.filter((r) => r.status === 'maybe')
  const out = rsvpList.filter((r) => r.status === 'out')
  const liveSplit = computeLiveSplitShares(features.splitTotalCents, page.sharedState.rsvps)

  const optionVotes = features.votableOptions.map((opt) => {
    const voters = page.sharedState.votes?.[opt.id] ?? []
    return { id: opt.id, option: opt.name, votes: voters.length, voters }
  })

  const checklist = features.checklistItems.map((item) => {
    const checked =
      page.sharedState.checks?.[item.id] ??
      (item.id.startsWith('pages-')
        ? Object.values(page.sharedState.pagesState ?? {}).some((c) => c.checked?.includes(item.id.split('-').slice(2).join('-')))
        : item.defaultChecked)
    return { item: item.label, done: Boolean(checked) }
  })

  return {
    title: page.title,
    url: page.url,
    lastUpdatedAt: page.sharedStateUpdatedAt,
    rsvps: {
      inCount: going.length,
      maybeCount: maybe.length,
      outCount: out.length,
      in: going.map((g) => ({ name: g.name, weight: g.weight, ...(g.label ? { stay: g.label } : {}) })),
      maybe: maybe.map((g) => g.name),
      out: out.map((g) => g.name),
    },
    ...(liveSplit.length
      ? {
          liveSplit: {
            totalFormatted: `$${((features.splitTotalCents ?? 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
            shares: liveSplit.map((s) => ({ name: s.name, share: s.formatted, weight: s.weight, ...(s.label ? { stay: s.label } : {}) })),
          },
        }
      : {}),
    ...(optionVotes.length ? { votes: optionVotes } : {}),
    ...(checklist.length ? { checklist } : {}),
  }
}
