/**
 * iMessage action tools (migration 023 + 060 + 079).
 *
 * Calendar changes that only touch the user's own calendar (no attendees) run
 * straight through. Anything that acts AS the user toward other people or
 * mutates external state (sending an email, replying, sending/updating/cancelling
 * calendar invites, opening/commenting/merging on GitHub) is only PROPOSED by
 * the model: the proposal is stored, the server texts the exact draft, and it
 * runs only when the user's next message is a clear yes.
 */

import { renderWorkflowDraft, validateWorkflow } from '@/lib/workflows/model'
import { createServerClient } from '@/lib/supabase/server'
import type { Tool, ToolResult, UserContext } from '@/lib/llm/types'
import { gmailSend, gmailReply } from '@/lib/tools/gmail'
import { gcalCreateEvent, gcalUpdateEvent, gcalFindFreeTime, gcalGetEvent } from '@/lib/tools/gcal'
import { githubCreateIssue, githubCommentIssueOrPr, githubMergePr } from '@/lib/tools/github'
import { googleAccountsOf, multiAccount, resolveAccount, withAccount, type GoogleAccount } from '@/lib/integrations/google-accounts'

export type PendingKind =
    | 'gmail_send'
    | 'gmail_reply'
    | 'gcal_create_invite'
    | 'gcal_update_event'
    | 'gcal_cancel_event'
    | 'github_create_issue'
    | 'github_comment'
    | 'github_merge_pr'
    | 'computer_browse'
    | 'google_disconnect'
    | 'workflow_save'

const FOUNDER_ENVELOPE_KINDS = new Set<PendingKind>([
    'gcal_update_event',
    'gcal_cancel_event',
    'github_create_issue',
    'github_comment',
    'github_merge_pr',
])

const GITHUB_KINDS = new Set<PendingKind>(['github_create_issue', 'github_comment', 'github_merge_pr'])
const GOOGLE_KINDS = new Set<PendingKind>(['gmail_send', 'gmail_reply', 'gcal_create_invite', 'gcal_update_event', 'gcal_cancel_event', 'google_disconnect'])

export interface Proposal {
    id: string
    kind: PendingKind
    payload: Record<string, unknown>
}

const CONFIRM_YES = /^\s*(y|ya|yes|yep|yeah|yup|sure|ok|okay|send|send it|do it|go|go ahead|confirm|confirmed|👍)\s*[.!]*\s*$/i
const CONFIRM_NO = /^\s*(n|no|nope|nah|cancel|stop|don'?t|do not|never ?mind|nvm|scrap it|👎)\s*[.!]*\s*$/i

export function parseConfirmation(text: string): 'yes' | 'no' | null {
    if (CONFIRM_YES.test(text)) return 'yes'
    if (CONFIRM_NO.test(text)) return 'no'
    return null
}

/** A second confirmation must not recreate the action that just finished. */
export function isRepeatedActionConfirmation(text: string, lastAssistant: string | null): boolean {
    if (parseConfirmation(text) === null || !lastAssistant) return false
    return (
        lastAssistant === 'Reply sent.' ||
        lastAssistant === 'Event created and invites sent.' ||
        lastAssistant === 'Event updated.' ||
        lastAssistant === 'Event cancelled.' ||
        /^Sent to \S+\.$/.test(lastAssistant) ||
        /^Opened [\w.-]+\/[\w.-]+#\d+/.test(lastAssistant) ||
        /^Comment posted on [\w.-]+\/[\w.-]+#\d+/.test(lastAssistant) ||
        /^Merged [\w.-]+\/[\w.-]+#\d+/.test(lastAssistant)
    )
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v))

const ACCOUNT_INPUT = {
    type: 'string',
    description: 'Which Google account to act from (email address or part of it). Omit for the primary.',
}

/**
 * The account a draft will act from. With one account there is nothing to
 * pick (null, payload unchanged). With several: the named one, else the
 * primary for new mail/events, else (replies) an error asking which.
 */
export function draftAccount(
    ctx: UserContext,
    named: unknown,
    fallback: 'primary' | 'required'
): { account: GoogleAccount | null; error?: string } {
    const accounts = googleAccountsOf(ctx)
    if (accounts.length <= 1) return { account: null }
    const list = accounts.map((a) => a.email).join(', ')
    const picked = resolveAccount(accounts, named)
    if (picked === 'ambiguous') return { account: null, error: `"${str(named)}" matches more than one account: ${list}` }
    if (picked) return { account: picked }
    if (named) return { account: null, error: `no connected account matches "${str(named)}". connected: ${list}` }
    if (fallback === 'primary') return { account: accounts[0] }
    return { account: null, error: `several accounts are connected (${list}); pass account = the one the thread came from (search/read results name it)` }
}

