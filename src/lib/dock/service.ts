/**
 * Dinghy <-> Dock connector flows: pairing, @ routing, approval replies, Dock events, and the offline
 * queue drain. Every function takes its dependencies (store, send, fetch, clock) so the tests run the
 * whole flow against an in-memory store.
 *
 * Money: Dinghy never starts a money action. Dock creates approvals and Dinghy relays them. The only
 * writes Dinghy makes toward Dock are chat runs, private Tinker drafts, pairing, unlink, and yes/no decisions on an approval
 * that Dock already created.
 */

import { createHash, randomBytes } from 'crypto'
import { decryptTokenFromDb, encryptTokenForDb } from '@/lib/crypto'
import { dockApi, type DockResult } from './client'
import { dueQueueHeads, planReply, queueBackoffMs, replayCheck, type ApprovalView } from './logic'
import { explicitTinkerDraft, isTinkerDraftBrief, matchChiefMention, parsePairCommand, parseReply } from './parse'
import type { DockApprovalRow, DockLinkRow, DockQueueRow, DockStore } from './store'

export const DEFAULT_DOCK_BASE_URL = 'https://dock-harness.vercel.app'
const QUEUE_LOCK_MS = 60_000
const QUEUE_MAX_ATTEMPTS = 20
const RUN_TTL_MS = 24 * 60 * 60 * 1000
const MAX_RUN_TEXT = 900

export interface DockDeps {
    store: DockStore
    /** Sends a text into a chat (outbox-backed in production). */
    send: (chatGuid: string, text: string) => Promise<void>
    /** True when Dinghy itself is waiting on a yes or no in this chat (its own money confirmations). */
    hasOwnPending?: (chatGuid: string) => Promise<boolean>
    baseUrl: string
    fetchImpl?: typeof fetch
    now?: () => number
    newLinkRef?: () => string
}

function nowOf(deps: DockDeps): number {
    return deps.now ? deps.now() : Date.now()
}

function sha256Hex(s: string): string {
    return createHash('sha256').update(s, 'utf8').digest('hex')
}

function unreachableLine(name: string): string {
    return `Dock isn't answering. I'll send that to ${name} when it's back.`
}

export const queuedRunLine = 'I couldn’t confirm whether Dock received this. It’s queued for retry, so please don’t send it again.'

function runErrorLine(kind: string): string {
    if (kind === 'conflict') return 'Dock says this ID belongs to a different request. Check Dock before sending it again.'
    return errorLine(kind)
}

function errorLine(kind: string): string {
    switch (kind) {
        case 'unauthorized':
            return 'Dock no longer accepts this link. Text "unlink dock" and pair again.'
        case 'conflict':
            return 'That was already decided in Dock.'
        case 'critic_blocked':
            return 'Dock blocked that one: the cross-model review still has open blockers. Open it in Dock if you mean to override.'
        case 'expired':
            return 'That approval expired, so I did not send it.'
        case 'changed':
            return 'That approval changed in Dock, so I did not send it.'
        default:
            return "Dock didn't take that. Try again in a moment."
    }
}

// ---------------------------------------------------------------- pairing

export type PairFailure = 'already_linked' | 'used' | 'unreachable' | 'expired' | 'invalid' | 'bad_response'
export type PairOutcome = { ok: true; chief: string; workspaceRef: string } | { ok: false; reason: PairFailure }

/**
 * Exchanges a one-time code for a connector token and stores the link. Shared by the iMessage
 * "pair <code>" command and the signed-in web consent page. The code is reserved here before the
 * call (single use on Dinghy's side as well) and released only when Dock was unreachable, so the
 * user can retry. Dock enforces the 10-minute expiry and the single use on its side (410 and 409).
 * `userId` is the authenticated web session owner when the redemption came from the consent page.
 */
