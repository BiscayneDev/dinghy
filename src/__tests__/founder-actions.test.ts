import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it, vi } from 'vitest'

const rpcMock = vi.hoisted(() => vi.fn())
const createIssueApi = vi.hoisted(() => vi.fn())
const createCommentApi = vi.hoisted(() => vi.fn())
const pullsGetApi = vi.hoisted(() => vi.fn())
const pullsMergeApi = vi.hoisted(() => vi.fn())
const checksListApi = vi.hoisted(() => vi.fn())
const combinedStatusApi = vi.hoisted(() => vi.fn())
const calPatchApi = vi.hoisted(() => vi.fn())
const calDeleteApi = vi.hoisted(() => vi.fn())

vi.mock('@/lib/supabase/server', () => ({
    createServerClient: () => ({ rpc: rpcMock }),
}))

vi.mock('@/lib/integrations/github', () => ({
    getOctokitClient: () => ({
        issues: {
            create: createIssueApi,
            createComment: createCommentApi,
        },
        pulls: {
            get: pullsGetApi,
            merge: pullsMergeApi,
        },
        checks: {
            listForRef: checksListApi,
        },
        repos: {
            getCombinedStatusForRef: combinedStatusApi,
        },
    }),
}))

vi.mock('@/lib/integrations/google', () => ({
    getAuthedClient: vi.fn(async () => ({})),
}))

vi.mock('googleapis', () => ({
    google: {
        calendar: () => ({
            events: {
                patch: calPatchApi,
                delete: calDeleteApi,
            },
        }),
        gmail: () => ({}),
    },
}))

import {
    actionToolsFor,
    executePendingActionDetailed,
    githubActionToolsFor,
    isRepeatedActionConfirmation,
    renderProposal,
} from '@/lib/spectrum/actions'
import { githubGetPrChecks } from '@/lib/tools/github'
import { dockToolsFor } from '@/lib/dock/tool'
import { buildSystemPrompt } from '@/lib/spectrum/dinghy'
import { gateTools } from '@/lib/spectrum/tool-gating'
import { addToCorpus, emptyCorpus, findLeak, isEgressTool } from '@/lib/spectrum/egress-guard'
import { encryptTokenForDb } from '@/lib/crypto'
import type { UserContext } from '@/lib/llm/types'

const USER_ID = '00000000-0000-0000-0000-000000000042'
const CHAT = 'iMessage;-;founder-chat'

const founderCtx: UserContext = {
    userId: USER_ID,
    telegramId: 0,
    telegramChatId: 0,
    chatGuid: CHAT,
    name: 'Founder',
    timezone: 'America/New_York',
    tokens: {
        google: { accessToken: 'g-tok', refreshToken: 'g-ref', expiresAt: null, email: 'founder@acme.dev' },
        github: { accessToken: 'gh-tok', refreshToken: null, expiresAt: null },
    },
}

afterEach(() => {
    vi.clearAllMocks()
    vi.unstubAllEnvs()
})