function withAccountInput(schema: Tool['inputSchema']): Tool['inputSchema'] {
    const props = ((schema as { properties?: Record<string, unknown> } | undefined)?.properties ?? {}) as Record<string, unknown>
    return { ...schema, properties: { ...props, account: ACCOUNT_INPUT } }
}

const fromLine = (x: Record<string, unknown>): string => (x.account ? `From: ${str(x.account)}\n` : '')

/** The exact draft the user confirms, rendered by the server (not the model). */
export function renderProposal(p: Proposal): string {
    const x = p.payload
    if (p.kind === 'gmail_send') {
        return `Send this email?\n\n${fromLine(x)}To: ${str(x.to)}\nSubject: ${str(x.subject)}\n\n${str(x.body)}\n\nReply Y to send, N to cancel.`
    }
    if (p.kind === 'gmail_reply') {
        return `Send this reply${x.replyToFrom ? ` to ${str(x.replyToFrom)}` : ''}?\n\n${x.account ? `From: ${str(x.account)}\n\n` : ''}${str(x.body)}\n\nReply Y to send, N to cancel.`
    }
    if (p.kind === 'google_disconnect') {
        return `Disconnect ${str(x.account)} from Dinghy?\n\nI'll stop reading its email and calendar. You can connect it again any time.\n\nReply Y to disconnect, N to cancel.`
    }
    if (p.kind === 'workflow_save') {
        const def = { name: str(x.name), steps: Array.isArray(x.steps) ? (x.steps as unknown[]).map(str) : [], needs: Array.isArray(x.needs) ? (x.needs as unknown[]).map(str) : [] }
        return renderWorkflowDraft(def, x.replacing === true)
    }
    if (p.kind === 'computer_browse' && x.site) {
        return `Use your logged-in ${str(x.site)} session for this?\n\n${str(x.task)}\n\nRead-only: I can look at pages but not change anything, and I can only reach ${str(x.site)}.\n\nReply Y to run it, N to cancel.`
    }
    if (p.kind === 'computer_browse') {
        const domains = (Array.isArray(x.urls) ? (x.urls as string[]) : []).join(', ')
        return `Browse${domains ? ` ${domains}` : ''} for you while logged in?\n\n${str(x.task)}\n\nReply Y to run it, N to cancel.`
    }
    if (p.kind === 'gcal_update_event') {
        const lines = [
            x.account ? `On: ${str(x.account)}` : '',
            x.summary ? `Title: ${str(x.summary)}` : `Event ID: ${str(x.eventId)}`,
            x.start || x.end ? `New time: ${str(x.start) || 'unchanged'} to ${str(x.end) || 'unchanged'}` : '',
            x.location ? `Location: ${str(x.location)}` : '',
            x.notifyAttendees ? 'Notifies attendees on save.' : '',
        ].filter(Boolean)
        return `Update this calendar event?\n\n${lines.join('\n')}\n\nReply Y to update, N to cancel.`
    }
    if (p.kind === 'gcal_cancel_event') {
        const lines = [
            x.account ? `On: ${str(x.account)}` : '',
            x.summary ? `Event: ${str(x.summary)}` : `Event ID: ${str(x.eventId)}`,
            x.when ? `When: ${str(x.when)}` : '',
            x.notifyAttendees ? 'Sends cancellation updates to attendees.' : '',
        ].filter(Boolean)
        return `Cancel this calendar event?\n\n${lines.join('\n')}\n\nReply Y to cancel the event, N to keep it.`
    }
    if (p.kind === 'github_create_issue') {
        const labels = Array.isArray(x.labels) && x.labels.length > 0 ? `\nLabels: ${(x.labels as string[]).join(', ')}` : ''
        const body = str(x.body) ? `\n\n${str(x.body).slice(0, 600)}` : ''
        return `Open this GitHub issue in ${str(x.owner)}/${str(x.repo)}?\n\nTitle: ${str(x.title)}${labels}${body}\n\nReply Y to open, N to cancel.`
    }
    if (p.kind === 'github_comment') {
        return `Post this GitHub comment on ${str(x.owner)}/${str(x.repo)}#${num(x.issueNumber)}?\n\n${str(x.body).slice(0, 600)}\n\nReply Y to post, N to cancel.`
    }
    if (p.kind === 'github_merge_pr') {
        const method = str(x.mergeMethod) || 'squash'
        const title = str(x.title) ? `\n${str(x.title)}` : ''
        return `Merge pull request ${str(x.owner)}/${str(x.repo)}#${num(x.prNumber)} (${method})?${title}\n\nReply Y to merge, N to cancel.`
    }
    const attendees = Array.isArray(x.attendees) ? (x.attendees as string[]).join(', ') : ''
    return `Create this event and send invites?\n\n${x.account ? `On: ${str(x.account)}\n` : ''}${str(x.summary)}\n${str(x.start)} to ${str(x.end)}${x.location ? `\n${str(x.location)}` : ''}\nInvites: ${attendees}\n\nReply Y to send, N to cancel.`
}

