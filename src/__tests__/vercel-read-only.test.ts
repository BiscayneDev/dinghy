import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { buildSystemPrompt } from '@/lib/spectrum/dinghy'
import { gateTools } from '@/lib/spectrum/tool-gating'
import type { Tool } from '@/lib/llm/types'

vi.mock('@/lib/supabase/server', () => ({ createServerClient: () => ({}) }))
vi.mock('@/lib/crypto', () => ({ decryptTokenFromDb: (v: string) => v, encryptTokenForDb: (v: string) => v }))

const base = { userId: 'fictional-user', telegramId: 0, telegramChatId: 0, name: '', timezone: 'America/New_York' }
const tok = { accessToken: 'fake-vercel-token-000000', refreshToken: null, expiresAt: null }

beforeEach(() => vi.stubEnv('ENCRYPTION_KEY', 'test-key-for-links'))
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe('Vercel tools are offered only when connected, and only read', () => {
  it('toolsFor and capabilities', async () => {
    const { toolsFor, capabilitiesFor } = await import('@/lib/spectrum/imessage-tools')
    expect(toolsFor({ ...base, tokens: {} }).some((t) => t.name.startsWith('vercel_'))).toBe(false)
    expect(capabilitiesFor({ ...base, tokens: {} }).vercel).toBe(false)
    const names = toolsFor({ ...base, tokens: { vercel: tok } }).map((t) => t.name).filter((n) => n.startsWith('vercel_'))
    expect(names.sort()).toEqual(['vercel_list_deployments', 'vercel_list_projects'])
  })

  it('prompt is read-only when connected and points to the connect link when not', () => {
    const on = buildSystemPrompt([], false, { google: false, wallet: false, vercel: true })
    expect(on).toContain('vercel_list_projects')
    expect(on).toContain('only read Vercel')
    const off = buildSystemPrompt([], false, { google: false, wallet: false, computer: true })
    expect(off).toContain('service="vercel"')
    expect(off).toContain('Never ask for the token in chat')
  })

  it('gating loads vercel tools for deploy asks and holds them otherwise', async () => {
    const { IMESSAGE_VERCEL_TOOLS } = await import('@/lib/spectrum/imessage-tools')
    const filler: Tool[] = Array.from({ length: 14 }, (_, i) => ({ name: `weather_${i}`, description: '', inputSchema: { type: 'object', properties: {} }, execute: async () => ({ success: true }) }))
    const all = [...filler, ...IMESSAGE_VERCEL_TOOLS]
    expect(gateTools(all, ['is the culper deploy green?']).active.some((t) => t.name === 'vercel_list_deployments')).toBe(true)
    expect(gateTools(all, ['do you see our culper project?']).active.some((t) => t.name === 'vercel_list_projects')).toBe(true)
    expect(gateTools(all, ['what is the weather']).active.some((t) => t.name === 'vercel_list_projects')).toBe(false)
  })
})

