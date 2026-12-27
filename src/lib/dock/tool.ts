import type { Tool, ToolResult } from '@/lib/llm/types'
import { dockDepsViaOutbox } from './runtime'
import { queuedRunLine, submitChiefRun, type DockDeps } from './service'
import { supabaseDockStore, type DockLinkRow } from './store'

export async function loadLinkedDockForChat(chatGuid: string): Promise<DockLinkRow | null> {
    const link = await supabaseDockStore().getLinkByChat(chatGuid)
    if (!link || link.status !== 'linked') return null
    return link
}

export function dockToolsFor(
    chatGuid: string,
    link: DockLinkRow,
    depsFactory: () => DockDeps = dockDepsViaOutbox
): Tool[] {
    const chief = link.chief_name
    const dispatchTool: Tool = {
        name: 'dispatch_dock_chief',
        description:
            `Send a request to the user's paired Dock multi-agent workspace (Chief of Staff: ${chief}). ` +
            `Use when the user asks to have their Dock crew/agents research something, check workspace status, or stage a proposed multi-agent swarm brief (swarms stay proposed at $0.00 until the founder approves). ` +
            `${chief} runs asynchronously in Dock and sends updates or approval cards back to this iMessage chat. ` +
            `Not for finding or checking a repo, code project or site by name: use the GitHub tools for that. One call per request. This tool only hands work over; it does not return an answer, and a failed call is not retried by you.`,
        inputSchema: {
            type: 'object',
            properties: {
                task: {
                    type: 'string',
                    description: `Plain-language instructions for ${chief} (max 900 chars). Do not copy raw email passages or secrets.`,
                },
            },
            required: ['task'],
        },
        async execute(input: unknown): Promise<ToolResult> {
            const task = typeof (input as { task?: unknown } | null)?.task === 'string'
                ? ((input as { task: string }).task).trim()
                : ''
            if (!task) return { success: false, error: 'task is required' }
            try {
                const deps = depsFactory()
                const outcome = await submitChiefRun(deps, link, chatGuid, task)
                if (outcome.status === 'dispatched') {
                    // Keep the exact URL out of model-generated text. Notice failure must never retry an accepted run.
                    if (outcome.runLink) {
                        try { await deps.send(chatGuid, outcome.receipt) } catch { /* acceptance still stands */ }
                    }
                    return { success: true, data: {
                        status: 'dispatched',
                        ...(outcome.agentName ? { chief: outcome.agentName } : {}),
                        note: (outcome.runLink ? 'Accepted by Dock.' : outcome.receipt) +
                            ' Do not add a URL, claim completion or retry.',
                    } }
                }
                if (outcome.status === 'error' && outcome.kind === 'unconfirmed') {
                    return { success: false, error: outcome.error + ' Do not call dispatch_dock_chief again this turn.' }
                }
                if (outcome.status === 'queued_offline') {
                    return {
                        success: true,
                        data: {
                            status: 'queued_offline',
                            chief: outcome.agentName,
                            note: queuedRunLine,
                        },
                    }
                }
                if (outcome.kind === 'conflict') {
                    return { success: false, error: outcome.error + ' Do not call dispatch_dock_chief again this turn. Do not assume what is running.' }
                }
                // Say what actually happened and stop the retry loop: the same call fails the same way.
                const why = outcome.httpStatus ? ` (Dock answered ${outcome.httpStatus}${outcome.code ? ` ${outcome.code}` : ''})` : ''
                return {
                    success: false,
                    error:
                        `Dock refused the request${why}. Do not call dispatch_dock_chief again this turn: the same request fails the same way. ` +
                        `Tell the user plainly that Dock did not take it and nothing is running there, then answer with what you can do yourself right now ` +
                        `(for example GitHub or web lookups) or ask one specific question. Never say you are retrying or will keep trying.`,
                }
            } catch (err) {
                return { success: false, error: err instanceof Error ? err.message : String(err) }
            }
        },
    }
    return [dispatchTool]
}
