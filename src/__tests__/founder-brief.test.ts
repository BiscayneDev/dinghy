import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({ createServerClient: () => ({}) }))
vi.mock('@/lib/crypto', () => ({ decryptTokenFromDb: (v: string) => v }))
vi.mock('@/lib/integrations/paybox', () => ({ PayboxClient: class {} }))

import { buildFounderBriefConfig } from '@/lib/spectrum/founder-brief'
import { BRIEF_JSON_SPEC, parseBriefReply } from '@/lib/spectrum/brief-card-send'
import type { UserContext } from '@/lib/llm/types'

const baseCtx: UserContext = {
    userId: 'u-founder',
    telegramId: 0,
    telegramChatId: 0,
    chatGuid: 'iMessage;-;founder',
    name: 'Alex',
    timezone: 'America/New_York',
    tokens: {
        google: { accessToken: 'g', refreshToken: 'r', expiresAt: null },
    },
}

describe('Founder morning brief synthesis', () => {
    it('keeps strict Google-only read capabilities when only Gmail/Calendar are connected', () => {
        const cfg = buildFounderBriefConfig({
            ctx: baseCtx,
            today: 'Monday, November 30',
            isOwner: false,
            waitlistCount: 120,
            weather: null,
            dock: null,
            briefJsonSpec: BRIEF_JSON_SPEC,
        })
        expect(cfg.capabilities).toEqual({
            google: true,
            wallet: false,
            googleReadOnly: true,
            googleConnect: false,
        })
        expect(cfg.ask).not.toContain('waitlist')
        expect(cfg.ask).not.toContain('GitHub')
        expect(cfg.tools.every((t) => /^(gmail_|gcal_)/.test(t.name))).toBe(true)
    })

    it('synthesizes Calendar + VIP Gmail + GitHub PRs/CI + Oura/WHOOP recovery + paired Dock approvals when connected', () => {
        const fullFounderCtx: UserContext = {
            ...baseCtx,
            tokens: {
                ...baseCtx.tokens,
                github: { accessToken: 'gh', refreshToken: null, expiresAt: null },
                oura: { accessToken: 'oura', refreshToken: null, expiresAt: null },
            },
        }
        const cfg = buildFounderBriefConfig({
            ctx: fullFounderCtx,
            today: 'Monday, November 30',
            isOwner: true,
            waitlistCount: 312,
            weather: { temp: 68, high: 74, low: 61, sky: 'clear', place: 'Miami', rain: 10 },
            dock: {
                chiefName: 'Chief',
                pendingApprovals: [{ label: 'q4-swarm', action: 'Approve $2.50 competitor pricing brief' }],
            },
            briefJsonSpec: BRIEF_JSON_SPEC,
        })

        expect(cfg.capabilities).toEqual({
            google: true,
            wallet: false,
            googleReadOnly: true,
            googleConnect: false,
            github: true,
            health: true,
        })
        const toolNames = cfg.tools.map((t) => t.name)
        expect(toolNames).toContain('github_list_prs')
        expect(toolNames).toContain('github_get_pr_checks')
        expect(toolNames).toContain('health_readiness')
        // Briefings stay strictly read-only: never offer write proposals inside a cron run
        expect(toolNames).not.toContain('github_propose_merge')
        expect(toolNames).not.toContain('email_send')

        expect(cfg.ask).toContain('GitHub notifications or open PRs')
        expect(cfg.ask).toContain('sleep/readiness')
        expect(cfg.ask).toContain('Chief: 1 pending approval(s)')
        expect(cfg.ask).toContain('q4-swarm')
        expect(cfg.ask).toContain('312 signups')

        // Card parser preserves PR / CI / Dock tags cleanly on the rendered brief card
        const parsed = parseBriefReply(
            JSON.stringify({
                opener: 'readiness is 89 after 7h40m sleep —',
                accent: 'clear runway this morning.',
                on_deck: [{ when: '10:00 am', what: 'a16z Partner Sync', note: 'deck v3 ready' }],
                worth: [
                    { tag: 'reply', from: 'Marc', what: 'follow-up on ZDR inference architecture' },
                    { tag: 'pr', from: 'BiscayneDev/dinghy', what: '#350 green and ready to squash' },
                    { tag: 'dock', from: 'Chief', what: 'q4-swarm waiting on yes or no' },
                ],
                rest: { count: 9, from: ['github', 'linear', 'vercel'] },
                text: 'Readiness 89. 10am a16z sync; Marc replied on ZDR; PR #350 green; Chief has q4-swarm waiting on yes/no.',
            }),
            { date: 'monday, nov 30', time: '8:00 am' }
        )
        expect(parsed).not.toBeNull()
        expect(parsed?.card.worth.map((w) => w.tag)).toEqual(['reply', 'pr', 'dock'])
    })
})