async function storeProposal(chatGuid: string, ctx: UserContext, kind: PendingKind, payload: Record<string, unknown>): Promise<string> {
    const supabase = createServerClient()
    const first = await supabase.rpc('create_pending_action', {
        p_chat_guid: chatGuid,
        p_user_id: ctx.userId,
        p_kind: kind,
        p_payload: payload,
    })
    if (!first.error) return first.data as string

    // Schema resilience: if migration 079 has not yet been applied on a DB still
    // carrying 060's kind CHECK constraint, envelope founder kinds over workflow_save
    // with an explicit internal discriminant so confirm-with-Y works uninterrupted.
    const isKindConstraint =
        FOUNDER_ENVELOPE_KINDS.has(kind) &&
        (first.error.code === '23514' || first.error.message.includes('dinghy_pending_actions_kind_check'))
    if (isKindConstraint) {
        const fallback = await supabase.rpc('create_pending_action', {
            p_chat_guid: chatGuid,
            p_user_id: ctx.userId,
            p_kind: 'workflow_save',
            p_payload: { ...payload, __founderActionKind: kind },
        })
        if (!fallback.error) return fallback.data as string
        throw new Error(`could not store the draft: ${fallback.error.message}`)
    }

    throw new Error(`could not store the draft: ${first.error.message}`)
}

const LOOSE_TTL_MS = 2 * 60 * 1000
const looseProposals = new Map<string, { proposal: Proposal; at: number }>()
export function takeLooseProposal(chatGuid: string): Proposal | null {
    const entry = looseProposals.get(chatGuid)
    looseProposals.delete(chatGuid)
    if (!entry || Date.now() - entry.at > LOOSE_TTL_MS) return null
    return entry.proposal
}

export async function proposeLoose(
    chatGuid: string,
    ctx: UserContext,
    kind: PendingKind,
    payload: Record<string, unknown>
): Promise<ToolResult> {
    try {
        const id = await storeProposal(chatGuid, ctx, kind, payload)
        const now = Date.now()
        for (const [k, v] of looseProposals) if (now - v.at > LOOSE_TTL_MS) looseProposals.delete(k)
        looseProposals.set(chatGuid, { proposal: { id, kind, payload }, at: now })
        return PROPOSED
    } catch (err) {
        return { success: false, error: err instanceof Error ? err.message : String(err) }
    }
}

const PROPOSED: ToolResult = {
    success: true,
    data: {
        status: 'awaiting_user_confirmation',
        note: 'NOT executed yet. The exact draft is shown to the user right after your reply and runs only if they answer y. Reply with one short line (e.g. "here\'s the draft"); do not repeat the draft or say it already ran.',
    },
}

export interface ActionToolset {
    tools: Tool[]
    /** The proposal made during this turn, if any (the last one wins). */
    proposal(): Proposal | null
}

