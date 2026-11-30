import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface StoredRow {
  id: string
  user_id: string
  chat_guid: string | null
  title: string
  subtitle: string | null
  kind: 'file' | 'itinerary'
  format: string
  url: string | null
  markdown: string
  share_token_hash: string | null
  pdf_storage_path: string | null
  reply_line: string | null
  google_derived_page: boolean
  expires_at: string | null
  created_at: string
  deleted_at: string | null
  revoked_at: string | null
  shared_state: Record<string, unknown>
  shared_state_updated_at: string | null
}

const rows: StoredRow[] = []

vi.mock('@/lib/data-portability/erasure-state', () => ({
  assertAccountActive: vi.fn(async () => undefined),
}))

vi.mock('@/lib/spectrum/line-for-chat', () => ({
  dinghyLineFor: vi.fn(async () => undefined),
}))

vi.mock('@/lib/supabase/server', () => ({
  createServerClient: () => ({
    storage: {
      from: () => ({
        upload: vi.fn(async () => ({ data: { path: 'ok' }, error: null })),
        createSignedUrl: vi.fn(async () => ({ data: { signedUrl: 'https://signed.example/doc.pdf' }, error: null })),
      }),
    },
    from: (table: string) => {
      if (table !== 'dinghy_files') throw new Error(`Unexpected table ${table}`)
      const filters: Record<string, unknown> = {}
      const nullFilters = new Set<string>()
      let pendingUpdate: Record<string, unknown> | null = null

      const matchRows = () =>
        rows.filter((r) => {
          for (const [k, v] of Object.entries(filters)) {
            if ((r as unknown as Record<string, unknown>)[k] !== v) return false
          }
          for (const nk of nullFilters) {
            if ((r as unknown as Record<string, unknown>)[nk] !== null) return false
          }
          return true
        })

      const builder = {
        insert: (payload: Record<string, unknown>) => {
          const created: StoredRow = {
            id: `00000000-0000-4000-8000-${String(rows.length + 1).padStart(12, '0')}`,
            user_id: String(payload.user_id),
            chat_guid: (payload.chat_guid as string | null) ?? null,
            title: String(payload.title),
            subtitle: (payload.subtitle as string | null) ?? null,
            kind: payload.kind === 'itinerary' ? 'itinerary' : 'file',
            format: String(payload.format),
            url: (payload.url as string | null) ?? null,
            markdown: String(payload.markdown ?? ''),
            share_token_hash: (payload.share_token_hash as string | null) ?? null,
            pdf_storage_path: (payload.pdf_storage_path as string | null) ?? null,
            reply_line: (payload.reply_line as string | null) ?? null,
            google_derived_page: Boolean(payload.google_derived_page),
            expires_at: (payload.expires_at as string | null) ?? null,
            created_at: new Date().toISOString(),
            deleted_at: null,
            revoked_at: null,
            shared_state: {},
            shared_state_updated_at: null,
          }
          rows.unshift(created)
          return {
            select: () => ({
              single: async () => ({ data: { id: created.id }, error: null }),
            }),
          }
        },
        select: () => builder,
        eq: (col: string, val: unknown) => {
          filters[col] = val
          return builder
        },
        is: (col: string, val: unknown) => {
          if (val === null) nullFilters.add(col)
          return builder
        },
        order: () => builder,
        limit: (n: number) => Promise.resolve({ data: matchRows().slice(0, n), error: null }),
        maybeSingle: async () => ({ data: matchRows()[0] ?? null, error: null }),
        update: (patch: Record<string, unknown>) => {
          pendingUpdate = patch
          return builder
        },
        then: (resolve: (v: unknown) => unknown) => {
          if (pendingUpdate) {
            for (const r of matchRows()) Object.assign(r, pendingUpdate)
            return Promise.resolve(resolve({ data: null, error: null }))
          }
          return Promise.resolve(resolve({ data: matchRows(), error: null }))
        },
      }
      return builder
    },
  }),
}))

import {
  computeLiveSplitShares,
  extractPageFeatures,
  hashPageToken,
  loadPublicPageByToken,
  mintPageToken,
  tokenFromPageLink,
  validatePageMutation,
} from '@/lib/files/first-party-page'
import type { UserContext } from '@/lib/llm/types'
import { fileToolsFor } from '@/lib/files/tool'
import { gateTools } from '@/lib/spectrum/tool-gating'