export async function redeemPairing(
    deps: DockDeps,
    input: { chatGuid: string; code: string; userId?: string | null }
): Promise<PairOutcome> {
    const { chatGuid, code } = input
    const existing = await deps.store.getLinkByChat(chatGuid)
    if (existing) return { ok: false, reason: 'already_linked' }

    const codeHash = sha256Hex(code)
    const reserved = await deps.store.reserveCode(codeHash, chatGuid)
    if (!reserved) return { ok: false, reason: 'used' }

    const linkRef = deps.newLinkRef ? deps.newLinkRef() : randomBytes(16).toString('hex')
    const res: DockResult<{ connector_token: string; workspace_id: string; chief_name: string }> = await dockApi.pair(
        deps.baseUrl,
        code,
        linkRef,
        deps.fetchImpl
    )
    if (!res.ok) {
        if (res.kind === 'unreachable') {
            await deps.store.releaseCode(codeHash)
            return { ok: false, reason: 'unreachable' }
        }
        if (res.kind === 'expired') return { ok: false, reason: 'expired' }
        return { ok: false, reason: 'invalid' }
    }

    const chief = res.data.chief_name?.trim()
    if (!chief || !res.data.connector_token || !res.data.workspace_id) {
        return { ok: false, reason: 'bad_response' }
    }
    const link: DockLinkRow = {
        chat_guid: chatGuid,
        user_id: input.userId ?? null,
        link_ref: linkRef,
        dock_base_url: deps.baseUrl,
        workspace_ref: res.data.workspace_id,
        chief_name: chief,
        pending_chief_name: null,
        token_ciphertext: encryptTokenForDb(res.data.connector_token),
        status: 'linked',
    }
    await deps.store.saveLink(link)
    return { ok: true, chief, workspaceRef: res.data.workspace_id }
}

/**
 * Records an "Always allow" grant after a successful web redemption. Failure (for example migration
 * 076 not yet applied) is reported, not thrown: the connection itself is already durable, so the
 * caller must say "connected, but Always allow was not saved" rather than either erroring the whole
 * connect or silently dropping the preference.
 */
export async function recordGrantIfAlways(
    deps: DockDeps,
    input: { decision: 'once' | 'always'; chatGuid: string; workspaceRef: string }
): Promise<'not_requested' | 'saved' | 'failed'> {
    if (input.decision !== 'always') return 'not_requested'
    try {
        await deps.store.saveGrant(input.chatGuid, input.workspaceRef)
        return 'saved'
    } catch {
        return 'failed'
    }
}

/** iMessage wrapper around redeemPairing: maps the structured outcome to chat copy. */
export async function pairChat(deps: DockDeps, chatGuid: string, code: string): Promise<string> {
    const out = await redeemPairing(deps, { chatGuid, code })
    if (out.ok) return `Dock is linked. Your Chief of Staff is ${out.chief}. Text @${out.chief} to send it a request.`
    switch (out.reason) {
        case 'already_linked':
            return 'This chat is already linked to Dock. Text "unlink dock" first.'
        case 'used':
            return 'That code was already used. Make a new one in Dock settings.'
        case 'unreachable':
            return "Dock didn't answer. Send the code again in a minute."
        case 'expired':
            return 'That code expired. Make a new one in Dock settings.'
        case 'invalid':
            return "That code didn't work. Make a new one in Dock settings."
        default:
            return "Dock sent back something I couldn't read. Try again in a minute."
    }
}

/** Removes the link. Dock is told best-effort; the local link is removed either way. */
export async function unlinkChat(deps: DockDeps, chatGuid: string): Promise<string> {
    const link = await deps.store.getLinkByChat(chatGuid)
    if (!link) return ''
    try {
        const token = decryptTokenFromDb(link.token_ciphertext)
        await dockApi.unlink(link.dock_base_url, token, deps.fetchImpl)
    } catch {
        // Dock unreachable or token unreadable: the local unlink still happens.
    }
    await deps.store.markUnlinked(chatGuid)
    // An "Always allow" memory must never survive an explicit unlink.
    await deps.store.deleteGrants(chatGuid)
    return 'Unlinked from Dock. Dinghy stays as it was.'
}

// ---------------------------------------------------------------- inbound text

/**
 * Handles one inbound message for the connector. Returns true when the message was a connector message
 * (answered here), false when it must take today's Dinghy path.
 */
export interface DockDraftInbound {
    messageId?: string
    /** Revalidate the authenticated, current, direct chat at both API and delivery boundaries. */
    current: (linkedUserId?: string | null) => Promise<boolean>
    send: (text: string) => Promise<unknown>
    /** Only the trusted spectrum boundary can supply a verified own-message quote. */
    quoted?: { messageId: string; brief: string; linkRef: string }
}