/** Approval-gated GitHub write actions bound to one chat (only when GitHub is connected). */
export function githubActionToolsFor(chatGuid: string): ActionToolset {
    let last: Proposal | null = null
    const propose = async (ctx: UserContext, kind: PendingKind, payload: Record<string, unknown>): Promise<ToolResult> => {
        if (!ctx.tokens.github) return { success: false, error: 'GitHub integration not connected' }
        try {
            const id = await storeProposal(chatGuid, ctx, kind, payload)
            last = { id, kind, payload }
            return PROPOSED
        } catch (err) {
            return { success: false, error: err instanceof Error ? err.message : String(err) }
        }
    }

    const proposeIssue: Tool = {
        name: 'github_propose_issue',
        description:
            'Stage a new GitHub issue for the user to confirm with y. Does not open the issue until they reply y.',
        inputSchema: githubCreateIssue.inputSchema,
        execute: (input, ctx) => {
            const i = (input ?? {}) as Record<string, unknown>
            const owner = str(i.owner).trim()
            const repo = str(i.repo).trim()
            const title = str(i.title).trim()
            if (!owner || !repo || !title) return Promise.resolve({ success: false, error: 'owner, repo and title are required' })
            const labels = Array.isArray(i.labels) ? (i.labels as unknown[]).filter((l): l is string => typeof l === 'string' && Boolean(l.trim())) : undefined
            const assignees = Array.isArray(i.assignees) ? (i.assignees as unknown[]).filter((a): a is string => typeof a === 'string' && Boolean(a.trim())) : undefined
            return propose(ctx, 'github_create_issue', {
                owner,
                repo,
                title,
                ...(str(i.body) ? { body: str(i.body) } : {}),
                ...(labels?.length ? { labels } : {}),
                ...(assignees?.length ? { assignees } : {}),
            })
        },
    }

    const proposeComment: Tool = {
        name: 'github_propose_comment',
        description:
            'Stage a comment on a GitHub issue or pull request for the user to confirm with y. Does not post until they reply y.',
        inputSchema: githubCommentIssueOrPr.inputSchema,
        execute: (input, ctx) => {
            const i = (input ?? {}) as Record<string, unknown>
            const owner = str(i.owner).trim()
            const repo = str(i.repo).trim()
            const issueNumber = num(i.issueNumber)
            const body = str(i.body).trim()
            if (!owner || !repo || !Number.isInteger(issueNumber) || issueNumber <= 0 || !body) {
                return Promise.resolve({ success: false, error: 'owner, repo, issueNumber and body are required' })
            }
            return propose(ctx, 'github_comment', { owner, repo, issueNumber, body })
        },
    }

    const proposeMerge: Tool = {
        name: 'github_propose_merge',
        description:
            'Stage merging an open GitHub pull request for the user to confirm with y. Check github_get_pr_checks first when unsure about CI. Does not merge until they reply y.',
        inputSchema: {
            type: 'object',
            properties: {
                ...(githubMergePr.inputSchema.properties as Record<string, unknown>),
                title: { type: 'string', description: 'PR title shown in the confirmation preview' },
            },
            required: ['owner', 'repo', 'prNumber'],
        },
        execute: (input, ctx) => {
            const i = (input ?? {}) as Record<string, unknown>
            const owner = str(i.owner).trim()
            const repo = str(i.repo).trim()
            const prNumber = num(i.prNumber)
            if (!owner || !repo || !Number.isInteger(prNumber) || prNumber <= 0) {
                return Promise.resolve({ success: false, error: 'owner, repo and prNumber are required' })
            }
            const mergeMethod = ['squash', 'merge', 'rebase'].includes(str(i.mergeMethod)) ? str(i.mergeMethod) : 'squash'
            return propose(ctx, 'github_merge_pr', {
                owner,
                repo,
                prNumber,
                mergeMethod,
                ...(str(i.title) ? { title: str(i.title) } : {}),
                ...(str(i.commitTitle) ? { commitTitle: str(i.commitTitle) } : {}),
            })
        },
    }

    return {
        tools: [proposeIssue, proposeComment, proposeMerge],
        proposal: () => last,
    }
}

