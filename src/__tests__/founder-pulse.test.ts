import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const claimedKeys = vi.hoisted(() => new Set<string>())
const outboxSent = vi.hoisted(() => [] as Array<{ chatGuid: string; kind: string; text: string }>)
const savedMessages = vi.hoisted(() => [] as Array<{ chatGuid: string; role: string; text: string; tainted?: boolean }>)
const stageInserts = vi.hoisted(() => [] as Array<Record<string, unknown>>)

const ghNotifications = vi.hoisted(() => vi.fn())
const ghPullGet = vi.hoisted(() => vi.fn())
const ghChecksList = vi.hoisted(() => vi.fn())
const gmailList = vi.hoisted(() => vi.fn())
const gmailGet = vi.hoisted(() => vi.fn())
const inQuietHoursMock = vi.hoisted(() => vi.fn(() => false))
const briefingEnabledMock = vi.hoisted(() => vi.fn(async () => true))
const recentUserRows = vi.hoisted(() => [] as Array<{ chat_guid: string; created_at: string }>)
const recentPulseRows = vi.hoisted(() => [] as Array<{ chat_guid: string; created_at: string }>)

vi.mock('@/lib/data-portability/erasure-state', () => ({ assertAccountActive: vi.fn(async () => {}) }))
vi.mock('@/lib/allowance', () => ({ isOverDailyAllowance: vi.fn(async () => ({ over: false })) }))
vi.mock('@/lib/time-utils', () => ({ isInQuietHours: (...a: unknown[]) => inQuietHoursMock(...(a as [])) }))
vi.mock('@/lib/spectrum/briefing', () => ({ isBriefingEnabled: (...a: unknown[]) => briefingEnabledMock(...(a as [])) }))
vi.mock('@/lib/spectrum/outbox', () => ({
    claimInboundDelivery: vi.fn(async (key: string) => {
        if (claimedKeys.has(key)) return false
        claimedKeys.add(key)
        return true
    }),
    enqueueOutbox: vi.fn(async (chatGuid: string, kind: string, text: string) => {
        outboxSent.push({ chatGuid, kind, text })
        return `ob-${outboxSent.length}`
    }),
}))
vi.mock('@/spectrum/store', () => ({
    saveMessage: vi.fn(async (chatGuid: string, role: string, text: string, tainted?: boolean) => {
        savedMessages.push({ chatGuid, role, text, tainted })
    }),
}))
vi.mock('@/lib/spectrum/imessage-tools', () => ({
    loadImessageToolContext: vi.fn(async () => ({
        userId: 'u-1',
        telegramId: 0,
        telegramChatId: 0,
        chatGuid: 'chat-founder',
        name: 'Founder',
        timezone: 'America/New_York',
        tokens: {
            google: { accessToken: 'g-tok', refreshToken: 'g-ref', expiresAt: null },
            github: { accessToken: 'gh-tok', refreshToken: null, expiresAt: null },
        },
    })),
}))
vi.mock('@/lib/integrations/github', () => ({
    getOctokitClient: () => ({
        activity: { listNotificationsForAuthenticatedUser: ghNotifications },
        pulls: { get: ghPullGet },
        checks: { listForRef: ghChecksList },
    }),
}))
vi.mock('@/lib/integrations/google', () => ({ getAuthedClient: vi.fn(async () => ({})) }))
vi.mock('googleapis', () => ({
    google: {
        gmail: () => ({
            users: {
                messages: {
                    list: gmailList,
                    get: gmailGet,
                },
            },
        }),
    },
}))
vi.mock('@/lib/supabase/server', () => ({
    createServerClient: () => ({
        from: (table: string) => {
            if (table === 'dinghy_run_stages') {
                const q: Record<string, unknown> = {
                    select: () => q,
                    eq: () => q,
                    like: () => q,
                    gte: () => q,
                    limit: () => Promise.resolve({ data: recentPulseRows }),
                    insert: (row: Record<string, unknown>) => {
                        stageInserts.push(row)
                        return Promise.resolve({ error: null })
                    },
                }
                return q
            }
            if (table === 'spectrum_messages') {
                const q: Record<string, unknown> = {
                    select: () => q,
                    eq: () => q,
                    gte: () => q,
                    limit: () => Promise.resolve({ data: recentUserRows }),
                }
                return q
            }
            const q: Record<string, unknown> = {
                select: () => q,
                not: () => Promise.resolve({ data: [{ chat_guid: 'chat-founder', user_id: 'u-1' }] }),
                in: () => Promise.resolve({ data: [{ id: 'u-1', timezone: 'America/New_York', quiet_hours_start: '22:00', quiet_hours_end: '07:30' }] }),
            }
            return q
        },
    }),
}))

import { GET } from '@/app/api/cron/founder-pulse/route'
import { FOUNDER_PULSE_FLAG } from '@/lib/spectrum/founder-pulse'

