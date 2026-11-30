import { createHash } from 'node:crypto'
import { google } from 'googleapis'
import { getAuthedClient } from '@/lib/integrations/google'
import { getOctokitClient } from '@/lib/integrations/github'
import type { UserContext } from '@/lib/llm/types'
import { LIVE_CONVERSATION_MS } from './proactive-gate'

export const FOUNDER_PULSE_FLAG = 'DINGHY_FOUNDER_PULSE'
/** Minimum cooldown between proactive pulse alerts on the same chat (2 hours). */
export const PULSE_COOLDOWN_MS = 2 * 60 * 60 * 1000

export function founderPulseEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
    return (env[FOUNDER_PULSE_FLAG] ?? '').toLowerCase() === 'on'
}

export interface PulseGateInput {
    inQuietHours: boolean
    muted: boolean
    overAllowance: boolean
    sinceLastUserTextMs: number | null
    sinceLastPulseMs: number | null
}

export type PulseGateDecision =
    | { act: 'now' }
    | { act: 'skip'; reason: 'quiet_hours' | 'muted' | 'allowance' | 'cooldown' }
    | { act: 'defer'; reason: 'live_conversation' }

export function decideFounderPulse(input: PulseGateInput): PulseGateDecision {
    if (input.muted) return { act: 'skip', reason: 'muted' }
    if (input.inQuietHours) return { act: 'skip', reason: 'quiet_hours' }
    if (input.overAllowance) return { act: 'skip', reason: 'allowance' }
    if (input.sinceLastPulseMs !== null && input.sinceLastPulseMs < PULSE_COOLDOWN_MS) {
        return { act: 'skip', reason: 'cooldown' }
    }
    if (input.sinceLastUserTextMs !== null && input.sinceLastUserTextMs < LIVE_CONVERSATION_MS) {
        return { act: 'defer', reason: 'live_conversation' }
    }
    return { act: 'now' }
}

export interface FounderPulseAlert {
    dedupeKey: string
    kind: 'github_ci_failing' | 'github_review_requested' | 'vip_email'
    text: string
    googleDerived: boolean
}

function pulseHash(raw: string): string {
    return createHash('sha256').update(raw, 'utf8').digest('hex').slice(0, 32)
}

/**
 * Inspect unread GitHub PR notifications for high-signal founder events:
 *   1. CI check failures on an open PR (`reason === 'ci_activity'` or failing check-runs on an authored PR)
 *   2. Direct review requests (`reason === 'review_requested'`)
 * Read-only, deterministic (zero LLM cost), and returns at most 1 highest-priority alert.
 */
export async function detectGithubPulseAlert(
    ctx: UserContext,
    claimOnce: (dedupeKey: string) => Promise<boolean>
): Promise<FounderPulseAlert | null> {
    if (!ctx.tokens.github) return null
    const octokit = getOctokitClient(ctx.tokens.github)
    const { data: notifications } = await octokit.activity.listNotificationsForAuthenticatedUser({
        all: false,
        per_page: 15,
    })

    for (const n of notifications) {
        if (n.subject.type !== 'PullRequest') continue
        const prMatch = (n.subject.url ?? '').match(/\/pulls\/(\d+)$/)
        const prNumber = prMatch ? Number(prMatch[1]) : null
        const repoFull = n.repository.full_name
        const [owner, repo] = repoFull.split('/')
        if (!owner || !repo || !prNumber) continue

        if (n.reason === 'ci_activity' || n.reason === 'author') {
            const pr = await octokit.pulls.get({ owner, repo, pull_number: prNumber }).catch(() => null)
            if (!pr || pr.data.state !== 'open') continue
            const checks = await octokit.checks
                .listForRef({ owner, repo, ref: pr.data.head.sha, per_page: 30 })
                .catch(() => null)
            const failing = (checks?.data.check_runs ?? []).filter(
                (c) => c.status === 'completed' && c.conclusion && !['success', 'neutral', 'skipped'].includes(c.conclusion)
            )
            if (failing.length > 0) {
                const key = `pulse:gh:ci:${pulseHash(`${repoFull}#${prNumber}:${pr.data.head.sha}`)}`
                if (await claimOnce(key)) {
                    const names = failing.slice(0, 2).map((c) => c.name).join(', ')
                    return {
                        dedupeKey: key,
                        kind: 'github_ci_failing',
                        text: `Heads up: CI failed on ${repoFull}#${prNumber} (${pr.data.title}) — ${names}. Reply if you want the failing check details.`,
                        googleDerived: false,
                    }
                }
            }
        }

        if (n.reason === 'review_requested') {
            const key = `pulse:gh:rev:${pulseHash(`${repoFull}#${prNumber}:${n.updated_at}`)}`
            if (await claimOnce(key)) {
                return {
                    dedupeKey: key,
                    kind: 'github_review_requested',
                    text: `Review requested on ${repoFull}#${prNumber}: ${n.subject.title}. Text "check ${repoFull}#${prNumber}" if you want the diff summary and CI status.`,
                    googleDerived: false,
                }
            }
        }
    }

    return null
}

const AUTOMATED_SENDER = /\b(no-?reply|noreply|notifications?|alerts?|newsletter|digest|marketing|receipts?|billing|support@|calendar-notification)\b/i

/**
 * Inspect recent unread primary/important Gmail headers (Metadata only — never message bodies,
 * zero LLM calls) for direct human messages that arrived in the last hour.
 */
export async function detectVipEmailPulseAlert(
    ctx: UserContext,
    claimOnce: (dedupeKey: string) => Promise<boolean>
): Promise<FounderPulseAlert | null> {
    if (!ctx.tokens.google) return null
    const auth = await getAuthedClient(ctx.tokens.google, ctx.userId)
    const gmail = google.gmail({ version: 'v1', auth })
    const list = await gmail.users.messages.list({
        userId: 'me',
        q: 'is:unread is:important newer_than:1h -category:promotions -category:social -category:updates -category:forums',
        maxResults: 5,
    })

    for (const item of list.data.messages ?? []) {
        if (!item.id) continue
        const msg = await gmail.users.messages
            .get({
                userId: 'me',
                id: item.id,
                format: 'metadata',
                metadataHeaders: ['From', 'Subject', 'Auto-Submitted', 'List-Unsubscribe'],
            })
            .catch(() => null)
        if (!msg) continue
        const headers = msg.data.payload?.headers ?? []
        const header = (name: string) => headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value?.trim() ?? ''
        const from = header('From')
        const subject = header('Subject')
        const autoSubmitted = header('Auto-Submitted')
        const listUnsub = header('List-Unsubscribe')

        if (!from || !subject) continue
        if (listUnsub || (autoSubmitted && autoSubmitted.toLowerCase() !== 'no') || AUTOMATED_SENDER.test(from)) continue

        const key = `pulse:mail:${pulseHash(`${ctx.userId}:${item.id}`)}`
        if (await claimOnce(key)) {
            const cleanSender = from.replace(/<[^>]+>/g, '').replace(/"/g, '').trim() || from
            return {
                dedupeKey: key,
                kind: 'vip_email',
                text: `Important email from ${cleanSender}: "${subject.slice(0, 90)}". Reply if you want me to read it or draft a response.`,
                googleDerived: true,
            }
        }
    }

    return null
}