describe('first-party multiplayer pages (/p/[token])', () => {
  beforeEach(() => {
    rows.length = 0
    vi.stubEnv('DINGHY_FIRST_PARTY_PAGES', '1')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('mints dp_ capability tokens, hashes with sha256, and rejects non-Dinghy links', () => {
    const token = mintPageToken()
    expect(token).toMatch(/^dp_[A-Za-z0-9_-]{32}$/)
    const hash = hashPageToken(token)
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect(hash).not.toContain(token)

    expect(tokenFromPageLink(`https://www.getdinghy.sh/p/${token}`)).toBe(token)
    expect(tokenFromPageLink(`/p/${token}?from=imessage`)).toBe(token)
    expect(tokenFromPageLink(token)).toBe(token)
    expect(tokenFromPageLink('https://calm-boat-1a2b.here.now/')).toBeNull()
    expect(tokenFromPageLink('https://www.getdinghy.sh/p/../../etc/passwd')).toBeNull()
  })

  it('extracts group split total, votable stays/options, and checklists with exact cent-remainder math', () => {
    const md = [
      '## Austin Bachelor Weekend',
      ':::stay',
      'The Cliffhouse on Lake Travis | $1,450/nt | 4.9 | Lake Travis | 25 min to downtown | | https://example.com/cliffhouse',
      'South Congress Hotel | $480/nt | 4.7 | SoCo | Smaller pool | | https://example.com/soco',
      ':::',
      ':::calc',
      'split | $5,550 | Alex, Sam, Jordan x0.67',
      ':::',
      '- [ ] Confirm Friday 2pm Hurst Harbor captain',
      '- [x] Book villa deposit',
    ].join('\n')

    const features = extractPageFeatures(md, 'itinerary')
    expect(features.isGroupPlan).toBe(true)
    expect(features.splitTotalCents).toBe(555_000)
    expect(features.votableOptions.map((o) => o.name)).toEqual([
      'The Cliffhouse on Lake Travis',
      'South Congress Hotel',
    ])
    expect(features.checklistItems).toHaveLength(2)

    const split = computeLiveSplitShares(features.splitTotalCents, {
      g1: { name: 'Alex', status: 'in', weight: 1, updatedAt: '2026-11-30T00:00:00Z' },
      g2: { name: 'Sam', status: 'in', weight: 1, updatedAt: '2026-11-30T00:00:00Z' },
      g3: { name: 'Jordan', status: 'in', weight: 0.67, label: 'Short stay (2/3)', updatedAt: '2026-11-30T00:00:00Z' },
      g4: { name: 'Chris', status: 'out', weight: 1, updatedAt: '2026-11-30T00:00:00Z' },
    })
    expect(split).toHaveLength(3)
    expect(split.reduce((s, r) => s + r.cents, 0)).toBe(555_000)
    expect(split[0].cents).toBeGreaterThan(split[2].cents)
  })

  it('sanitizes guest names and rejects malformed state mutations', () => {
    const valid = validatePageMutation({
      kind: 'rsvp',
      name: '  <Alex>  ',
      status: 'in',
      weight: 0.67,
      label: 'Short stay',
    })
    expect(valid).toEqual({
      kind: 'rsvp',
      name: 'Alex',
      status: 'in',
      weight: 0.67,
      label: 'Short stay',
      remove: false,
    })

    expect(validatePageMutation({ kind: 'rsvp', name: '<<<>>>', status: 'in' })).toHaveProperty('error')
    expect(validatePageMutation({ kind: 'check', itemId: '../bad', checked: true })).toHaveProperty('error')
  })

  it('publishes to getdinghy.sh/p/dp_..., reads live group RSVPs via read_page_state, and enforces owner-only revocation', async () => {
    const set = fileToolsFor()
    expect(set.tools.map((t) => t.name)).toEqual([
      'create_file',
      'find_places',
      'recall_file',
      'revoke_file',
      'read_page_state',
    ])

    const baseCtx: UserContext = {
      userId: 'u-founder',
      telegramId: 0,
      telegramChatId: 0,
      name: 'Founder',
      timezone: 'America/New_York',
      tokens: {},
      chatGuid: 'iMessage;-;+15550001111',
      photosOk: true,
    }
    const created = await set.tools[0].execute(
      {
        title: 'Austin Bachelor Weekend',
        subtitle: '8 Guests · Lake Travis',
        kind: 'itinerary',
        format: 'html',
        body: ':::stay\nCliffhouse | $1,450/nt | 4.9 | Lake Travis | Steep driveway | | https://example.com\n:::\n:::calc\nsplit | $3,000 | Alex, Sam\n:::\n- [ ] Pre-order brisket',
      },
      baseCtx
    )

    expect(created.success).toBe(true)
    expect((created.data as Record<string, unknown>).delivery).toBe('file_link')
    expect((created.data as Record<string, unknown>).multiplayer).toBe(true)

    const hosted = set.files()[0].hosted!
    expect(hosted.url).toMatch(/^https:\/\/www\.getdinghy\.sh\/p\/dp_[A-Za-z0-9_-]{32}$/)
    const token = tokenFromPageLink(hosted.url)!
    expect(rows[0].share_token_hash).toBe(hashPageToken(token))
    expect(rows[0].share_token_hash).not.toContain(token)

    // Simulate two friends tapping RSVPs and voting on the live page
    const stayId = extractPageFeatures(rows[0].markdown, 'itinerary').votableOptions[0].id
    const checkId = extractPageFeatures(rows[0].markdown, 'itinerary').checklistItems[0].id
    rows[0].shared_state = {
      rsvps: {
        a1: { name: 'Alex', status: 'in', weight: 1, updatedAt: '2026-11-30T10:00:00Z' },
        a2: { name: 'Jordan', status: 'in', weight: 0.5, label: 'Half stay', updatedAt: '2026-11-30T10:02:00Z' },
        a3: { name: 'Taylor', status: 'maybe', weight: 1, updatedAt: '2026-11-30T10:03:00Z' },
      },
      votes: { [stayId]: ['Alex', 'Jordan'] },
      checks: { [checkId]: true },
    }
    rows[0].shared_state_updated_at = '2026-11-30T10:03:00Z'

    // Public load succeeds while active
    const publicLoaded = await loadPublicPageByToken(token)
    expect(publicLoaded?.title).toBe('Austin Bachelor Weekend')

    // Founder asks in iMessage: "Who's in for Austin so far?"
    const readTool = set.tools.find((t) => t.name === 'read_page_state')!
    const stateRes = await readTool.execute({ query: 'Austin Bachelor' }, baseCtx)
    expect(stateRes.success).toBe(true)
    const summary = stateRes.data as {
      rsvps: { inCount: number; maybeCount: number }
      liveSplit: { shares: Array<{ name: string; share: string }> }
      votes: Array<{ option: string; votes: number }>
      checklist: Array<{ item: string; done: boolean }>
    }
    expect(summary.rsvps.inCount).toBe(2)
    expect(summary.rsvps.maybeCount).toBe(1)
    expect(summary.liveSplit.shares).toEqual([
      { name: 'Alex', share: '$2,000.00', weight: 1 },
      { name: 'Jordan', share: '$1,000.00', weight: 0.5, stay: 'Half stay' },
    ])
    expect(summary.votes[0]).toMatchObject({ option: 'Cliffhouse', votes: 2 })
    expect(summary.checklist[0]).toMatchObject({ item: 'Pre-order brisket', done: true })

    // Another user cannot revoke this founder's page
    const revokeTool = set.tools.find((t) => t.name === 'revoke_file')!
    const badRevoke = await revokeTool.execute({ link: hosted.url }, { ...baseCtx, userId: 'u-intruder' })
    expect(badRevoke.success).toBe(false)
    expect(badRevoke.error).toContain('not one of your files')

    // Owner revokes in one text -> public page immediately stops loading
    const okRevoke = await revokeTool.execute({ link: hosted.url }, baseCtx)
    expect(okRevoke.success).toBe(true)
    expect(await loadPublicPageByToken(token)).toBeNull()
  })

  it('gates read_page_state cleanly on RSVP/group status turns', () => {
    const filler = Array.from({ length: 14 }, (_, i) => ({
      name: `gmail_tool_${i}`,
      description: 'mail',
      inputSchema: { type: 'object', properties: {} },
      execute: async () => ({ success: true }),
    }))
    const set = fileToolsFor()
    const hiGate = gateTools([...filler, ...set.tools], ['hi'])
    expect(hiGate.active.map((t) => t.name)).not.toContain('read_page_state')

    const rsvpGate = gateTools([...filler, ...set.tools], ["who's in for the Austin bachelor trip so far?"])
    expect(rsvpGate.active.map((t) => t.name)).toContain('read_page_state')
  })
})