/** Action tools bound to one chat. Add alongside the read tools when Google is connected. */
export function actionToolsFor(chatGuid: string): ActionToolset {
    let last: Proposal | null = null
    const propose = async (ctx: UserContext, kind: PendingKind, payload: Record<string, unknown>): Promise<ToolResult> => {
        try {
            const id = await storeProposal(chatGuid, ctx, kind, payload)
            last = { id, kind, payload }
            return PROPOSED
        } catch (err) {
            return { success: false, error: err instanceof Error ? err.message : String(err) }
        }
    }

    const emailSend: Tool = {
        name: 'email_send',
        description:
            "Draft an email to send from the user's Gmail. Does not send by itself: the user sees the exact draft and must confirm with y.",
        inputSchema: withAccountInput(gmailSend.inputSchema),
        execute: (input, ctx) => {
            const i = (input ?? {}) as Record<string, unknown>
            if (!str(i.to) || !str(i.subject) || !str(i.body)) return Promise.resolve({ success: false, error: 'to, subject and body are required' })
            const { account, error } = draftAccount(ctx, i.account, 'primary')
            if (error) return Promise.resolve({ success: false, error })
            return propose(ctx, 'gmail_send', { to: str(i.to), subject: str(i.subject), body: str(i.body), ...(account ? { account: account.email } : {}) })
        },
    }

    const emailReply: Tool = {
        name: 'email_reply',
        description:
            'Draft a reply in an existing Gmail thread (threadId + messageId from gmail_search/gmail_read). Does not send by itself: the user must confirm with y.',
        inputSchema: {
            type: 'object',
            properties: {
                ...(gmailReply.inputSchema.properties as Record<string, unknown>),
                replyToFrom: { type: 'string', description: 'Who the reply goes to, for the confirmation preview' },
                account: ACCOUNT_INPUT,
            },
            required: ['threadId', 'messageId', 'body'],
        },
        execute: (input, ctx) => {
            const i = (input ?? {}) as Record<string, unknown>
            if (!str(i.threadId) || !str(i.messageId) || !str(i.body)) return Promise.resolve({ success: false, error: 'threadId, messageId and body are required' })
            const { account, error } = draftAccount(ctx, i.account, 'required')
            if (error) return Promise.resolve({ success: false, error })
            return propose(ctx, 'gmail_reply', {
                threadId: str(i.threadId),
                messageId: str(i.messageId),
                body: str(i.body),
                replyToFrom: str(i.replyToFrom),
                ...(account ? { account: account.email } : {}),
            })
        },
    }

    // Own-calendar events go straight through; invites to others need a yes.
    const calendarCreate: Tool = {
        name: 'gcal_create_event',
        description:
            "Create an event on the user's calendar. Runs immediately when there are no attendees. With attendees, invites go out as the user, so it becomes a draft the user confirms with y. Use the user's timezone for ISO times.",
        inputSchema: withAccountInput(gcalCreateEvent.inputSchema),
        execute: (input, ctx) => {
            const { account: named, ...i } = (input ?? {}) as Record<string, unknown>
            const { account, error } = draftAccount(ctx, named, 'primary')
            if (error) return Promise.resolve({ success: false, error })
            const attendees = Array.isArray(i.attendees) ? (i.attendees as unknown[]).filter((a) => typeof a === 'string' && a) : []
            if (attendees.length === 0) {
                const { attendees: _drop, ...own } = i
                void _drop
                return gcalCreateEvent.execute(own, account ? withAccount(ctx, account) : ctx)
            }
            return propose(ctx, 'gcal_create_invite', { ...i, attendees, ...(account ? { account: account.email } : {}) })
        },
    }

    const calendarProposeUpdate: Tool = {
        name: 'gcal_propose_update',
        description:
            'Stage rescheduling or updating a calendar event (especially one with attendees) for the user to confirm with y. Shows the exact change before touching the calendar.',
        inputSchema: withAccountInput({
            type: 'object',
            properties: {
                ...((gcalUpdateEvent?.inputSchema?.properties ?? {}) as Record<string, unknown>),
                notifyAttendees: { type: 'boolean', description: 'True when attendees should receive update emails (default true)' },
            },
            required: ['eventId'],
        }),
        execute: (input, ctx) => {
            const { account: named, ...i } = (input ?? {}) as Record<string, unknown>
            if (!str(i.eventId)) return Promise.resolve({ success: false, error: 'eventId is required' })
            const { account, error } = draftAccount(ctx, named, 'primary')
            if (error) return Promise.resolve({ success: false, error })
            return propose(ctx, 'gcal_update_event', {
                eventId: str(i.eventId),
                ...(str(i.calendarId) ? { calendarId: str(i.calendarId) } : {}),
                ...(str(i.summary) ? { summary: str(i.summary) } : {}),
                ...(str(i.start) ? { start: str(i.start) } : {}),
                ...(str(i.end) ? { end: str(i.end) } : {}),
                ...(str(i.location) ? { location: str(i.location) } : {}),
                ...(str(i.description) ? { description: str(i.description) } : {}),
                notifyAttendees: i.notifyAttendees !== false,
                ...(account ? { account: account.email } : {}),
            })
        },
    }

    const calendarProposeCancel: Tool = {
        name: 'gcal_propose_cancel',
        description:
            'Stage cancelling/deleting a calendar event for the user to confirm with y. Never deletes an event without confirmation.',
        inputSchema: withAccountInput({
            type: 'object',
            properties: {
                eventId: { type: 'string', description: 'Event ID to delete' },
                calendarId: { type: 'string', description: 'Calendar ID (default: primary)' },
                summary: { type: 'string', description: 'Event title for the confirmation preview' },
                when: { type: 'string', description: 'Event time for the confirmation preview' },
                notifyAttendees: { type: 'boolean', description: 'True when attendees should receive cancellation emails (default true)' },
            },
            required: ['eventId'],
        }),
        execute: (input, ctx) => {
            const { account: named, ...i } = (input ?? {}) as Record<string, unknown>
            if (!str(i.eventId)) return Promise.resolve({ success: false, error: 'eventId is required' })
            const { account, error } = draftAccount(ctx, named, 'primary')
            if (error) return Promise.resolve({ success: false, error })
            return propose(ctx, 'gcal_cancel_event', {
                eventId: str(i.eventId),
                ...(str(i.calendarId) ? { calendarId: str(i.calendarId) } : {}),
                ...(str(i.summary) ? { summary: str(i.summary) } : {}),
                ...(str(i.when) ? { when: str(i.when) } : {}),
                notifyAttendees: i.notifyAttendees !== false,
                ...(account ? { account: account.email } : {}),
            })
        },
    }

    // Account management: list, switch primary (instant, reversible),
    // disconnect (a y-confirmed draft).
    const accountsList: Tool = {
        name: 'google_accounts',
        description: 'List the Google (Gmail + Calendar) accounts the user has connected and which is primary.',
        inputSchema: { type: 'object', properties: {} },
        execute: async (_input, ctx) => ({
            success: true,
            data: { accounts: googleAccountsOf(ctx).map((a) => ({ email: a.email, primary: a.primary })) },
        }),
    }
    const accountsPrimary: Tool = {
        name: 'google_set_primary',
        description: 'Make one connected Google account the primary (the default for new emails and events). Only when the user asks.',
        inputSchema: { type: 'object', properties: { account: ACCOUNT_INPUT }, required: ['account'] },
        execute: async (input, ctx) => {
            const accounts = googleAccountsOf(ctx)
            const picked = resolveAccount(accounts, (input as Record<string, unknown> | null)?.account)
            if (!picked || picked === 'ambiguous') return { success: false, error: `pick one of: ${accounts.map((a) => a.email).join(', ')}` }
            if (picked.primary) return { success: true, data: { primary: picked.email, changed: false } }
            const { setPrimaryGoogleAccount } = await import('@/lib/integrations/google')
            const ok = await setPrimaryGoogleAccount(ctx.userId, picked.email)
            return ok ? { success: true, data: { primary: picked.email, changed: true } } : { success: false, error: `${picked.email} isn't connected` }
        },
    }
    const accountsDisconnect: Tool = {
        name: 'google_disconnect',
        description: 'Disconnect one Google account. Does not run by itself: the user must confirm with y.',
        inputSchema: { type: 'object', properties: { account: ACCOUNT_INPUT }, required: ['account'] },
        execute: (input, ctx) => {
            const accounts = googleAccountsOf(ctx)
            const picked = resolveAccount(accounts, (input as Record<string, unknown> | null)?.account)
            if (!picked || picked === 'ambiguous') return Promise.resolve({ success: false, error: `pick one of: ${accounts.map((a) => a.email).join(', ')}` })
            return propose(ctx, 'google_disconnect', { account: picked.email })
        },
    }

    return {
        tools: [
            accountsList,
            accountsPrimary,
            accountsDisconnect,
            emailSend,
            emailReply,
            calendarCreate,
            calendarProposeUpdate,
            calendarProposeCancel,
            multiAccount(gcalUpdateEvent, 'find'),
            multiAccount(gcalGetEvent, 'find'),
            multiAccount(gcalFindFreeTime, 'all'),
        ],
        proposal: () => last,
    }
}