describe('Solo-founder GitHub & Calendar action loop', () => {
    it('stages GitHub issue, comment and PR merge proposals without executing until confirmed', async () => {
        const stored: Array<{ id: string; user_id: string; kind: string; payload: Record<string, unknown> }> = []
        rpcMock.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
            if (fn === 'create_pending_action') {
                const row = {
                    id: `act-${stored.length + 1}`,
                    user_id: String(args.p_user_id),
                    kind: String(args.p_kind),
                    payload: args.p_payload as Record<string, unknown>,
                }
                stored.push(row)
                return { data: row.id, error: null }
            }
            if (fn === 'claim_pending_action') {
                const row = stored.pop() ?? null
                return { data: row ? [row] : [], error: null }
            }
            if (fn === 'finish_pending_action') return { data: null, error: null }
            return { data: null, error: null }
        })

        const gh = githubActionToolsFor(CHAT)
        const mergeTool = gh.tools.find((t) => t.name === 'github_propose_merge')!
        const res = await mergeTool.execute(
            { owner: 'BiscayneDev', repo: 'dinghy', prNumber: 350, mergeMethod: 'squash', title: 'feat: founder brief' },
            founderCtx
        )
        expect(res.success).toBe(true)
        expect(pullsMergeApi).not.toHaveBeenCalled()

        const preview = renderProposal(gh.proposal()!)
        expect(preview).toContain('Merge pull request BiscayneDev/dinghy#350 (squash)?')
        expect(preview).toContain('feat: founder brief')
        expect(preview).toContain('Reply Y to merge, N to cancel.')

        pullsGetApi.mockResolvedValueOnce({ data: { state: 'open', draft: false } })
        pullsMergeApi.mockResolvedValueOnce({ data: { merged: true, sha: 'abcdef1234567', message: 'Pull Request successfully merged' } })

        const executed = await executePendingActionDetailed(CHAT, founderCtx)
        expect(executed.ok).toBe(true)
        expect(executed.text).toBe('Merged BiscayneDev/dinghy#350 (abcdef1).')
        expect(pullsMergeApi).toHaveBeenCalledWith({
            owner: 'BiscayneDev',
            repo: 'dinghy',
            pull_number: 350,
            merge_method: 'squash',
        })
        expect(isRepeatedActionConfirmation('y', executed.text)).toBe(true)
    })

    it('refuses to merge a draft PR even after Y confirmation', async () => {
        rpcMock.mockImplementation(async (fn: string) => {
            if (fn === 'claim_pending_action') {
                return {
                    data: [{ id: 'act-draft', user_id: USER_ID, kind: 'github_merge_pr', payload: { owner: 'BiscayneDev', repo: 'dinghy', prNumber: 99, mergeMethod: 'squash' } }],
                    error: null,
                }
            }
            return { data: null, error: null }
        })
        pullsGetApi.mockResolvedValueOnce({ data: { state: 'open', draft: true } })

        const executed = await executePendingActionDetailed(CHAT, founderCtx)
        expect(executed.ok).toBe(false)
        expect(executed.text).toContain('still marked as draft')
        expect(pullsMergeApi).not.toHaveBeenCalled()
    })

    it('checks CI status on a PR via github_get_pr_checks', async () => {
        pullsGetApi.mockResolvedValueOnce({
            data: { number: 350, title: 'feat: founder brief', state: 'open', draft: false, mergeable: true, mergeable_state: 'clean', head: { sha: '9876543210fedcba' } },
        })
        checksListApi.mockResolvedValueOnce({
            data: { check_runs: [{ name: 'typecheck-and-test', status: 'completed', conclusion: 'success' }] },
        })
        combinedStatusApi.mockResolvedValueOnce({
            data: { state: 'success', statuses: [{ context: 'Vercel', state: 'success', description: 'Deployment has completed' }] },
        })

        const out = await githubGetPrChecks.execute({ owner: 'BiscayneDev', repo: 'dinghy', prNumber: 350 }, founderCtx)
        expect(out.success).toBe(true)
        expect(out.data).toMatchObject({
            number: 350,
            overallState: 'passing',
            headSha: '9876543',
            mergeable: true,
        })
    })

    it('stages Calendar reschedule & cancel proposals and notifies attendees on Y', async () => {
        const stored: Array<{ id: string; user_id: string; kind: string; payload: Record<string, unknown> }> = []
        rpcMock.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
            if (fn === 'create_pending_action') {
                const row = {
                    id: `cal-${stored.length + 1}`,
                    user_id: String(args.p_user_id),
                    kind: String(args.p_kind),
                    payload: args.p_payload as Record<string, unknown>,
                }
                stored.push(row)
                return { data: row.id, error: null }
            }
            if (fn === 'claim_pending_action') {
                const row = stored.pop() ?? null
                return { data: row ? [row] : [], error: null }
            }
            return { data: null, error: null }
        })

        const actions = actionToolsFor(CHAT)
        const updateTool = actions.tools.find((t) => t.name === 'gcal_propose_update')!
        await updateTool.execute(
            {
                eventId: 'evt-seed-sync',
                summary: 'a16z Partner Sync',
                start: '2026-11-30T15:00:00-05:00',
                end: '2026-11-30T15:45:00-05:00',
                notifyAttendees: true,
            },
            founderCtx
        )
        expect(calPatchApi).not.toHaveBeenCalled()
        expect(renderProposal(actions.proposal()!)).toContain('Update this calendar event?')
        expect(renderProposal(actions.proposal()!)).toContain('a16z Partner Sync')

        calPatchApi.mockResolvedValueOnce({ data: { id: 'evt-seed-sync', summary: 'a16z Partner Sync' } })
        const updated = await executePendingActionDetailed(CHAT, founderCtx)
        expect(updated.ok).toBe(true)
        expect(updated.text).toBe('Event updated.')
        expect(calPatchApi).toHaveBeenCalledWith(
            expect.objectContaining({
                eventId: 'evt-seed-sync',
                sendUpdates: 'all',
            })
        )

        const cancelTool = actions.tools.find((t) => t.name === 'gcal_propose_cancel')!
        await cancelTool.execute({ eventId: 'evt-old', summary: 'Vendor Demo', when: '4:00 PM' }, founderCtx)
        expect(calDeleteApi).not.toHaveBeenCalled()
        expect(renderProposal(actions.proposal()!)).toContain('Cancel this calendar event?')

        calDeleteApi.mockResolvedValueOnce({})
        const cancelled = await executePendingActionDetailed(CHAT, founderCtx)
        expect(cancelled.ok).toBe(true)
        expect(cancelled.text).toBe('Event cancelled.')
        expect(isRepeatedActionConfirmation('yes', cancelled.text)).toBe(true)
    })

    it('works against BOTH pre-079 (060 constraint) and post-079 real PostgreSQL schemas in PGlite', async () => {
        const db = new PGlite()
        try {
            await db.exec('create role anon; create role authenticated; create role service_role;')
            const sql023 = readFileSync('supabase/migrations/023_pending_actions.sql', 'utf8').replace(/notify pgrst[\s\S]*$/i, '')
            const sql060 = readFileSync('supabase/migrations/060_workflow_capabilities.sql', 'utf8').split('alter table public.dinghy_pending_actions')[1]
            await db.exec(sql023)
            await db.exec('alter table public.dinghy_pending_actions' + sql060)

            rpcMock.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
                try {
                    if (fn === 'create_pending_action') {
                        const r = await db.query<{ id: string }>(
                            'select public.create_pending_action($1, $2::uuid, $3, $4::jsonb) as id',
                            [args.p_chat_guid, args.p_user_id, args.p_kind, JSON.stringify(args.p_payload)]
                        )
                        return { data: r.rows[0]?.id, error: null }
                    }
                    if (fn === 'claim_pending_action') {
                        const r = await db.query('select * from public.claim_pending_action($1)', [args.p_chat_guid])
                        return { data: r.rows, error: null }
                    }
                    if (fn === 'finish_pending_action') {
                        await db.query('select public.finish_pending_action($1::uuid, $2, $3::jsonb)', [
                            args.p_id,
                            args.p_status,
                            JSON.stringify(args.p_result ?? {}),
                        ])
                        return { data: null, error: null }
                    }
                    return { data: null, error: null }
                } catch (e) {
                    const err = e as { code?: string; message?: string }
                    return { data: null, error: { code: err.code ?? '23514', message: err.message ?? String(e) } }
                }
            })

            // 1) Pre-079 constraint: github_create_issue transparently envelopes over workflow_save and executes cleanly!
            const gh = githubActionToolsFor(CHAT)
            const issueTool = gh.tools.find((t) => t.name === 'github_propose_issue')!
            const stagedPre = await issueTool.execute({ owner: 'BiscayneDev', repo: 'dinghy', title: 'Ship founder brief' }, founderCtx)
            expect(stagedPre.success).toBe(true)

            createIssueApi.mockResolvedValueOnce({ data: { number: 401, title: 'Ship founder brief', html_url: 'https://github.com/BiscayneDev/dinghy/issues/401' } })
            const execPre = await executePendingActionDetailed(CHAT, founderCtx)
            expect(execPre.ok).toBe(true)
            expect(execPre.kind).toBe('github_create_issue')
            expect(execPre.text).toContain('Opened BiscayneDev/dinghy#401.')

            // 2) Apply migration 079: native kind column stores github_comment directly with zero fallback!
            const sql079 = readFileSync('supabase/migrations/079_founder_pending_actions.sql', 'utf8')
            await db.exec(sql079)

            const commentTool = gh.tools.find((t) => t.name === 'github_propose_comment')!
            const stagedPost = await commentTool.execute({ owner: 'BiscayneDev', repo: 'dinghy', issueNumber: 401, body: 'LGTM — shipping now.' }, founderCtx)
            expect(stagedPost.success).toBe(true)

            const rawKind = await db.query<{ kind: string }>('select kind from public.dinghy_pending_actions where status = $1', ['pending'])
            expect(rawKind.rows[0]?.kind).toBe('github_comment')

            createCommentApi.mockResolvedValueOnce({ data: { id: 99, html_url: 'https://github.com/BiscayneDev/dinghy/issues/401#issuecomment-99' } })
            const execPost = await executePendingActionDetailed(CHAT, founderCtx)
            expect(execPost.ok).toBe(true)
            expect(execPost.text).toContain('Comment posted on BiscayneDev/dinghy#401.')
        } finally {
            await db.close()
        }
    })

    it('dispatches natural-language founder tasks to paired Dock Chief of Staff and guards Google egress', async () => {
        vi.stubEnv('ENCRYPTION_KEY', 'a'.repeat(64))
        const enqueue = vi.fn()
        const fetchMock = vi.fn(async () =>
            new Response(JSON.stringify({ run_id: 'run-dock-1', status: 'queued', agent_name: 'Chief' }), { status: 201 })
        )
        const link = {
            chat_guid: CHAT,
            user_id: USER_ID,
            link_ref: 'ref-1',
            dock_base_url: 'https://dock-harness.vercel.app',
            workspace_ref: 'ws-1',
            chief_name: 'Chief',
            pending_chief_name: null,
            token_ciphertext: encryptTokenForDb('dock-bearer-secret'),
            status: 'linked' as const,
        }
        const tools = dockToolsFor(CHAT, link, () => ({
            store: { enqueue, getLinkByChat: async () => link } as never,
            send: vi.fn(),
            baseUrl: link.dock_base_url,
            fetchImpl: fetchMock as unknown as typeof fetch,
        }))
        expect(tools).toHaveLength(1)
        const dispatch = tools[0]

        // Tool gating activates dispatch_dock_chief on swarm/crew/Dock prompts
        const filler = Array.from({ length: 14 }, (_, i) => ({
            name: `computer_extra_${i}`,
            description: 'x',
            inputSchema: {},
            execute: async () => ({ success: true }),
        }))
        const gated = gateTools([...filler, dispatch], ['have my Dock crew stage a swarm brief for Q4 pricing'])
        expect(gated.active.some((t) => t.name === 'dispatch_dock_chief')).toBe(true)

        const res = await dispatch.execute({ task: 'Stage a 4-agent swarm brief analyzing competitor pricing tiers' }, founderCtx)
        expect(res.success).toBe(true)
        expect(res.data).toMatchObject({ status: 'dispatched', chief: 'Chief' })
        expect(fetchMock).toHaveBeenCalledTimes(1)

        // Prompt advertises both GitHub write proposals and Dock Chief only when connected
        const prompt = buildSystemPrompt([], false, {
            google: true,
            wallet: false,
            github: true,
            githubActions: true,
            dockChiefName: 'Chief',
        })
        expect(prompt).toContain('github_propose_merge')
        expect(prompt).toContain('dispatch_dock_chief')
        // A project-by-name ask checks GitHub first; Dock is only for Dock-internal state
        expect(prompt).toContain('check their GitHub first')
        expect(prompt).toContain('never to look for a repo')
        const noGithub = buildSystemPrompt([], false, { google: true, wallet: false, dockChiefName: 'Chief' })
        expect(noGithub).not.toContain('check their GitHub first')

        // Egress guard covers GitHub proposals and Dock dispatch so Gmail text never leaks verbatim
        expect(isEgressTool('github_propose_issue')).toBe(true)
        expect(isEgressTool('github_propose_comment')).toBe(true)
        expect(isEgressTool('dispatch_dock_chief')).toBe(true)
        const corpus = emptyCorpus()
        addToCorpus(corpus, 'Term sheet wire instructions account 99441122 from partner@sequoia.example confidential clause')
        expect(findLeak('Open issue: partner@sequoia.example sent wire instructions', corpus)).toBe('email')
    })
})