export async function handleDockInbound(deps: DockDeps, chatGuid: string, text: string, draft?: DockDraftInbound): Promise<boolean> {
    const cmd = parsePairCommand(text)
    if (cmd?.kind === 'pair') {
        await deps.send(chatGuid, await pairChat(deps, chatGuid, cmd.code))
        return true
    }
    if (cmd?.kind === 'unlink') {
        const msg = await unlinkChat(deps, chatGuid)
        if (!msg) return false
        await deps.send(chatGuid, msg)
        return true
    }

    const hasAt = text.includes('@')
    const intent = parseReply(text)
    if (!hasAt && !intent && !draft?.quoted && !/^In Dock[, :] +/i.test(text)) return false

    const link = await deps.store.getLinkByChat(chatGuid)
    if (!link) {
        if (!explicitTinkerDraft(text, 'Chief') && !draft?.quoted) return false
        if (draft && await draft.current().catch(() => false)) {
            await draft.send('Dock is not linked in this chat. Nothing was shared.').catch(() => {})
        }
        return true
    }

    if (draft?.quoted && draft.quoted.linkRef !== link.link_ref) return true
    const brief = (draft?.quoted && /^(?:Dock|Open in Dock)[.!]?$/i.test(text.trim()) ? draft.quoted.brief : null) ?? explicitTinkerDraft(text, link.chief_name)
    if (brief && isTinkerDraftBrief(brief)) {
        // This route is terminal. No ordinary Chief run/LLM fallback even if verification,
        // transport, pairing or delivery fails. Quoted targets are already validated at ingress.
        if (draft) await stageTinkerDraft(deps, link, chatGuid, brief, draft).catch(async () => {
            if (await draft.current(link.user_id).catch(() => false) && await samePair(deps, link, chatGuid)) {
                await draft.send('I couldn’t confirm the draft in Dock. Check Dock before sending it again; no build was requested.').catch(() => {})
            }
        })
        return true
    }

    if (hasAt) {
        const mention = matchChiefMention(text, link.chief_name)
        if (mention) {
            await routeToChief(deps, link, chatGuid, mention.body)
            return true
        }
    }
    if (!intent) return false

    // Dinghy's own yes/no confirmations (money actions it asked for itself) keep today's handling.
    if (deps.hasOwnPending && (await deps.hasOwnPending(chatGuid))) return false

    // Production cards name the exact decision. A bare yes/no has no durable
    // authority tying it to that card, and an arbitrary "ok ..." is not an
    // approval command. Do not consume a different request (or mutate an
    // expired row) just because a Dock approval happens to be pending.
    if (!intent.label || !/^(?:yes|y|approve|no|n|reject)\s+/i.test(text.trim())) return false
    const rename = link.pending_chief_name && /^(?:name|rename)$/i.test(intent.label)
    const matches = (await deps.store.listApprovals(chatGuid)).some(a =>
        a.status === 'pending' && a.label.trim().toLowerCase().replace(/\s+/g, ' ') === intent.label)
    if (!rename && !matches) return false

    await handleReply(deps, link, chatGuid, intent)
    return true
}

// A captured tool can outlive its chat's original pairing. Never switch credentials.
async function samePair(deps: DockDeps, original: DockLinkRow, chat: string): Promise<boolean> {
    try {
        const current = await deps.store.getLinkByChat(chat)
        return original.status === 'linked' && original.chat_guid === chat &&
            current?.status === 'linked' && current.chat_guid === chat &&
            current.user_id === original.user_id && current.link_ref === original.link_ref &&
            current.workspace_ref === original.workspace_ref && current.dock_base_url === original.dock_base_url &&
            current.token_ciphertext === original.token_ciphertext
    } catch {
        return false
    }
}

const RUN_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
async function stageTinkerDraft(deps: DockDeps, link: DockLinkRow, chat: string, brief: string, inbound: DockDraftInbound) {
    const original = { ...link }
    const valid = async () => await inbound.current(original.user_id) && await samePair(deps, original, chat)
    if (!await valid()) return
    const id = inbound.quoted?.messageId ?? inbound.messageId
    if (!id || id.length > 512 || original.dock_base_url !== DEFAULT_DOCK_BASE_URL || deps.baseUrl !== DEFAULT_DOCK_BASE_URL) {
        await inbound.send('I couldn’t verify this Dock draft request. Nothing was submitted.').catch(() => {})
        return
    }
    // Retries of the same owner message and pairing reuse exactly the same opaque request ID.
    // No raw provider ID, account address, chat, token or brief is included in the client ID.
    const clientId = sha256Hex(JSON.stringify(['tinker-draft-v1', original.link_ref, original.workspace_ref, chat, id]))
    const token = decryptTokenFromDb(original.token_ciphertext)
    if (!await valid()) return
    const res = await dockApi.stageTinkerDraft(original.dock_base_url, token, brief, clientId, deps.fetchImpl)
    if (!await valid()) {
        if (await inbound.current(original.user_id).catch(() => false)) {
            await inbound.send('I couldn’t verify the current Dock pairing after the draft request. Check Dock directly; no build was requested.').catch(() => {})
        }
        return
    }
    if (!res.ok || (res.status !== 200 && res.status !== 201) || !res.data
        || typeof res.data !== 'object' || Array.isArray(res.data)
        || Object.keys(res.data).sort().join(',') !== 'conversation_id,status'
        || res.data.status !== 'draft' || typeof res.data.conversation_id !== 'string' || !RUN_UUID.test(res.data.conversation_id)) {
        await inbound.send('I couldn’t confirm the draft in Dock. Check Dock before sending it again; no build was requested.').catch(() => {})
        return
    }
    await inbound.send('I saved a draft in Dock. Open it to review and build when you’re ready. Nothing has been built yet.\n'
        + DEFAULT_DOCK_BASE_URL + '/assistant?id=' + res.data.conversation_id.toLowerCase() + '&draft=dinghy').catch(() => {})
}

