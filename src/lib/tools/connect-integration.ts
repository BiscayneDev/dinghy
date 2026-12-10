import type { Tool, ToolResult, UserContext } from '@/lib/llm/types'
import { createConnectLink, type ConnectProvider } from '@/spectrum/store'
import { queueLooseConnectLink } from '@/lib/tools/google-connect'
import { buildDockChatConnectLink } from '@/lib/dock/chat-connect'
import { loadLinkedDockForChat } from '@/lib/dock/tool'
import { listCapabilities } from '@/lib/capabilities/store'
import { createServerClient } from '@/lib/supabase/server'
import { mintVercelLink } from '@/lib/integrations/vercel'

export type FirstPartyService = 'dock' | 'google' | 'github' | 'paybox' | 'oura' | 'whoop' | 'vercel'

export function normalizeFirstPartyService(raw: unknown): FirstPartyService | null {
    if (typeof raw !== 'string') return null
    const s = raw.trim().toLowerCase()
    if (!s) return null
    if (s === 'dock' || s === 'dock.us' || s === 'app.dock.us' || s.includes('dock-harness') || s.includes('openshipyard')) {
        return 'dock'
    }
    if (s === 'google' || s === 'gmail' || s === 'gcal' || s === 'google calendar' || s === 'calendar') {
        return 'google'
    }
    if (s === 'github' || s === 'github.com' || s === 'git hub') {
        return 'github'
    }
    if (s === 'paybox' || s === 'wallet' || s === 'crypto wallet' || s === 'usdc') {
        return 'paybox'
    }
    if (s === 'oura' || s === 'oura ring' || s.includes('ouraring')) {
        return 'oura'
    }
    if (s === 'whoop' || s.includes('whoop.com')) {
        return 'whoop'
    }
    if (s === 'vercel' || s === 'vercel.com' || s.includes('vercel token')) {
        return 'vercel'
    }
    return null
}

/**
 * Returns the canonical first-party service if a `browser_connect` site string actually names
 * one of Dinghy's native 1-tap integrations (preventing `app.dock.us` or password-browser fallbacks).
 */
export function detectFirstPartyBrowserTarget(rawSite: string): FirstPartyService | null {
    const cleaned = rawSite
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/^www\./, '')
        .split('/')[0]
    if (!cleaned) return null
    if (
        cleaned === 'dock' ||
        cleaned === 'dock.us' ||
        cleaned === 'app.dock.us' ||
        cleaned === 'dock-harness.vercel.app' ||
        cleaned === 'openshipyard.xyz'
    ) {
        return 'dock'
    }
    if (cleaned === 'github' || cleaned === 'github.com') return 'github'
    if (cleaned === 'google' || cleaned === 'google.com' || cleaned === 'gmail' || cleaned === 'mail.google.com' || cleaned === 'calendar.google.com') {
        return 'google'
    }
    if (cleaned === 'vercel.com' || cleaned === 'vercel') return 'vercel'
    if (cleaned === 'paybox' || cleaned === 'paybox.sh' || cleaned.endsWith('.paybox.sh')) return 'paybox'
    if (cleaned === 'oura' || cleaned === 'ouraring.com' || cleaned.endsWith('.ouraring.com')) return 'oura'
    if (cleaned === 'whoop' || cleaned === 'whoop.com' || cleaned.endsWith('.whoop.com')) return 'whoop'
    return null
}

