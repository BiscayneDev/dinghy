import type { Tool, UserContext } from '@/lib/llm/types'
import type { PromptCapabilities } from './dinghy'
import { IMESSAGE_READ_TOOLS, IMESSAGE_GITHUB_TOOLS, IMESSAGE_HEALTH_TOOLS } from './imessage-tools'
import { supabaseDockStore } from '@/lib/dock/store'
import type { CardWeather } from '@/lib/weather/brief-weather'

export interface DockBriefSummary {
    chiefName: string
    pendingApprovals: Array<{ label: string; action: string }>
}

/**
 * Load any pending Dock approvals waiting on the founder's yes/no for this chat.
 * Best-effort and read-only: never blocks or throws into the morning brief.
 */
export async function loadFounderDockBrief(chatGuid: string, nowMs = Date.now()): Promise<DockBriefSummary | null> {
    try {
        const store = supabaseDockStore()
        const link = await store.getLinkByChat(chatGuid)
        if (!link || link.status !== 'linked') return null
        const rows = await store.listApprovals(chatGuid)
        const pendingApprovals = rows
            .filter((r) => r.status === 'pending' && Date.parse(r.expires_at) > nowMs)
            .slice(0, 3)
            .map((r) => ({ label: r.label, action: r.action }))
        return { chiefName: link.chief_name, pendingApprovals }
    } catch {
        return null
    }
}

export function buildFounderBriefConfig(opts: {
    ctx: UserContext
    today: string
    isOwner: boolean
    waitlistCount: number | null
    weather: CardWeather | null
    dock: DockBriefSummary | null
    briefJsonSpec: string
}): {
    ask: string
    tools: Tool[]
    capabilities: PromptCapabilities
} {
    const hasGithub = Boolean(opts.ctx.tokens.github)
    const hasHealth = Boolean(opts.ctx.tokens.oura || opts.ctx.tokens.whoop)

    const tools: Tool[] = [
        ...(IMESSAGE_READ_TOOLS ?? []),
        ...(hasGithub ? IMESSAGE_GITHUB_TOOLS ?? [] : []),
        ...(hasHealth ? IMESSAGE_HEALTH_TOOLS ?? [] : []),
    ]

    const capabilities: PromptCapabilities = {
        google: true,
        wallet: false,
        googleReadOnly: true,
        googleConnect: false,
        ...(hasGithub ? { github: true } : {}),
        ...(hasHealth ? { health: true } : {}),
    }

    const parts: string[] = [
        `Founder morning briefing for ${opts.today}. Use your tools: today's calendar and unread email (count + the 1-3 VIP/founder threads that actually need a reply or decision)`,
    ]
    if (hasGithub) {
        parts.push(', plus unread GitHub notifications or open PRs needing review/CI attention (surface top items in "worth" with tag "pr" or "ci")')
    }
    if (hasHealth) {
        parts.push(', plus last night sleep/readiness from their wearable (weave one crisp readiness cue into the opener or text)')
    }
    if (opts.dock && opts.dock.pendingApprovals.length > 0) {
        const items = opts.dock.pendingApprovals.map((a) => `${a.label} (${a.action})`).join('; ')
        parts.push(`, and include this paired Dock note from ${opts.dock.chiefName}: ${opts.dock.pendingApprovals.length} pending approval(s) waiting on yes/no: ${items} (tag "dock")`)
    }
    if (opts.isOwner && opts.waitlistCount !== null) {
        parts.push(`, and this product note: the Dinghy waitlist is at ${opts.waitlistCount} signups`)
    }
    if (opts.weather) {
        parts.push(
            `. Weather is already on the card (${opts.weather.temp}°F, ${opts.weather.sky} in ${opts.weather.place}, high ${opts.weather.high}, ${opts.weather.rain ?? 0}% rain), so don't repeat numbers; the opener can nod to the sky`
        )
    }

    const ask = parts.join('') + '. ' + opts.briefJsonSpec
    return { ask, tools, capabilities }
}