export async function hasPendingAction(chatGuid: string): Promise<boolean> {
    const { data, error } = await createServerClient().rpc('peek_pending_action', { p_chat_guid: chatGuid })
    if (error) throw new Error(`peek_pending_action failed: ${error.message}`)
    return Array.isArray(data) && data.length > 0
}

export async function cancelPendingActions(chatGuid: string): Promise<number> {
    const { data, error } = await createServerClient().rpc('cancel_pending_actions', { p_chat_guid: chatGuid })
    if (error) throw new Error(`cancel_pending_actions failed: ${error.message}`)
    return (data as number) ?? 0
}

/**
 * Run the chat's open proposal after a "yes". Exactly once (atomic claim),
 * only against the user who proposed it. Returns whether it succeeded, the
 * executed kind/payload (for the .ics attachment), and the text to send.
 */
export async function executePendingActionDetailed(
    chatGuid: string,
    ctx: UserContext | null
): Promise<{ ok: boolean; text: string; kind: PendingKind | null; payload: Record<string, unknown> | null }> {
    const supabase = createServerClient()
    const { data, error } = await supabase.rpc('claim_pending_action', { p_chat_guid: chatGuid })
    if (error) throw new Error(`claim_pending_action failed: ${error.message}`)
    const row = (Array.isArray(data) ? data[0] : null) as
        | { id: string; user_id: string; kind: PendingKind; payload: Record<string, unknown> }
        | null
    if (!row) return { ok: false, text: "That draft expired. Ask me again and I'll redo it.", kind: null, payload: null }

    const rawFounderKind = str(row.payload?.__founderActionKind) as PendingKind
    const effectiveKind: PendingKind = FOUNDER_ENVELOPE_KINDS.has(rawFounderKind) ? rawFounderKind : row.kind
    const { __founderActionKind: _dropEnvelope, ...cleanRowPayload } = row.payload ?? {}
    void _dropEnvelope

    const finish = (status: 'done' | 'failed', result: unknown) =>
        supabase.rpc('finish_pending_action', { p_id: row.id, p_status: status, p_result: result as object })

    if (!ctx || ctx.userId !== row.user_id) {
        await finish('failed', { error: 'account not connected for this chat' })
        return {
            ok: false,
            text: "Couldn't send - your account isn't connected anymore.",
            kind: effectiveKind,
            payload: cleanRowPayload,
        }
    }

    if (GOOGLE_KINDS.has(effectiveKind) && !ctx.tokens.google) {
        await finish('failed', { error: 'google account not connected for this chat' })
        return {
            ok: false,
            text: "Couldn't send - your Google account isn't connected anymore.",
            kind: effectiveKind,
            payload: cleanRowPayload,
        }
    }

    if (GITHUB_KINDS.has(effectiveKind) && !ctx.tokens.github) {
        await finish('failed', { error: 'github account not connected for this chat' })
        return {
            ok: false,
            text: "Couldn't run that - your GitHub account isn't connected anymore.",
            kind: effectiveKind,
            payload: cleanRowPayload,
        }
    }

    if (effectiveKind === 'computer_browse') {
        const { runApprovedBrowse, runApprovedLoggedInBrowse } = await import('@/lib/tools/computer')
        let result: ToolResult
        const rowSite = str(cleanRowPayload.site)
        const rowUrls = Array.isArray(cleanRowPayload.urls) ? (cleanRowPayload.urls as string[]) : []
        try {
            result = rowSite
                ? await runApprovedLoggedInBrowse({ task: str(cleanRowPayload.task), site: rowSite, urls: rowUrls }, ctx)
                : await runApprovedBrowse({ task: str(cleanRowPayload.task), urls: rowUrls }, ctx)
        } catch (err) {
            result = { success: false, error: err instanceof Error ? err.message : String(err) }
        }
        await finish(result.success ? 'done' : 'failed', result.success ? result.data ?? {} : { error: result.error })
        if (!result.success) {
            return { ok: false, text: `That didn't go through: ${result.error ?? 'unknown error'}`, kind: effectiveKind, payload: cleanRowPayload }
        }
        const answer = str((result.data as { output?: string } | undefined)?.output).trim()
        const receipt = str((result.data as { receipt?: string } | undefined)?.receipt).trim()
        const body = answer ? `Browsing done:\n\n${answer}` : 'Browsing done.'
        return { ok: true, text: receipt ? `${body}\n\n(${receipt})` : body, kind: effectiveKind, payload: cleanRowPayload }
    }

    if (effectiveKind === 'workflow_save') {
        const v = validateWorkflow(cleanRowPayload)
        if (!v.ok) {
            await finish('failed', { error: v.error })
            return { ok: false, text: "Couldn't save that one. Ask me again and I'll redo it.", kind: effectiveKind, payload: cleanRowPayload }
        }
        try {
            const { saveApprovedWorkflow } = await import('@/lib/tools/workflows')
            await saveApprovedWorkflow(ctx.userId, v.def)
        } catch (err) {
            await finish('failed', { error: err instanceof Error ? err.message : String(err) })
            return { ok: false, text: "Couldn't save that. Try again in a moment.", kind: effectiveKind, payload: cleanRowPayload }
        }
        await finish('done', { saved: v.def.name })
        return { ok: true, text: `Saved "${v.def.name}". Say "run ${v.def.name}" any time, or "forget ${v.def.name}" to remove it.`, kind: effectiveKind, payload: cleanRowPayload }
    }

    if (effectiveKind === 'google_disconnect') {
        const email = str(cleanRowPayload.account)
        let ok = false
        try {
            const { disconnectGoogleAccount } = await import('@/lib/integrations/google')
            ok = await disconnectGoogleAccount(ctx.userId, email)
        } catch (err) {
            await finish('failed', { error: err instanceof Error ? err.message : String(err) })
            return { ok: false, text: `Couldn't disconnect ${email}. Try again in a moment.`, kind: effectiveKind, payload: cleanRowPayload }
        }
        await finish(ok ? 'done' : 'failed', ok ? { disconnected: email } : { error: 'not connected' })
        return { ok, text: ok ? `Disconnected ${email}.` : `${email} wasn't connected.`, kind: effectiveKind, payload: cleanRowPayload }
    }

    if (GITHUB_KINDS.has(effectiveKind)) {
        const tool =
            effectiveKind === 'github_create_issue'
                ? githubCreateIssue
                : effectiveKind === 'github_comment'
                  ? githubCommentIssueOrPr
                  : githubMergePr
        let result: ToolResult
        try {
            result = await tool.execute(cleanRowPayload, ctx)
        } catch (err) {
            result = { success: false, error: err instanceof Error ? err.message : String(err) }
        }
        await finish(result.success ? 'done' : 'failed', result.success ? result.data ?? {} : { error: result.error })
        if (!result.success) {
            return { ok: false, text: `That didn't go through: ${result.error ?? 'unknown error'}`, kind: effectiveKind, payload: cleanRowPayload }
        }
        const repoSlug = `${str(cleanRowPayload.owner)}/${str(cleanRowPayload.repo)}`
        if (effectiveKind === 'github_create_issue') {
            const d = (result.data ?? {}) as { number?: number; url?: string }
            const numPart = d.number ? `#${d.number}` : ''
            return { ok: true, text: `Opened ${repoSlug}${numPart}.${d.url ? `\n${d.url}` : ''}`, kind: effectiveKind, payload: cleanRowPayload }
        }
        if (effectiveKind === 'github_comment') {
            const d = (result.data ?? {}) as { url?: string }
            return { ok: true, text: `Comment posted on ${repoSlug}#${num(cleanRowPayload.issueNumber)}.${d.url ? `\n${d.url}` : ''}`, kind: effectiveKind, payload: cleanRowPayload }
        }
        const d = (result.data ?? {}) as { sha?: string }
        const sha = typeof d.sha === 'string' && d.sha ? ` (${d.sha.slice(0, 7)})` : ''
        return { ok: true, text: `Merged ${repoSlug}#${num(cleanRowPayload.prNumber)}${sha}.`, kind: effectiveKind, payload: cleanRowPayload }
    }

    // Multi-account Google drafts carry the account they were shown with; run from
    // exactly that one or not at all.
    let runCtx: UserContext = ctx
    const draftEmail = str(cleanRowPayload.account)
    if (draftEmail) {
        const acct = googleAccountsOf(ctx).find((a) => a.email === draftEmail.toLowerCase())
        if (!acct) {
            await finish('failed', { error: `account ${draftEmail} not connected` })
            return { ok: false, text: `Couldn't send - ${draftEmail} isn't connected anymore.`, kind: effectiveKind, payload: cleanRowPayload }
        }
        runCtx = withAccount(ctx, acct)
    }
    const { account: _acct, notifyAttendees, when: _when, ...payload } = cleanRowPayload
    void _acct
    void _when

    const tool =
        effectiveKind === 'gmail_send'
            ? gmailSend
            : effectiveKind === 'gmail_reply'
              ? gmailReply
              : effectiveKind === 'gcal_update_event'
                ? gcalUpdateEvent
                : effectiveKind === 'gcal_cancel_event'
                  ? (await import('@/lib/tools/gcal')).gcalDeleteEvent
                  : gcalCreateEvent

    const input =
        effectiveKind === 'gmail_reply'
            ? { threadId: payload.threadId, messageId: payload.messageId, body: payload.body }
            : effectiveKind === 'gcal_create_invite'
              ? { ...payload, sendUpdates: 'all' }
              : effectiveKind === 'gcal_update_event'
                ? { ...payload, ...(notifyAttendees !== false ? { sendUpdates: 'all' } : {}) }
                : effectiveKind === 'gcal_cancel_event'
                  ? { eventId: payload.eventId, ...(payload.calendarId ? { calendarId: payload.calendarId } : {}), ...(notifyAttendees !== false ? { sendUpdates: 'all' } : {}) }
                  : payload

    let result: ToolResult
    try {
        result = await tool.execute(input, runCtx)
    } catch (err) {
        result = { success: false, error: err instanceof Error ? err.message : String(err) }
    }
    await finish(result.success ? 'done' : 'failed', result.success ? result.data ?? {} : { error: result.error })
    if (!result.success) {
        return { ok: false, text: `That didn't go through: ${result.error ?? 'unknown error'}`, kind: effectiveKind, payload: cleanRowPayload }
    }
    if (effectiveKind === 'gmail_send') return { ok: true, text: `Sent to ${str(cleanRowPayload.to)}.`, kind: effectiveKind, payload: cleanRowPayload }
    if (effectiveKind === 'gmail_reply') return { ok: true, text: 'Reply sent.', kind: effectiveKind, payload: cleanRowPayload }
    if (effectiveKind === 'gcal_update_event') return { ok: true, text: 'Event updated.', kind: effectiveKind, payload: cleanRowPayload }
    if (effectiveKind === 'gcal_cancel_event') return { ok: true, text: 'Event cancelled.', kind: effectiveKind, payload: cleanRowPayload }
    return { ok: true, text: 'Event created and invites sent.', kind: effectiveKind, payload: cleanRowPayload }
}

/** Run the chat's open proposal after a "yes". Returns the text to send back. */
export async function executePendingAction(chatGuid: string, ctx: UserContext | null): Promise<string> {
    return (await executePendingActionDetailed(chatGuid, ctx)).text
}

/**
 * Acknowledge a confirmed action with a 👍 reaction on the user's
 * confirmation message (C4). The SDK Message carries react() when the
 * platform supports reactions; otherwise a standalone 👍 text goes out.
 * Never throws into the reply path.
 */
export async function sendConfirmedReaction(
    message: unknown,
    fallback: () => Promise<void>,
    emoji = '✅'
): Promise<void> {
    try {
        const react = (message as { react?: (emoji: string) => Promise<unknown> } | null)?.react
        if (typeof react === 'function') {
            await react.call(message, emoji)
            return
        }
    } catch {
        // fall through to the plain-text 👍
    }
    await fallback()
}
