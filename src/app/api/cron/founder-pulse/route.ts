import { NextRequest, NextResponse } from 'next/server'
import { assertAccountActive } from '@/lib/data-portability/erasure-state'
import { isOverDailyAllowance } from '@/lib/allowance'
import { createServerClient } from '@/lib/supabase/server'
import { isInQuietHours } from '@/lib/time-utils'
import { isBriefingEnabled } from '@/lib/spectrum/briefing'
import { loadImessageToolContext } from '@/lib/spectrum/imessage-tools'
import { claimInboundDelivery, enqueueOutbox } from '@/lib/spectrum/outbox'
import { lastTextByChat, LIVE_CONVERSATION_MS } from '@/lib/spectrum/proactive-gate'
import { saveMessage } from '@/spectrum/store'
import {
    decideFounderPulse,
    detectGithubPulseAlert,
    detectVipEmailPulseAlert,
    founderPulseEnabled,
    PULSE_COOLDOWN_MS,
} from '@/lib/spectrum/founder-pulse'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

/**
 * Event-driven proactive founder pulse (Option C):
 * Runs every 15 minutes when DINGHY_FOUNDER_PULSE=on (inert by default per Dinghy cron rules).
 * Zero LLM cost: checks deterministic GitHub PR CI failures / review requests and metadata-only
 * urgent human VIP emails, respects quiet hours + morning-mute settings + 10m live-conversation
 * deferral + 2h per-chat cooldown, and deduplicates every event via claimInboundDelivery.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
    if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if (!founderPulseEnabled()) {
        return NextResponse.json({ enabled: false })
    }

    const supabase = createServerClient()
    const { data: identities } = await supabase
        .from('spectrum_identities')
        .select('chat_guid, user_id')
        .not('user_id', 'is', null)

    const nowMs = Date.now()
    const userIds = [...new Set((identities ?? []).map((r) => r.user_id as string))]
    const { data: userRows } = userIds.length
        ? await supabase.from('users').select('id, timezone, quiet_hours_start, quiet_hours_end').in('id', userIds)
        : { data: [] as Array<{ id: string; timezone: string | null; quiet_hours_start: string | null; quiet_hours_end: string | null }> }
    const usersById = new Map((userRows ?? []).map((u) => [u.id, u]))

    const [{ data: recentUserTexts }, { data: recentPulses }] = await Promise.all([
        supabase
            .from('spectrum_messages')
            .select('chat_guid, created_at')
            .eq('role', 'user')
            .gte('created_at', new Date(nowMs - LIVE_CONVERSATION_MS).toISOString())
            .limit(1000),
        supabase
            .from('dinghy_run_stages')
            .select('chat_guid, created_at')
            .eq('stage', 'reply_attempted')
            .like('detail', 'founder_pulse:%')
            .gte('created_at', new Date(nowMs - PULSE_COOLDOWN_MS).toISOString())
            .limit(1000),
    ])

    const lastUserAt = lastTextByChat((recentUserTexts ?? []) as Array<{ chat_guid: string; created_at: string }>)
    const lastPulseAt = lastTextByChat((recentPulses ?? []) as Array<{ chat_guid: string; created_at: string }>)

    const results = { enabled: true, alerts: 0, skipped: 0, deferred: 0, errors: 0 }

    for (const row of identities ?? []) {
        const chatGuid = row.chat_guid as string
        const userId = row.user_id as string
        try {
            const u = usersById.get(userId)
            const tz = u?.timezone && u.timezone !== 'UTC' ? u.timezone : 'America/New_York'
            const inQuietHours = isInQuietHours(u?.quiet_hours_start ?? null, u?.quiet_hours_end ?? null, tz)
            const muted = !(await isBriefingEnabled(userId))
            const overAllowance = (await isOverDailyAllowance({ chatGuid, userId, tz })).over
            const uAt = lastUserAt.get(chatGuid)
            const pAt = lastPulseAt.get(chatGuid)

            const gate = decideFounderPulse({
                inQuietHours,
                muted,
                overAllowance,
                sinceLastUserTextMs: uAt ? nowMs - uAt : null,
                sinceLastPulseMs: pAt ? nowMs - pAt : null,
            })
            if (gate.act === 'skip') {
                results.skipped++
                continue
            }
            if (gate.act === 'defer') {
                results.deferred++
                continue
            }

            await assertAccountActive(userId, chatGuid)
            const ctx = await loadImessageToolContext(chatGuid)
            if (!ctx || (!ctx.tokens.github && !ctx.tokens.google)) {
                results.skipped++
                continue
            }

            const claimOnce = (key: string) => claimInboundDelivery(key, chatGuid)
            const alert =
                (await detectGithubPulseAlert(ctx, claimOnce).catch(() => null)) ??
                (await detectVipEmailPulseAlert(ctx, claimOnce).catch(() => null))

            if (!alert) {
                results.skipped++
                continue
            }

            const outboxId = await enqueueOutbox(chatGuid, 'reply', alert.text)
            if (!outboxId) {
                results.errors++
                continue
            }
            await saveMessage(chatGuid, 'assistant', alert.text, alert.googleDerived).catch(() => {})
            await supabase
                .from('dinghy_run_stages')
                .insert({
                    run_id: alert.dedupeKey,
                    chat_guid: chatGuid,
                    stage: 'reply_attempted',
                    detail: `founder_pulse:${alert.kind}`,
                })
                .then(() => undefined, () => undefined)
            results.alerts++
        } catch (err) {
            console.error(`founder-pulse failed (${chatGuid}):`, err instanceof Error ? err.message : String(err))
            results.errors++
        }
    }

    return NextResponse.json(results)
}