export const connectIntegration: Tool = {
    name: 'connect_integration',
    description:
        'Send the user a one-tap connect link for any first-party Dinghy integration: Dock (their multi-agent founder workspace at dock-harness.vercel.app — NEVER ask for a workspace URL and NEVER use dock.us), Google (Gmail + Calendar), GitHub, PayBox (crypto wallet), Oura, WHOOP, or Vercel (read-only projects and deploys; the link opens a page to paste a Vercel token). The link goes out as its own rich-preview bubble right after your reply, so do not paste the URL.',
    inputSchema: {
        type: 'object',
        properties: {
            service: {
                type: 'string',
                enum: ['dock', 'google', 'github', 'paybox', 'oura', 'whoop', 'vercel'],
                description: 'Which integration to connect: dock, google, github, paybox, oura, whoop, or vercel.',
            },
        },
        required: ['service'],
    },
    async execute(input: unknown, ctx: UserContext): Promise<ToolResult> {
        if (!ctx.chatGuid || !ctx.userId) {
            return { success: false, error: 'connect links only work in a bound iMessage chat' }
        }
        const service = normalizeFirstPartyService((input as { service?: unknown } | null)?.service)
        if (!service) {
            return {
                success: false,
                error: 'Unknown integration. Supported services: dock, google, github, paybox, oura, whoop, vercel.',
            }
        }

        try {
            if (service === 'dock') {
                const existing = await loadLinkedDockForChat(ctx.chatGuid).catch(() => null)
                const link = buildDockChatConnectLink({
                    chatGuid: ctx.chatGuid,
                    userId: ctx.userId,
                })
                queueLooseConnectLink(ctx.chatGuid, link)
                return {
                    success: true,
                    data: {
                        service: 'dock',
                        already_connected: Boolean(existing),
                        current_chief: existing?.chief_name ?? null,
                        status: 'link_sent_after_your_reply',
                        instruction: existing
                            ? `Dock is already paired (Chief of Staff: ${existing.chief_name}), and a fresh one-tap reconnect link will arrive right after your reply in case they want to switch or refresh it. Say so in one short line. Do not include the URL.`
                            : 'The one-tap Dock connect link arrives as its own message right after your reply. Tell them in one short line to tap it and click "Connect to Dinghy" in Dock — no workspace URL or manual pairing code needed. Do not include the URL.',
                    },
                }
            }

            if (service === 'vercel') {
                queueLooseConnectLink(ctx.chatGuid, mintVercelLink(ctx.userId, ctx.chatGuid))
                return {
                    success: true,
                    data: {
                        service: 'vercel',
                        status: 'link_sent_after_your_reply',
                        instruction: 'The Vercel connect link arrives as its own message right after your reply. Say so in one short line: they open it, paste a Vercel access token (Account Settings, Tokens), and Dinghy can then read their projects and deployments, read-only. Never ask them to send the token in chat. Do not include the URL.',
                    },
                }
            }

            const provider: ConnectProvider = service
            const link = await createConnectLink(ctx.chatGuid, `connect ${service}`, provider)
            queueLooseConnectLink(ctx.chatGuid, link)

            const labelMap: Record<ConnectProvider, string> = {
                google: 'Google (Gmail and Calendar)',
                github: 'GitHub',
                paybox: 'PayBox wallet',
                oura: 'Oura',
                whoop: 'WHOOP',
            }
            return {
                success: true,
                data: {
                    service,
                    status: 'link_sent_after_your_reply',
                    instruction: `The one-tap ${labelMap[provider]} link arrives as its own message right after your reply. Say so in one short line (tap it and approve). Do not include the URL.`,
                },
            }
        } catch (err) {
            return { success: false, error: err instanceof Error ? err.message : String(err) }
        }
    },
}

export const connectionStatusTool: Tool = {
    name: 'connection_status',
    description:
        'Check live connection status for Dock (Chief of Staff multi-agent workspace), Google (Gmail + Calendar), GitHub, PayBox wallet, Oura, WHOOP, Vercel, and saved browser logins. Call this before answering "is X connected?" or "what do we have connected?".',
    inputSchema: {
        type: 'object',
        properties: {},
    },
    async execute(_input: unknown, ctx: UserContext): Promise<ToolResult> {
        if (!ctx.chatGuid || !ctx.userId) {
            return { success: false, error: 'only available to bound users' }
        }
        try {
            const supabase = createServerClient()
            const [dockLink, tokenRes, browserRows] = await Promise.all([
                loadLinkedDockForChat(ctx.chatGuid).catch(() => null),
                supabase
                    .from('oauth_tokens')
                    .select('provider, provider_account_email')
                    .eq('user_id', ctx.userId),
                listCapabilities(ctx.userId, 'browser_session').catch(() => []),
            ])

            const rows = (tokenRes.data ?? []) as Array<{
                provider: string
                provider_account_email: string | null
            }>
            const googleEmails = rows
                .filter((r) => r.provider === 'google' || r.provider.startsWith('google:'))
                .map((r) => r.provider_account_email)
                .filter((e): e is string => Boolean(e))

            const hasProvider = (p: string) => rows.some((r) => r.provider === p)

            return {
                success: true,
                data: {
                    dock: dockLink
                        ? { connected: true, chief_of_staff: dockLink.chief_name }
                        : {
                              connected: false,
                              how_to_connect: 'Call connect_integration with service="dock" to send a one-tap connect link (no workspace URL needed).',
                          },
                    google: {
                        connected: googleEmails.length > 0 || rows.some((r) => r.provider.startsWith('google')),
                        accounts: googleEmails,
                    },
                    github: { connected: hasProvider('github') },
                    paybox: { connected: hasProvider('paybox') },
                    oura: { connected: hasProvider('oura') },
                    whoop: { connected: hasProvider('whoop') },
                    vercel: { connected: hasProvider('vercel') },
                    browser_sessions: browserRows.map((b) => b.label),
                },
            }
        } catch (err) {
            return { success: false, error: err instanceof Error ? err.message : String(err) }
        }
    },
}