export function tinkerOfferReceipt(link: DockLinkRow, id: string, brief: string, identity: readonly [string | null, string]) {
    return 'tinker-offer-v1:' + sha256Hex(JSON.stringify([link.chat_guid, link.user_id, link.link_ref, link.workspace_ref, ...identity, id, brief]))
}

const acceptedUnlinked = 'Dock accepted the request, but the pairing could not be confirmed. Check Dock directly.'

export async function submitChiefRun(
    deps: DockDeps,
    link: DockLinkRow,
    chatGuid: string,
    body: string
): Promise<
    | { status: 'dispatched'; agentName?: string; receipt: string; runLink?: string }
    | { status: 'queued_offline'; agentName: string }
    | { status: 'error'; error: string; kind: string; httpStatus?: number; code?: string }
> {
    const name = link.chief_name
    const trimmed = body.trim().slice(0, MAX_RUN_TEXT)
    if (!trimmed) return { status: 'error', error: 'Task message is required', kind: 'rejected' }
    const original = { ...link }
    if (!await samePair(deps, original, chatGuid)) {
        return { status: 'error', kind: 'unconfirmed', error: 'I couldn’t verify the Dock pairing, so I didn’t send this request.' }
    }
    const clientMessageId = randomBytes(12).toString('hex')
    const token = decryptTokenFromDb(original.token_ciphertext)
    const res = await dockApi.submitRun(original.dock_base_url, token, null, trimmed, clientMessageId, deps.fetchImpl)
    if (res.ok) {
        const ack = res.data
        if ((res.status !== 200 && res.status !== 201) || !ack || typeof ack !== 'object' || Array.isArray(ack) ||
            typeof ack.agent_name !== 'string' || !ack.agent_name.trim() || 'error' in ack ||
            ('status' in ack && ack.status !== 'queued') ||
            'pending' in ack || 'accepted' in ack || 'ok' in ack || 'success' in ack) {
            return { status: 'error', kind: 'unconfirmed', error: 'I couldn’t confirm this request. Check Dock before sending it again.' }
        }
        if (!await samePair(deps, original, chatGuid)) {
            return { status: 'dispatched', receipt: acceptedUnlinked }
        }
        // Direct acknowledgments only. Never echo an ACK URL or let a configured override choose a destination.
        const runLink = !('status' in ack) && original.dock_base_url === DEFAULT_DOCK_BASE_URL && deps.baseUrl === DEFAULT_DOCK_BASE_URL &&
            typeof ack.run_id === 'string' && RUN_UUID.test(ack.run_id)
            ? `${DEFAULT_DOCK_BASE_URL}/work?run=${ack.run_id.toLowerCase()}` : undefined
        // Only the paired display name or Dock's default label belongs in chat.
        const agentName = ack.agent_name === 'Chief' ? 'Chief' : name
        return { status: 'dispatched', agentName, runLink,
            receipt: runLink ? `Accepted by Dock. View run\n${runLink}` : `Sent to ${agentName}.` }
    }
    if (res.kind === 'unreachable') {
        await deps.store.enqueue({
            chat_guid: chatGuid,
            kind: 'run',
            payload: { agent: name, message: trimmed, client_message_id: clientMessageId },
            expires_at: new Date(nowOf(deps) + RUN_TTL_MS).toISOString(),
        })
        return { status: 'queued_offline', agentName: name }
    }
    return { status: 'error', error: runErrorLine(res.kind), kind: res.kind, ...(res.status ? { httpStatus: res.status } : {}), ...(res.code ? { code: res.code } : {}) }
}