const runCron = async () =>
    (await GET(new NextRequest('http://localhost/api/cron/founder-pulse', { headers: { authorization: 'Bearer secret-cron' } }))).json()

beforeEach(() => {
    process.env.CRON_SECRET = 'secret-cron'
    claimedKeys.clear()
    outboxSent.length = 0
    savedMessages.length = 0
    stageInserts.length = 0
    recentUserRows.length = 0
    recentPulseRows.length = 0
    inQuietHoursMock.mockReturnValue(false)
    briefingEnabledMock.mockResolvedValue(true)
    ghNotifications.mockReset()
    ghPullGet.mockReset()
    ghChecksList.mockReset()
    gmailList.mockReset()
    gmailGet.mockReset()
})

afterEach(() => {
    vi.unstubAllEnvs()
})

describe('Option C: Proactive Founder Pulse (/api/cron/founder-pulse)', () => {
    it('ships inert by default when DINGHY_FOUNDER_PULSE is unset', async () => {
        vi.stubEnv(FOUNDER_PULSE_FLAG, '')
        const res = await runCron()
        expect(res).toEqual({ enabled: false })
        expect(outboxSent).toHaveLength(0)
    })

    it('defers during live conversations and skips during quiet hours or 2h cooldown', async () => {
        vi.stubEnv(FOUNDER_PULSE_FLAG, 'on')
        recentUserRows.push({ chat_guid: 'chat-founder', created_at: new Date().toISOString() })
        expect(await runCron()).toMatchObject({ enabled: true, alerts: 0, deferred: 1 })

        recentUserRows.length = 0
        inQuietHoursMock.mockReturnValue(true)
        expect(await runCron()).toMatchObject({ enabled: true, alerts: 0, skipped: 1 })

        inQuietHoursMock.mockReturnValue(false)
        recentPulseRows.push({ chat_guid: 'chat-founder', created_at: new Date().toISOString() })
        expect(await runCron()).toMatchObject({ enabled: true, alerts: 0, skipped: 1 })
    })

    it('sends a deduplicated proactive iMessage when CI fails on an open PR', async () => {
        vi.stubEnv(FOUNDER_PULSE_FLAG, 'on')
        ghNotifications.mockResolvedValue({
            data: [
                {
                    id: 'notif-1',
                    reason: 'ci_activity',
                    updated_at: '2026-11-30T14:00:00Z',
                    repository: { full_name: 'BiscayneDev/dinghy' },
                    subject: { type: 'PullRequest', title: 'feat: generative UI', url: 'https://api.github.com/repos/BiscayneDev/dinghy/pulls/352' },
                },
            ],
        })
        ghPullGet.mockResolvedValue({ data: { state: 'open', title: 'feat: generative UI', head: { sha: 'deadbeef1234' } } })
        ghChecksList.mockResolvedValue({
            data: {
                check_runs: [{ name: 'vitest', status: 'completed', conclusion: 'failure' }],
            },
        })
        gmailList.mockResolvedValue({ data: { messages: [] } })

        const first = await runCron()
        expect(first).toMatchObject({ enabled: true, alerts: 1 })
        expect(outboxSent[0]?.text).toContain('CI failed on BiscayneDev/dinghy#352')
        expect(savedMessages[0]?.tainted).toBe(false)

        // Second tick on the same SHA never re-alerts
        const second = await runCron()
        expect(second).toMatchObject({ enabled: true, alerts: 0, skipped: 1 })
        expect(outboxSent).toHaveLength(1)
    })

    it('filters automated newsletters and alerts on human VIP unread emails (metadata-only, tagged googleDerived)', async () => {
        vi.stubEnv(FOUNDER_PULSE_FLAG, 'on')
        ghNotifications.mockResolvedValue({ data: [] })
        gmailList.mockResolvedValue({ data: { messages: [{ id: 'm-auto' }, { id: 'm-vip' }] } })
        gmailGet.mockImplementation(async ({ id }: { id: string }) => {
            if (id === 'm-auto') {
                return {
                    data: {
                        payload: {
                            headers: [
                                { name: 'From', value: 'Substack <no-reply@substack.com>' },
                                { name: 'Subject', value: 'Weekly digest' },
                                { name: 'List-Unsubscribe', value: '<https://substack.com/unsub>' },
                            ],
                        },
                    },
                }
            }
            return {
                data: {
                    payload: {
                        headers: [
                            { name: 'From', value: '"Marc Andreessen" <marc@a16z.example>' },
                            { name: 'Subject', value: 'Follow-up on Dinghy + Dock demo' },
                        ],
                    },
                },
            }
        })

        const res = await runCron()
        expect(res).toMatchObject({ enabled: true, alerts: 1 })
        expect(outboxSent[0]?.text).toContain('Marc Andreessen')
        expect(outboxSent[0]?.text).toContain('Follow-up on Dinghy + Dock demo')
        expect(savedMessages[0]?.tainted).toBe(true)
    })
})
