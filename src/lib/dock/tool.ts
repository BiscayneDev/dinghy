import type { Tool, ToolResult } from '@/lib/llm/types'
import { dockDepsViaOutbox } from './runtime'
import { submitChiefRun, type DockDeps } from './service'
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
                const outcome = await submitChiefRun(depsFactory(), link, chatGuid, task)
                if (outcome.status === 'receipt') {
                    return outcome.verified
                        ? { success: true, data: { status: 'accepted', note: 'Dock accepted the request. Check Dock for the outcome.' } }
                        : { success: false, error: 'Confirmation unavailable. Check Dock before reissuing. Do not retry this turn.' }
                }
                if (outcome.status === 'dispatched') {
                    return {
                        success: true,
                        data: {
                            status: 'dispatched',
                            chief: outcome.agentName,
                            note: `Dispatched to ${outcome.agentName} in Dock. ${outcome.agentName} will post updates back into this iMessage thread.`,
                        },
                    }
                }
                if (outcome.status === 'queued_offline') {
                    return {
                        success: true,
                        data: {
                            status: 'queued_offline',
                            chief: outcome.agentName,
                            note: `Dock is temporarily unreachable; queued for ${outcome.agentName} and will send automatically when Dock answers.`,
                        },
                    }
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