describe('Vercel tool calls', () => {
  function mockVercel() {
    const calls: Array<{ url: string; method: string }> = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string }) => {
      calls.push({ url, method: init?.method ?? 'GET' })
      const u = new URL(url)
      if (u.pathname === '/v2/teams') return Response.json({ teams: [{ id: 'team_fake1', slug: 'fake-team' }] })
      if (u.pathname === '/v9/projects') {
        return Response.json({ projects: u.searchParams.get('teamId') ? [{ id: 'prj_fake1', name: 'fake-site-hub', link: { org: 'fakeorg', repo: 'fake-site-hub' }, latestDeployments: [{ readyState: 'ERROR', url: 'fake.example.test', createdAt: 1 }] }] : [] })
      }
      if (u.pathname === '/v6/deployments') return Response.json({ deployments: [{ uid: 'd1', state: 'ERROR', target: 'production', created: 1, url: 'fake.example.test', meta: { githubCommitRef: 'main', githubCommitMessage: 'fix types\nbody' } }] })
      return new Response('{}', { status: 404 })
    }))
    return calls
  }

  it('finds a project loosely across teams and reads deployment state, GET only', async () => {
    const calls = mockVercel()
    const { vercelListProjects, vercelListDeployments } = await import('@/lib/tools/vercel')
    const ctx = { ...base, tokens: { vercel: tok } }
    const list = await vercelListProjects.execute({ search: 'Fake Site Hub' }, ctx)
    expect(list.success).toBe(true)
    expect((list.data as { projects: Array<{ name: string; scope: string }> }).projects[0]).toMatchObject({ name: 'fake-site-hub', scope: 'fake-team' })
    const dep = await vercelListDeployments.execute({ project: 'fake-site' }, ctx)
    expect(dep.success).toBe(true)
    expect((dep.data as { deployments: Array<Record<string, unknown>> }).deployments[0]).toMatchObject({ state: 'ERROR', target: 'production', branch: 'main', commit: 'fix types' })
    expect(calls.every((c) => c.method === 'GET')).toBe(true)
    expect(calls.some((c) => c.url.includes('/v6/deployments') && c.url.includes('projectId=prj_fake1') && c.url.includes('teamId=team_fake1'))).toBe(true)
  })

  it('reports not connected and no-match plainly', async () => {
    mockVercel()
    const { vercelListProjects, vercelListDeployments } = await import('@/lib/tools/vercel')
    const none = await vercelListProjects.execute({}, { ...base, tokens: {} })
    expect(none).toMatchObject({ success: false, error: 'Vercel is not connected' })
    const miss = await vercelListDeployments.execute({ project: 'nothing-like-it' }, { ...base, tokens: { vercel: tok } })
    expect(miss.success).toBe(false)
  })
})

describe('Vercel connect link', () => {
  it('round-trips, expires, and rejects tampering', async () => {
    const { mintVercelLink, verifyVercelLink, VERCEL_LINK_TTL_MS } = await import('@/lib/integrations/vercel')
    const now = 1_800_000_000_000
    const t = new URL(mintVercelLink('fictional-user', 'chat-fake', now)).searchParams.get('t') as string
    expect(verifyVercelLink(t, now + 1000)).toMatchObject({ u: 'fictional-user', c: 'chat-fake' })
    expect(verifyVercelLink(t, now + VERCEL_LINK_TTL_MS + 1)).toBeNull()
    const [body, sig] = t.split('.')
    const forged = Buffer.from(JSON.stringify({ u: 'someone-else', c: null, ts: now })).toString('base64url')
    expect(verifyVercelLink(`${forged}.${sig}`, now)).toBeNull()
    expect(verifyVercelLink(`${body}.x`, now)).toBeNull()
  })

  it('connect_integration vercel queues a paste link, never a token request in chat', async () => {
    const { connectIntegration, normalizeFirstPartyService } = await import('@/lib/tools/connect-integration')
    const { takeLooseConnectLink } = await import('@/lib/tools/google-connect')
    expect(normalizeFirstPartyService('Vercel')).toBe('vercel')
    const r = await connectIntegration.execute({ service: 'vercel' }, { ...base, chatGuid: 'chat-fake', tokens: {} })
    expect(r.success).toBe(true)
    expect(takeLooseConnectLink('chat-fake')).toContain('/connect/vercel?t=')
    expect(JSON.stringify(r.data)).toContain('Never ask them to send the token in chat')
  })

  it('rejects a malformed token before calling Vercel', async () => {
    const f = vi.fn()
    vi.stubGlobal('fetch', f)
    const { redeemVercelLink, mintVercelLink } = await import('@/lib/integrations/vercel')
    const t = new URL(mintVercelLink('fictional-user', null)).searchParams.get('t') as string
    expect(await redeemVercelLink(t, 'has spaces in it')).toMatchObject({ ok: false, status: 400 })
    expect(await redeemVercelLink('garbage.token', 'fake-vercel-token-000000')).toMatchObject({ ok: false, status: 410 })
    expect(f).not.toHaveBeenCalled()
  })
})