async function routeToChief(deps: DockDeps, link: DockLinkRow, chatGuid: string, body: string): Promise<void> {
    const name = link.chief_name
    if (!body) {
        await deps.send(chatGuid, `Tell ${name} what you need after the @${name}.`)
        return
    }
    const outcome = await submitChiefRun(deps, link, chatGuid, body)
    if (outcome.status === 'dispatched') {
        await deps.send(chatGuid, outcome.receipt)
        return
    }
    if (outcome.status === 'queued_offline') {
        await deps.send(chatGuid, queuedRunLine)
        return
    }
    await deps.send(chatGuid, outcome.error)
}

async function handleReply(
    deps: DockDeps,
    link: DockLinkRow,
    chatGuid: string,
    intent: NonNullable<ReturnType<typeof parseReply>>
): Promise<void> {
    const now = nowOf(deps)
    const approvals = await deps.store.listApprovals(chatGuid)
    const views: ApprovalView[] = approvals.map(toView)
    const plan = planReply({ intent, approvals: views, pendingRename: link.pending_chief_name, nowMs: now })

    switch (plan.type) {
        case 'none':
            await deps.send(chatGuid, 'Nothing is waiting on a yes or no from you.')
            return
        case 'ask':
            await deps.send(chatGuid, `Which one?\n${plan.labels.map(label => `• ${label}`).join('\n')}\n\nReply “yes” or “no” followed by the full name.`)
            return
        case 'unknown_label':
            await deps.send(chatGuid, `Nothing called that is waiting. Waiting: ${plan.labels.join(', ')}.`)
            return
        case 'confirm_rename':
            await deps.store.setChiefName(chatGuid, plan.newName, null)
            await deps.send(chatGuid, `Routing @${plan.newName} to Dock now.`)
            return
        case 'cancel_rename':
            await deps.store.setChiefName(chatGuid, null, null)
            await deps.send(chatGuid, `Keeping ${link.chief_name}.`)
            return
        case 'expired': {
            await deps.store.transitionApproval(plan.approval.id, ['pending', 'decision_queued'], { status: 'expired', resolved: true })
            await deps.send(chatGuid, errorLine('expired'))
            return
        }
        case 'changed': {
            // The user saw an older version. Show the current one again; the next reply is for it.
            const row = approvals.find((a) => a.id === plan.approval.id)
            if (row) {
                await deps.send(chatGuid, approvalCard(link.chief_name, row, true))
                await deps.store.setShownHash(row.id, row.details_hash)
            }
            await deps.send(chatGuid, errorLine('changed'))
            return
        }
        case 'decide':
            await decideApproval(deps, link, chatGuid, plan.approval.id, plan.decision, plan.feedback)
            return
    }
}

function approvalErrorLine(decision: 'approve' | 'reject', res: Extract<DockResult<unknown>, { ok: false }>): string {
    if (decision === 'approve' && res.githubOutcomeUnknown) {
        return 'Approval recorded, but the GitHub outcome is unknown. Check the reviewed branch and PR in Dock before restaging. Do not approve again.'
    }
    return errorLine(res.kind)
}

async function decideApproval(
    deps: DockDeps,
    link: DockLinkRow,
    chatGuid: string,
    approvalId: string,
    decision: 'approve' | 'reject',
    feedback?: string
): Promise<void> {
    const row = await deps.store.getApproval(approvalId)
    if (!row || row.chat_guid !== chatGuid) return
    if (row.shown_hash !== row.details_hash) {
        await deps.send(chatGuid, errorLine('changed'))
        return
    }
    // Single resolution: only one reply can move the approval out of 'pending'.
    const claimed = await deps.store.transitionApproval(approvalId, ['pending'], { status: 'decision_queued', decision })
    if (!claimed) {
        await deps.send(chatGuid, 'That one is already being handled.')
        return
    }
    await sendDecision(deps, link, row, decision, feedback)
}

const uncertainDecision = 'I couldn’t confirm that decision. Check Dock before responding again.'

// Direct replies and queue replays must agree on what constitutes a confirmed decision.
// The queue has no original link identity. This check covers the current attempt only.
async function sendDecision(
    deps: DockDeps,
    link: DockLinkRow,
    row: DockApprovalRow,
    decision: 'approve' | 'reject',
    feedback?: string,
    queued?: DockQueueRow
): Promise<boolean> {
    const { id: approvalId, chat_guid: chatGuid } = row
    const original = { ...link }
    async function hold(close = true): Promise<false> {
        if (close) await deps.store.transitionApproval(approvalId, ['decision_queued'], { status: 'closed', resolved: true })
        if (queued) await failQueued(deps, queued, 'failed', 'unconfirmed')
        await deps.send(chatGuid, uncertainDecision)
        return false
    }

    if (!await samePair(deps, original, chatGuid)) return hold()
    const token = decryptTokenFromDb(original.token_ciphertext)
    const res = await dockApi.decideApproval(original.dock_base_url, token, approvalId, decision, row.details_hash, deps.fetchImpl, feedback)
    if (res.ok) {
        const ack = res.data
        const status = decision === 'approve' ? 'approved' : 'rejected'
        if (res.status !== 200 || !ack || typeof ack !== 'object' || Array.isArray(ack)) return hold()
        // Keep compatibility with the existing bare {status:"ok"} response. Never take an artifact or summary from it.
        const legacy = ack.status === 'ok' && Object.keys(ack).length === 1
        if (!legacy && (ack.status !== status || 'error' in ack || 'code' in ack || 'pending' in ack ||
            'success' in ack || 'ok' in ack || 'accepted' in ack ||
            ('decision' in ack && ack.decision !== decision) ||
            ('approval_id' in ack && ack.approval_id !== approvalId))) return hold()

        const moved = await deps.store.transitionApproval(approvalId, ['decision_queued'], { status, decision, resolved: true })
        if (!moved) return hold(false)
        if (queued) await deps.store.updateQueueRow(queued.id, { status: 'sent', sent_at: new Date(nowOf(deps)).toISOString(), locked_until: null })
        const summary = typeof ack.summary_text === 'string' && ack.summary_text.trim().slice(0, 500)
        const receipt = summary || (decision === 'approve' ? `Approved. ${row.label} is going through.` : `Rejected. ${row.label} is cancelled.`)
        await deps.send(chatGuid, await samePair(deps, original, chatGuid) ? receipt : uncertainDecision)
        return true
    }
    if (!await samePair(deps, original, chatGuid)) return hold()
    if (res.kind === 'unreachable') {
        if (queued) return retryLater(deps, queued, nowOf(deps), 'unreachable')
        // Queued with the details the user approved. The drain re-checks expiry and details before sending.
        await deps.store.enqueue({
            chat_guid: chatGuid,
            kind: 'approval_decision',
            payload: {
                approval_id: approvalId,
                decision,
                expected_details_hash: row.details_hash,
                ...(feedback ? { feedback } : {}),
            },
            expires_at: row.expires_at,
        })
        await deps.send(chatGuid, unreachableLine(link.chief_name))
        return false
    }
    if (res.kind === 'expired' && !queued) {
        await deps.store.transitionApproval(approvalId, ['decision_queued'], { status: 'expired', resolved: true })
    } else if (res.kind === 'changed') {
        await deps.store.transitionApproval(approvalId, ['decision_queued'], { status: 'pending' })
        await deps.store.setShownHash(approvalId, null)
    } else if (res.kind === 'critic_blocked') {
        // Not a resolution: keep it pending so the owner can still approve (with override) in Dock.
        await deps.store.transitionApproval(approvalId, ['decision_queued'], { status: 'pending' })
    } else {
        await deps.store.transitionApproval(approvalId, ['decision_queued'], { status: 'closed', resolved: true })
    }
    if (queued) await failQueued(deps, queued, 'failed', res.kind)
    await deps.send(chatGuid, approvalErrorLine(decision, res))
    return false
}

function toView(a: DockApprovalRow): ApprovalView {
    return {
        id: a.id,
        label: a.label,
        status: a.status,
        decision: a.decision,
        details_hash: a.details_hash,
        shown_hash: a.shown_hash,
        expires_at: a.expires_at,
    }
}

function approvalCard(chief: string, a: DockApprovalRow, again = false): string {
    const lead = again ? 'Updated approval' : 'Review'
    const lines = [`${chief} · Dock · ${lead}`, '', a.label, a.action]
    if (a.amount_text) lines.push(`Amount · ${a.amount_text}`)
    if (a.destination) lines.push(`To · ${a.destination}`)
    if (a.card_url) lines.push(a.card_url)

    // Only suggest commands that round-trip without becoming feedback or a rename.
    const label = a.label.trim().replace(/\s+/g, ' ')
    const safe = label.length <= 36 && !/^(name|rename)$/i.test(label)
        && ['yes', 'no'].every(word => parseReply(`${word} ${label}`)?.label === label.toLowerCase())
    lines.push('', safe ? `Reply “yes ${label}” or “no ${label}”.` : 'Review this decision in Dock.')
    return lines.join('\n')
}

// ---------------------------------------------------------------- Dock -> Dinghy events

/** Closures inside this window after the first are not re-announced. */
const CLOSE_NOTICE_WINDOW_MS = 120_000

export interface DockEvent {
    event_id: string
    type: string
    link_ref: string
    workspace_id: string
    data: Record<string, unknown>
}

export type DockEventOutcome = 'applied' | 'duplicate' | 'unknown_link' | 'ignored'

function str(v: unknown, max: number): string | null {
    if (typeof v !== 'string') return null
    const t = v.trim()
    return t ? t.slice(0, max) : null
}

export async function applyDockEvent(deps: DockDeps, event: DockEvent): Promise<DockEventOutcome> {
    const fresh = await deps.store.recordEvent(event.event_id)
    if (!fresh) return 'duplicate'

    const link = await deps.store.getLinkByRef(event.link_ref)
    if (!link || link.status !== 'linked' || link.workspace_ref !== event.workspace_id) return 'unknown_link'
    const chat = link.chat_guid
    const d = event.data ?? {}

    switch (event.type) {
        case 'approval.requested': {
            const id = str(d.approval_id, 80)
            const label = str(d.label, 80)
            const action = str(d.action, 300)
            const hash = str(d.details_hash, 128)
            const expires = str(d.expires_at, 40)
            if (!id || !label || !action || !hash || !expires || Number.isNaN(Date.parse(expires))) return 'ignored'
            const row = {
                id,
                chat_guid: chat,
                label,
                action,
                amount_text: str(d.amount_text, 80),
                destination: str(d.destination, 200),
                details_hash: hash,
                card_url: str(d.card_url, 500),
                expires_at: new Date(expires).toISOString(),
            }
            // A decided approval never returns to 'pending' from a late or repeated Dock event.
            const before = await deps.store.getApproval(id)
            if (before && (before.chat_guid !== chat || before.status !== 'pending')) return 'ignored'
            await deps.store.upsertApproval(row)
            const saved = await deps.store.getApproval(id)
            if (!saved || saved.chat_guid !== chat || saved.details_hash !== hash || saved.status !== 'pending') return 'ignored'
            await deps.send(chat, approvalCard(link.chief_name, { ...saved, shown_hash: null } as DockApprovalRow))
            await deps.store.setShownHash(id, hash)
            return 'applied'
        }
        case 'approval.closed': {
            const id = str(d.approval_id, 80)
            if (!id) return 'ignored'
            const before = await deps.store.getApproval(id)
            if (!before || before.chat_guid !== chat) return 'ignored'
            const moved = await deps.store.transitionApproval(id, ['pending', 'decision_queued'], { status: 'closed', resolved: true })
            if (!moved) return 'applied'
            // One closure in a burst is news; the rest are noise. Say which one, and what is still waiting.
            const since = new Date(Date.now() - CLOSE_NOTICE_WINDOW_MS).toISOString()
            const recent = await deps.store.countClosedSince(chat, since)
            if (recent > 1) return 'applied'
            const remaining = (await deps.store.listApprovals(chat)).length
            const what = before?.action ? `: ${before.action.length > 90 ? `${before.action.slice(0, 89)}…` : before.action}` : ''
            const tail = remaining > 0 ? ` ${remaining} still waiting.` : ''
            await deps.send(chat, `Closed in Dock${what}.${tail}`)
            return 'applied'
        }
        case 'run.update': {
            const text = str(d.text, MAX_RUN_TEXT)
            if (!text) return 'ignored'
            const who = str(d.agent_name, 40) ?? link.chief_name
            await deps.send(chat, `${who} · Dock\n${text}`)
            return 'applied'
        }
        case 'chief.renamed': {
            const newName = str(d.new_name, 40)
            const oldName = str(d.old_name, 40) ?? link.chief_name
            if (!newName || newName === link.chief_name) return 'ignored'
            // Routing keeps the old name until the user confirms the new one.
            await deps.store.setChiefName(chat, null, newName)
            await deps.send(
                chat,
                `Dock renamed ${oldName} to ${newName}. Reply yes rename to start routing @${newName} to Dock, or no rename to keep ${oldName}.`
            )
            return 'applied'
        }
        case 'link.revoked': {
            await deps.store.markUnlinked(chat)
            // Dock severed the link: drop any "Always allow" memory with it.
            await deps.store.deleteGrants(chat)
            await deps.send(chat, 'Dock unlinked this chat. Dinghy stays as it was.')
            return 'applied'
        }
        default:
            return 'ignored'
    }
}

// ---------------------------------------------------------------- offline queue

/**
 * Replays queued Dock requests, oldest first per chat. Approval decisions are re-checked against the
 * approval before sending: an expired, changed, or already-decided approval is never sent. Returns the
 * number of rows it sent.
 */
export async function drainDockQueue(deps: DockDeps): Promise<number> {
    const now = nowOf(deps)
    const rows = await deps.store.listQueued(200)
    const due = dueQueueHeads(rows, now)
    let sent = 0
    for (const row of due) {
        const locked = await deps.store.lockQueueRow(row.id, new Date(now + QUEUE_LOCK_MS).toISOString())
        if (!locked) continue
        const ok = await sendQueued(deps, row, now)
        if (ok) sent++
    }
    return sent
}

async function failQueued(deps: DockDeps, row: DockQueueRow, status: 'dropped' | 'failed', error: string | null): Promise<void> {
    await deps.store.updateQueueRow(row.id, { status, last_error: error, locked_until: null })
}

async function retryLater(deps: DockDeps, row: DockQueueRow, now: number, error: string): Promise<boolean> {
    const attempts = row.attempts + 1
    if (attempts >= QUEUE_MAX_ATTEMPTS) {
        await failQueued(deps, row, 'failed', error)
        return false
    }
    await deps.store.updateQueueRow(row.id, {
        attempts,
        next_attempt_at: new Date(now + queueBackoffMs(attempts)).toISOString(),
        locked_until: null,
        last_error: error,
    })
    return false
}

async function sendQueued(deps: DockDeps, row: DockQueueRow, now: number): Promise<boolean> {
    if (Date.parse(row.expires_at) <= now) {
        await failQueued(deps, row, 'dropped', 'expired')
        if (row.kind === 'approval_decision') {
            await deps.store.transitionApproval(String(row.payload.approval_id), ['decision_queued'], { status: 'expired', resolved: true })
        }
        await deps.send(row.chat_guid, errorLine('expired'))
        return false
    }
    const link = await deps.store.getLinkByChat(row.chat_guid)
    if (!link) {
        await failQueued(deps, row, 'dropped', 'unlinked')
        return false
    }
    if (row.kind === 'run') {
        const token = decryptTokenFromDb(link.token_ciphertext)
        const p = row.payload as { agent: string; message: string; client_message_id: string }
        const res = await dockApi.submitRun(link.dock_base_url, token, null, p.message, p.client_message_id, deps.fetchImpl)
        if (res.ok) {
            await deps.store.updateQueueRow(row.id, { status: 'sent', sent_at: new Date(now).toISOString(), locked_until: null })
            await deps.send(row.chat_guid, `Sent to ${res.data.agent_name || p.agent}.`)
            return true
        }
        if (res.kind === 'unreachable') return retryLater(deps, row, now, 'unreachable')
        await failQueued(deps, row, 'failed', res.kind)
        await deps.send(row.chat_guid, runErrorLine(res.kind))
        return false
    }

    // approval_decision: the approval must still be waiting for this decision, unexpired, same details.
    const approvalId = String(row.payload.approval_id)
    const decision = row.payload.decision
    const expectedHash = String(row.payload.expected_details_hash)
    const queuedFeedback = typeof row.payload.feedback === 'string' && row.payload.feedback.trim() ? row.payload.feedback.trim() : undefined
    const approval = await deps.store.getApproval(approvalId)
    if (!approval || approval.chat_guid !== row.chat_guid || (decision !== 'approve' && decision !== 'reject') || approval.decision !== decision) {
        await failQueued(deps, row, 'dropped', 'unconfirmed')
        await deps.send(row.chat_guid, uncertainDecision)
        return false
    }
    const check = replayCheck(toView(approval), expectedHash, now)
    if (check !== 'send') {
        if (check === 'expired') {
            await deps.store.transitionApproval(approvalId, ['decision_queued'], { status: 'expired', resolved: true })
            await deps.send(row.chat_guid, errorLine('expired'))
        } else if (check === 'changed') {
            await deps.store.transitionApproval(approvalId, ['decision_queued'], { status: 'pending' })
            await deps.store.setShownHash(approvalId, null)
            await deps.send(row.chat_guid, errorLine('changed'))
        }
        await failQueued(deps, row, 'dropped', check)
        return false
    }
    return sendDecision(deps, link, approval, decision, queuedFeedback, row)
}
