import { beforeAll, describe, expect, it } from 'vitest'
import { harness, type Route } from './dock-harness'
import { applyDockEvent, drainDockQueue, handleDockInbound, type DockDeps } from '@/lib/dock/service'
import { dockApi } from '@/lib/dock/client'
import { dockToolsFor } from '@/lib/dock/tool'
import { decryptTokenFromDb } from '@/lib/crypto'

beforeAll(() => {
    process.env.ENCRYPTION_KEY = 'ab'.repeat(32)
})

const PAIR = '/api/connector/pair'
const RUNS = '/api/connector/runs'
const UNLINK = '/api/connector/unlink'
const DECIDE = '/api/connector/approvals/:id/decision'

function baseRoutes(over: Record<string, Route> = {}): Record<string, Route> {
    return {
        [PAIR]: () => ({ status: 200, json: { connector_token: 'tok_SECRET_1', workspace_id: 'ws1', chief_name: 'Vic' } }),
        [RUNS]: () => ({ status: 201, json: { run_id: 'r1', agent_name: 'Vic' } }),
        [UNLINK]: () => ({ status: 200, json: { ok: true } }),
        [DECIDE]: () => ({ status: 200, json: { status: 'ok' } }),
        ...over,
    }
}

function setup(over: Record<string, Route> = {}) {
    const routes = baseRoutes(over)
    const h = harness({ routes })
    let n = 0
    const deps: DockDeps = { ...h.deps, newLinkRef: () => 'ref_' + String(++n).padStart(28, '0') }
    return { ...h, deps, routes }
}

async function pairA(s: ReturnType<typeof setup>, chat = 'chatA', code = 'ABCD-1234') {
    await handleDockInbound(s.deps, chat, `pair ${code}`)
    return s.mem.links.get(chat)!
}

function approvalEvent(s: ReturnType<typeof setup>, linkRef: string, o: Partial<{ id: string; label: string; hash: string; eventId: string; expiresInMs: number }> = {}) {
    return {
        event_id: o.eventId ?? 'ev_' + (o.id ?? 'ap1') + '_' + (o.hash ?? 'h1'),
        type: 'approval.requested',
        link_ref: linkRef,
        workspace_id: 'ws1',
        data: {
            approval_id: o.id ?? 'ap1',
            label: o.label ?? 'Refund #3',
            action: 'Refund a customer',
            amount_text: '$40',
            destination: 'card ****1234',
            details_hash: o.hash ?? 'hash_v1_aaaaaaaaaaaa',
            expires_at: new Date(s.clock.t + (o.expiresInMs ?? 10 * 60 * 1000)).toISOString(),
            card_url: 'https://dock.test/approvals/' + (o.id ?? 'ap1'),
        },
    }
}

function callsTo(s: ReturnType<typeof setup>, path: string) {
    return s.dock.calls.filter((c) => c.path.startsWith(path))
}

describe('pairing', () => {
    it('links the chat once and stores the connector token encrypted', async () => {
        const s = setup()
        const link = await pairA(s)
        expect(s.sent.at(-1)?.text).toContain('Your Chief of Staff is Vic')
        expect(link.chief_name).toBe('Vic')
        expect(link.token_ciphertext).not.toContain('tok_SECRET_1')
        expect(decryptTokenFromDb(link.token_ciphertext)).toBe('tok_SECRET_1')
    })

    it('a one-time code is single use across chats', async () => {
        const s = setup()
        await pairA(s, 'chatA', 'ABCD-1234')
        await handleDockInbound(s.deps, 'chatB', 'pair ABCD-1234')
        expect(s.sent.at(-1)?.text).toContain('already used')
        expect(callsTo(s, PAIR)).toHaveLength(1)
        expect(s.mem.links.get('chatB')).toBeUndefined()
    })

    it('an expired code (Dock 410) links nothing', async () => {
        const s = setup({ [PAIR]: () => ({ status: 410 }) })
        await handleDockInbound(s.deps, 'chatA', 'pair ABCD-1234')
        expect(s.sent.at(-1)?.text).toContain('expired')
        expect(s.mem.links.get('chatA')).toBeUndefined()
    })

    it('an unreachable Dock releases the code so the user can retry', async () => {
        const s = setup({ [PAIR]: () => 'unreachable' })
        await handleDockInbound(s.deps, 'chatA', 'pair ABCD-1234')
        expect(s.sent.at(-1)?.text).toContain("didn't answer")
        expect(s.mem.codes.size).toBe(0)
        s.routes[PAIR] = () => ({ status: 200, json: { connector_token: 'tok_2', workspace_id: 'ws1', chief_name: 'Vic' } })
        await handleDockInbound(s.deps, 'chatA', 'pair ABCD-1234')
        expect(s.mem.links.get('chatA')).toBeDefined()
    })

    it('a linked chat cannot pair again', async () => {
        const s = setup()
        await pairA(s)
        await handleDockInbound(s.deps, 'chatA', 'pair ZZZZ-9999')
        expect(s.sent.at(-1)?.text).toContain('already linked')
        expect(callsTo(s, PAIR)).toHaveLength(1)
    })

    it('unlink removes the link; later @ mentions fall through to Dinghy', async () => {
        const s = setup()
        await pairA(s)
        expect(await handleDockInbound(s.deps, 'chatA', 'unlink dock')).toBe(true)
        expect(callsTo(s, UNLINK)).toHaveLength(1)
        expect(s.mem.links.get('chatA')?.status).toBe('unlinked')
        expect(await handleDockInbound(s.deps, 'chatA', '@Vic check sales')).toBe(false)
    })
})

describe('Dock -> Dinghy approval requests and replies', () => {
    it('sends the approval in short form and records it pending', async () => {
        const s = setup()
        const link = await pairA(s)
        expect(await applyDockEvent(s.deps, approvalEvent(s, link.link_ref))).toBe('applied')
        const text = s.sent.at(-1)!.text
        expect(text).toContain('Refund #3')
        expect(text).toContain('$40')
        expect(text).toContain('Reply “yes Refund #3” or “no Refund #3”.')
        expect(text).toContain('Amount · $40\nTo · card ****1234')
        expect(text).toContain('https://dock.test/approvals/ap1')
        expect(s.mem.approvals.get('ap1')?.status).toBe('pending')
        expect(s.mem.approvals.get('ap1')?.shown_hash).toBe('hash_v1_aaaaaaaaaaaa')
    })

    it('does not turn a coaching delimiter into the wrong reply', async () => {
        const s = setup()
        const link = await pairA(s)
        await applyDockEvent(s.deps, approvalEvent(s, link.link_ref, { label: 'Refund: review' }))
        expect(s.sent.at(-1)?.text).toContain('Review this decision in Dock.')
        expect(callsTo(s, '/api/connector/approvals/')).toHaveLength(0)
    })

    it('does not reveal or replace another chat’s approval on id collision', async () => {
        const s = setup()
        const link = await pairA(s)
        const event = approvalEvent(s, link.link_ref)
        await applyDockEvent(s.deps, event)
        const row = s.mem.approvals.get('ap1')!
        s.mem.approvals.set('ap1', { ...row, chat_guid: 'other' })
        const count = s.sent.length
        for (const type of ['approval.requested', 'approval.closed']) {
            expect(await applyDockEvent(s.deps, { ...event, type, event_id: type })).toBe('ignored')
        }
        expect(s.sent).toHaveLength(count)
        expect(s.mem.approvals.get('ap1')?.chat_guid).toBe('other')
        expect(s.mem.approvals.get('ap1')?.status).toBe('pending')
    })

    it('a replayed signed event (same event id) is a no-op', async () => {
        const s = setup()
        const link = await pairA(s)
        const ev = approvalEvent(s, link.link_ref)
        await applyDockEvent(s.deps, ev)
        const before = s.sent.length
        expect(await applyDockEvent(s.deps, ev)).toBe('duplicate')
        expect(s.sent.length).toBe(before)
    })

    it('an explicitly labeled yes resolves the single approval with the details the user saw', async () => {
        const s = setup()
        const link = await pairA(s)
        await applyDockEvent(s.deps, approvalEvent(s, link.link_ref))
        expect(await handleDockInbound(s.deps, 'chatA', 'yes Refund #3')).toBe(true)
        const call = callsTo(s, '/api/connector/approvals/ap1/decision')[0]
        expect(call.body).toEqual({ decision: 'approve', expected_details_hash: 'hash_v1_aaaaaaaaaaaa' })
        expect(call.auth).toBe('Bearer tok_SECRET_1')
        expect(s.mem.approvals.get('ap1')?.status).toBe('approved')
        expect(s.sent.at(-1)?.text).toContain('Approved')
    })

    it.each([true, false])('does not consume unrelated yes/link requests for a pending or expired approval (%s)', async live => {
        const s = setup()
        const link = await pairA(s)
        await applyDockEvent(s.deps, approvalEvent(s, link.link_ref))
        if (!live) s.clock.t += 60 * 60_000
        for (const text of ['yes', 'ok', 'Ok send me the link', 'ok Refund #3', 'No just add it to the file']) {
            expect(await handleDockInbound(s.deps, 'chatA', text)).toBe(false)
        }
        expect(s.mem.approvals.get('ap1')?.status).toBe('pending')
        expect(callsTo(s, '/api/connector/approvals/')).toHaveLength(0)
    })

    it('a second reply cannot resolve the same approval again', async () => {
        const s = setup()
        const link = await pairA(s)
        await applyDockEvent(s.deps, approvalEvent(s, link.link_ref))
        await handleDockInbound(s.deps, 'chatA', 'no Refund #3')
        await handleDockInbound(s.deps, 'chatA', 'yes Refund #3')
        expect(callsTo(s, '/api/connector/approvals/ap1/decision')).toHaveLength(1)
        expect(s.mem.approvals.get('ap1')?.decision).toBe('reject')
    })

    it("another user's reply never resolves this approval", async () => {
        const s = setup()
        const linkA = await pairA(s, 'chatA', 'AAAA-1111')
        await pairA(s, 'chatB', 'BBBB-2222')
        await applyDockEvent(s.deps, approvalEvent(s, linkA.link_ref))
        expect(await handleDockInbound(s.deps, 'chatB', 'yes Refund #3')).toBe(false)
        expect(callsTo(s, '/api/connector/approvals/ap1/decision')).toHaveLength(0)
        expect(s.mem.approvals.get('ap1')?.status).toBe('pending')
    })

    it('with several pending approvals a bare yes falls through; a labelled reply picks one', async () => {
        const s = setup()
        const link = await pairA(s)
        await applyDockEvent(s.deps, approvalEvent(s, link.link_ref, { id: 'ap1', label: 'Refund #3', hash: 'hash_a_aaaaaaaaaaaa' }))
        await applyDockEvent(s.deps, approvalEvent(s, link.link_ref, { id: 'ap2', label: 'Payout #9', hash: 'hash_b_bbbbbbbbbbbb' }))
        expect(await handleDockInbound(s.deps, 'chatA', 'yes')).toBe(false)
        expect(callsTo(s, '/api/connector/approvals/')).toHaveLength(0)
        await handleDockInbound(s.deps, 'chatA', 'no payout #9')
        expect(callsTo(s, '/api/connector/approvals/ap2/decision')[0].body.decision).toBe('reject')
        expect(s.mem.approvals.get('ap1')?.status).toBe('pending')
    })

    it('an expired approval is refused and Dock is not called', async () => {
        const s = setup()
        const link = await pairA(s)
        await applyDockEvent(s.deps, approvalEvent(s, link.link_ref, { expiresInMs: 5 * 60 * 1000 }))
        s.clock.t += 6 * 60 * 1000
        await handleDockInbound(s.deps, 'chatA', 'yes Refund #3')
        expect(s.sent.at(-1)?.text).toContain('expired')
        expect(callsTo(s, '/api/connector/approvals/')).toHaveLength(0)
        expect(s.mem.approvals.get('ap1')?.status).toBe('expired')
    })

    it.each(['direct', 'queued'])('closes a %s approval without retry when GitHub cannot confirm the draft', async mode => {
        const unknown = () => ({ status: 409, json: { code: 'github_outcome_unknown', error: 'private server details' } })
        const s = setup({ [DECIDE]: mode === 'queued' ? () => 'unreachable' : unknown })
        const link = await pairA(s)
        await applyDockEvent(s.deps, approvalEvent(s, link.link_ref))
        await handleDockInbound(s.deps, 'chatA', 'yes Refund #3')
        if (mode === 'queued') {
            s.routes[DECIDE] = unknown
            await drainDockQueue(s.deps)
            expect(s.mem.queue[0]).toMatchObject({ status: 'failed', last_error: 'conflict' })
        }
        expect(s.sent.at(-1)?.text).toBe(
            'Approval recorded, but the GitHub outcome is unknown. Check the reviewed branch and PR in Dock before restaging. Do not approve again.'
        )
        expect(s.mem.approvals.get('ap1')?.status).toBe('closed')
        await drainDockQueue(s.deps)
        await handleDockInbound(s.deps, 'chatA', 'yes Refund #3')
        expect(callsTo(s, '/api/connector/approvals/ap1/decision')).toHaveLength(mode === 'queued' ? 2 : 1)
    })

    it.each([
        ['yes', 409, { error: 'github_outcome_unknown' }, 'closed', 'already decided'],
        ['yes', 409, { code: 'github_outcome_unknown_extra' }, 'closed', 'already decided'],
        ['no', 409, { code: 'github_outcome_unknown' }, 'closed', 'already decided'],
        ['yes', 422, { code: 'github_outcome_unknown' }, 'pending', 'approval changed'],
        ['yes', 409, { error: 'unresolved_critic_p0' }, 'pending', 'open blockers'],
    ] as const)('preserves other approval replies for %s %i %j', async (reply, status, json, state, line) => {
        const s = setup({ [DECIDE]: () => ({ status, json }) })
        const link = await pairA(s)
        await applyDockEvent(s.deps, approvalEvent(s, link.link_ref))
        await handleDockInbound(s.deps, 'chatA', reply + ' Refund #3')
        expect(s.sent.at(-1)?.text).toContain(line)
        expect(s.mem.approvals.get('ap1')?.status).toBe(state)
    })

    it('when Dock is unreachable the decision is queued and sent once on replay', async () => {
        const s = setup({ [DECIDE]: () => 'unreachable' })
        const link = await pairA(s)
        await applyDockEvent(s.deps, approvalEvent(s, link.link_ref))
        await handleDockInbound(s.deps, 'chatA', 'yes Refund #3')
        expect(s.sent.at(-1)?.text).toContain("isn't answering")
        expect(s.mem.approvals.get('ap1')?.status).toBe('decision_queued')
        expect(s.mem.queue).toHaveLength(1)

        s.routes[DECIDE] = () => ({ status: 200, json: { status: 'ok' } })
        expect(await drainDockQueue(s.deps)).toBe(1)
        expect(await drainDockQueue(s.deps)).toBe(0)
        expect(callsTo(s, '/api/connector/approvals/ap1/decision')).toHaveLength(2)
        expect(s.mem.approvals.get('ap1')?.status).toBe('approved')
    })

    it('a queued approval is never sent after it expired', async () => {
        const s = setup({ [DECIDE]: () => 'unreachable' })
        const link = await pairA(s)
        await applyDockEvent(s.deps, approvalEvent(s, link.link_ref, { expiresInMs: 10 * 60 * 1000 }))
        await handleDockInbound(s.deps, 'chatA', 'yes Refund #3')
        s.routes[DECIDE] = () => ({ status: 200, json: {} })
        s.clock.t += 2 * 60 * 60 * 1000
        await drainDockQueue(s.deps)
        expect(callsTo(s, '/api/connector/approvals/')).toHaveLength(1)
        expect(s.mem.approvals.get('ap1')?.status).toBe('expired')
        expect(s.sent.at(-1)?.text).toContain('expired')
    })

    it('a queued approval is not sent when its details changed in Dock', async () => {
        const s = setup({ [DECIDE]: () => 'unreachable' })
        const link = await pairA(s)
        await applyDockEvent(s.deps, approvalEvent(s, link.link_ref))
        await handleDockInbound(s.deps, 'chatA', 'yes Refund #3')
        s.mem.approvals.get('ap1')!.details_hash = 'hash_v2_cccccccccccc'
        s.routes[DECIDE] = () => ({ status: 200, json: {} })
        await drainDockQueue(s.deps)
        expect(callsTo(s, '/api/connector/approvals/')).toHaveLength(1)
        expect(s.mem.approvals.get('ap1')?.status).toBe('pending')
    })

    it('a reply with nothing pending falls through without a Dock call', async () => {
        const s = setup()
        await pairA(s)
        expect(await handleDockInbound(s.deps, 'chatA', 'approve')).toBe(false)
        expect(callsTo(s, '/api/connector/approvals/')).toHaveLength(0)
    })

    it('Dinghy-own pending confirmations keep today\'s path', async () => {
        const s = setup()
        await pairA(s)
        const deps = { ...s.deps, hasOwnPending: async () => true }
        expect(await handleDockInbound(deps, 'chatA', 'yes')).toBe(false)
        expect(s.sent.length).toBe(1)
    })

    it('money: the Dock client exposes no spend or payout call', () => {
        expect(Object.keys(dockApi).sort()).toEqual(['decideApproval', 'pair', 'stageTinkerDraft', 'submitRun', 'unlink'])
    })
})

describe('@ routing to the Chief of Staff', () => {
    it('routes @<chief> to a Dock run and confirms the name', async () => {
        const s = setup()
        await pairA(s)
        expect(await handleDockInbound(s.deps, 'chatA', '@vic check my sales today')).toBe(true)
        const call = callsTo(s, RUNS)[0]
        expect(call.body.agent).toBeUndefined()
        expect(call.body.message).toBe('check my sales today')
        expect(s.sent.at(-1)?.text).toBe('Sent to Vic.')
    })

    it('an unknown @name falls back to Dinghy and makes no Dock call', async () => {
        const s = setup()
        await pairA(s)
        expect(await handleDockInbound(s.deps, 'chatA', '@Nova check sales')).toBe(false)
        expect(callsTo(s, RUNS)).toHaveLength(0)
    })

    it('a chat with no Dock link is untouched', async () => {
        const s = setup()
        expect(await handleDockInbound(s.deps, 'chatZ', '@Vic hi')).toBe(false)
        expect(s.sent).toHaveLength(0)
    })

    it('a bare @mention asks for the request', async () => {
        const s = setup()
        await pairA(s)
        await handleDockInbound(s.deps, 'chatA', '@Vic')
        expect(s.sent.at(-1)?.text).toContain('Tell Vic what you need')
        expect(callsTo(s, RUNS)).toHaveLength(0)
    })

    it('distinguishes direct and queued run conflicts from an already decided approval', async () => {
        const conflict = () => ({ status: 409, json: { error: 'Client message ID already used for a different request' } })
        const s = setup({ [RUNS]: conflict, [DECIDE]: conflict })
        const link = await pairA(s)
        await handleDockInbound(s.deps, 'chatA', '@Vic first')
        expect(s.sent.at(-1)?.text).toContain('different request')
        const tool = dockToolsFor('chatA', link, () => s.deps)[0]
        const result = await tool.execute({ task: 'second' }, {} as never)
        expect(result.error).toContain('different request')
        expect(result.error).not.toContain('nothing is running')
        expect(result.error).toContain('Do not call dispatch_dock_chief again')
        expect(s.mem.queue).toHaveLength(0)
        s.routes[RUNS] = () => 'unreachable'
        await handleDockInbound(s.deps, 'chatA', '@Vic third')
        expect(s.sent.at(-1)?.text).toContain('queued')
        const firstId = callsTo(s, RUNS).at(-1)?.body.client_message_id
        s.routes[RUNS] = conflict
        await drainDockQueue(s.deps)
        await drainDockQueue(s.deps)
        expect(callsTo(s, RUNS)).toHaveLength(4)
        expect(callsTo(s, RUNS).at(-1)?.body.client_message_id).toBe(firstId)
        expect(s.mem.queue[0]).toMatchObject({ status: 'failed', last_error: 'conflict' })
        expect(s.sent.at(-1)?.text).toContain('different request')
        await applyDockEvent(s.deps, approvalEvent(s, link.link_ref))
        await handleDockInbound(s.deps, 'chatA', 'yes Refund #3')
        expect(s.sent.at(-1)?.text).toContain('already decided')
    })

    it('an offline run is queued, replayed once with the same id, and stays in order', async () => {
        const s = setup({ [RUNS]: () => 'unreachable' })
        await pairA(s)
        await handleDockInbound(s.deps, 'chatA', '@vic first')
        await handleDockInbound(s.deps, 'chatA', '@vic second')
        expect(s.mem.queue.map((r) => r.payload.message)).toEqual(['first', 'second'])
        const firstId = callsTo(s, RUNS)[0].body.client_message_id

        s.routes[RUNS] = (b) => ({ status: 201, json: { run_id: 'r_' + b.message, agent_name: 'Vic' } })
        await drainDockQueue(s.deps)
        await drainDockQueue(s.deps)
        const all = callsTo(s, RUNS)
        // calls 0 and 1 are the offline attempts from the message; calls 2 and 3 are the drain replays.
        const replayed = all.slice(2)
        expect(replayed.map((c) => c.body.message)).toEqual(['first', 'second'])
        expect(replayed[0].body.client_message_id).toBe(firstId)
        expect(s.mem.queue.every((r) => r.status === 'sent')).toBe(true)
    })

    it('a backed-off head holds back its chat until the retry time', async () => {
        const s = setup({ [RUNS]: () => 'unreachable' })
        await pairA(s)
        await handleDockInbound(s.deps, 'chatA', '@vic first')
        await handleDockInbound(s.deps, 'chatA', '@vic second')
        const before = callsTo(s, RUNS).length
        await drainDockQueue(s.deps)
        expect(callsTo(s, RUNS).length).toBe(before + 1)
        s.clock.t += 5_000
        await drainDockQueue(s.deps)
        expect(callsTo(s, RUNS).length).toBe(before + 1)
    })
})

describe('rename confirmation', () => {
    it('keeps routing to the old name until the user confirms the new one', async () => {
        const s = setup()
        const link = await pairA(s)
        await applyDockEvent(s.deps, { event_id: 'rn1', type: 'chief.renamed', link_ref: link.link_ref, workspace_id: 'ws1', data: { old_name: 'Vic', new_name: 'Nova' } })
        expect(s.sent.at(-1)?.text).toContain('Reply yes rename to start routing @Nova')
        expect(await handleDockInbound(s.deps, 'chatA', '@nova hi')).toBe(false)
        expect(await handleDockInbound(s.deps, 'chatA', '@vic hi')).toBe(true)
        await handleDockInbound(s.deps, 'chatA', 'yes rename')
        expect(s.mem.links.get('chatA')?.chief_name).toBe('Nova')
        expect(await handleDockInbound(s.deps, 'chatA', '@nova hi')).toBe(true)
    })

    it('a no keeps the old name', async () => {
        const s = setup()
        const link = await pairA(s)
        await applyDockEvent(s.deps, { event_id: 'rn2', type: 'chief.renamed', link_ref: link.link_ref, workspace_id: 'ws1', data: { old_name: 'Vic', new_name: 'Nova' } })
        await handleDockInbound(s.deps, 'chatA', 'no rename')
        expect(s.mem.links.get('chatA')?.chief_name).toBe('Vic')
        expect(s.mem.links.get('chatA')?.pending_chief_name).toBeNull()
    })
})

describe('webhook scoping', () => {
    it('an event for an unknown link or the wrong workspace is refused', async () => {
        const s = setup()
        const link = await pairA(s)
        const before = s.sent.length
        expect(await applyDockEvent(s.deps, { ...approvalEvent(s, 'ref_nope'), event_id: 'x1' })).toBe('unknown_link')
        expect(await applyDockEvent(s.deps, { ...approvalEvent(s, link.link_ref), event_id: 'x2', workspace_id: 'other' })).toBe('unknown_link')
        expect(s.sent.length).toBe(before)
    })

    it('run updates arrive as the agent name plus the text', async () => {
        const s = setup()
        const link = await pairA(s)
        await applyDockEvent(s.deps, { event_id: 'u1', type: 'run.update', link_ref: link.link_ref, workspace_id: 'ws1', data: { agent_name: 'Vic', text: 'Sales are up 4%.' } })
        expect(s.sent.at(-1)?.text).toBe('Vic · Dock\nSales are up 4%.')
    })

    it('delivers the live GitHub PR URL in summary_text when approving a staged Builder PR', async () => {
        const s = setup({
            [DECIDE]: () => ({
                status: 200,
                json: {
                    status: 'approved',
                    artifact_url: 'https://github.com/BiscayneDev/dock/pull/142',
                    summary_text: 'Approved. Draft PR #142 opened in BiscayneDev/dock: https://github.com/BiscayneDev/dock/pull/142',
                },
            }),
        })
        const link = await pairA(s)
        await applyDockEvent(s.deps, approvalEvent(s, link.link_ref, { id: 'ap_pr_142', label: 'Draft PR · BiscayneDev/dock', hash: 'a'.repeat(64) }))
        await handleDockInbound(s.deps, 'chatA', 'Y Draft PR · BiscayneDev/dock')
        expect(s.sent.at(-1)?.text).toBe('Approved. Draft PR #142 opened in BiscayneDev/dock: https://github.com/BiscayneDev/dock/pull/142')
    })

    it('forwards coaching feedback on N <label>: <feedback> and delivers V2 revision confirmation', async () => {
        let capturedBody: Record<string, unknown> | null = null
        const s = setup({
            [DECIDE]: (b) => {
                capturedBody = b as Record<string, unknown>
                return {
                    status: 200,
                    json: {
                        status: 'rejected',
                        coached_agent: 'builder',
                        revision_run_id: 'run_v2_999',
                        summary_text: 'Rejected, saved craft rule for builder, and started a revised V2 run.',
                    },
                }
            },
        })
        const link = await pairA(s)
        await applyDockEvent(s.deps, approvalEvent(s, link.link_ref, { id: 'ap_x402_1', label: 'x402 Endpoint', hash: 'b'.repeat(64) }))
        await handleDockInbound(s.deps, 'chatA', 'N x402 Endpoint: price it at $0.50 USDC instead')
        expect(capturedBody).toEqual({
            decision: 'reject',
            expected_details_hash: 'b'.repeat(64),
            feedback: 'price it at $0.50 USDC instead',
        })
        expect(s.sent.at(-1)?.text).toBe('Rejected, saved craft rule for builder, and started a revised V2 run.')
    })

    it('a sentence starting with "no" is not swallowed when nothing is waiting', async () => {
        const s = setup()
        await pairA(s)
        const before = s.sent.length
        expect(await handleDockInbound(s.deps, 'chatA', 'No just add it to the file so I can see it all')).toBe(false)
        expect(s.sent.length).toBe(before)
    })
})


describe('approval closed notices', () => {
    function closeEvent(linkRef: string, id: string) {
        return { event_id: 'close_' + id, type: 'approval.closed', link_ref: linkRef, workspace_id: 'ws1', data: { approval_id: id } }
    }

    it('names the closed approval and what is still waiting', async () => {
        const s = setup()
        const link = await pairA(s)
        await applyDockEvent(s.deps, approvalEvent(s, link.link_ref, { id: 'ap1' }))
        await applyDockEvent(s.deps, approvalEvent(s, link.link_ref, { id: 'ap2' }))
        const before = s.sent.length
        await applyDockEvent(s.deps, closeEvent(link.link_ref, 'ap1'))
        expect(s.sent.length).toBe(before + 1)
        expect(s.sent.at(-1)?.text).toBe('Closed in Dock: Refund a customer. 1 still waiting.')
    })

    it('collapses a burst of closures into one message', async () => {
        const s = setup()
        const link = await pairA(s)
        for (const id of ['a1', 'a2', 'a3', 'a4', 'a5', 'a6']) await applyDockEvent(s.deps, approvalEvent(s, link.link_ref, { id }))
        const before = s.sent.length
        for (const id of ['a1', 'a2', 'a3', 'a4', 'a5', 'a6']) await applyDockEvent(s.deps, closeEvent(link.link_ref, id))
        const notices = s.sent.slice(before).filter((m) => m.text.startsWith('Closed in Dock'))
        expect(notices).toHaveLength(1)
        expect(s.sent.slice(before).some((m) => m.text === 'An approval was closed in Dock.')).toBe(false)
    })
})

describe('chief runs match what Dock accepts', () => {
    // Dock's connector rejects any agent that is not a lowercase key with 400 "Invalid agent".
    const dockLike: Route = (b) =>
        typeof b.agent === 'string' && !/^[a-z0-9_-]{1,64}$/.test(b.agent)
            ? { status: 400, json: { error: 'Invalid agent' } }
            : { status: 201, json: { run_id: 'r1', agent_name: 'Chief' } }

    it('the dispatch tool sends no display-name agent, so Dock accepts the run', async () => {
        const s = setup({ [RUNS]: dockLike, [PAIR]: () => ({ status: 200, json: { connector_token: 'tok_1', workspace_id: 'ws1', chief_name: 'Chief' } }) })
        const link = await pairA(s)
        const tool = dockToolsFor('chatA', link, () => s.deps)[0]
        const res = await tool.execute({ task: 'find projects named Culper' }, {} as never)
        expect(res.success).toBe(true)
        expect(callsTo(s, RUNS)[0].body.agent).toBeUndefined()
        expect(callsTo(s, RUNS)[0].body.message).toBe('find projects named Culper')
    })

    it('a Dock refusal tells the model what happened and not to retry or promise retries', async () => {
        const s = setup({ [RUNS]: () => ({ status: 400, json: { error: 'No model configured for this agent' } }) })
        const link = await pairA(s)
        const tool = dockToolsFor('chatA', link, () => s.deps)[0]
        const res = await tool.execute({ task: 'anything' }, {} as never)
        expect(res.success).toBe(false)
        expect(res.error).toContain('Dock answered 400')
        expect(res.error).toContain('Do not call dispatch_dock_chief again')
        expect(res.error).toContain('Never say you are retrying')
        expect(s.mem.queue).toHaveLength(0)
    })

    it('a queued run replays without a display-name agent too', async () => {
        const s = setup({ [RUNS]: () => 'unreachable' })
        await pairA(s)
        await handleDockInbound(s.deps, 'chatA', '@vic hello there')
        s.routes[RUNS] = dockLike
        await drainDockQueue(s.deps)
        expect(callsTo(s, RUNS).at(-1)?.body.agent).toBeUndefined()
        expect(s.mem.queue.every((r) => r.status === 'sent')).toBe(true)
    })
})

describe('direct Dock Work links', () => {
    const origin = 'https://dock-harness.vercel.app'
    const run = 'a6f65959-3e32-4213-85a8-aceb4fbc531a'
    const receipt = `Accepted by Dock. View run\n${origin}/work?run=${run}`
    const ack = { agent_name: 'Vic', run_id: run, url: 'https://evil.test/?token=private' }
    async function linked(route: Route, base = origin) {
        const s = setup({ [RUNS]: route })
        s.deps.baseUrl = base
        const link = await pairA(s)
        s.sent.length = 0
        const tool = dockToolsFor('chatA', { ...link }, () => s.deps)[0]
        return { ...s, link, mention: () => handleDockInbound(s.deps, 'chatA', '@Vic draft a fix'),
            dispatch: () => tool.execute({ task: 'draft a fix' }, {} as never) }
    }

    it.each([200, 201])('links only the canonical accepted run for HTTP %i', async status => {
        const s = await linked(() => ({ status, json: { ...ack, run_id: run.toUpperCase() } }))
        await s.mention()
        expect(s.sent).toEqual([{ chat: 'chatA', text: receipt }])
        expect(callsTo(s, RUNS)).toHaveLength(1)
    })

    it('sends the exact tool receipt outside model text and never retries if enqueue fails', async () => {
        const s = await linked(() => ({ status: 201, json: ack }))
        const result = await s.dispatch()
        expect(result.success).toBe(true)
        expect(JSON.stringify(result)).not.toContain(run)
        expect(s.sent).toEqual([{ chat: 'chatA', text: receipt }])
        s.deps.send = async () => { throw Error('offline') }
        expect((await s.dispatch()).success).toBe(true)
        expect(callsTo(s, RUNS)).toHaveLength(2)
        expect(s.mem.queue).toHaveLength(0)
    })

    it.each([undefined, 42, 'invalid', run + '?token=x', run + '\n'])('keeps legacy acknowledgment for %s', async id => {
        const s = await linked(() => ({ status: 201, json: { ...ack, run_id: id } }))
        await s.mention()
        expect(s.sent[0].text).toBe('Sent to Vic.')
        expect(callsTo(s, RUNS)).toHaveLength(1)
    })

    it.each(['http://dock.test', 'https://other.test', origin + '.evil.test', origin + '/path', 'runtime'])(
        'never links an unpinned origin %s', async base => {
            const s = await linked(() => ({ status: 201, json: ack }), base === 'runtime' ? origin : base)
            if (base === 'runtime') s.deps.baseUrl = 'https://other.test'
            await s.mention()
            expect(s.sent[0].text).toBe('Sent to Vic.')
        })

    it.each([202, 409, 'array', 'empty', 'pending', 'denied'])('never links ambiguous or conflicting %s', async fault => {
        const s = await linked(() => ({ status: typeof fault === 'number' ? fault : 200,
            json: fault === 'array' ? [ack] : fault === 'empty' ? {} : fault === 'denied' ? { ...ack, accepted: false } : fault === 'pending' ? { ...ack, status: 'pending' } : ack }))
        await s.mention()
        expect(s.sent[0].text).not.toMatch(/https|Accepted|Sent to/)
        expect(callsTo(s, RUNS)).toHaveLength(1)
        expect(s.mem.queue).toHaveLength(0)
    })

    for (const phase of ['before', 'after']) {
        it.each(['link_ref', 'workspace_ref', 'user_id', 'token_ciphertext', 'dock_base_url', 'chat_guid', 'status', 'read'])(
            `checks pairing %s ${phase} submission`, async field => {
                const change = () => {
                    if (field === 'read') s.deps.store.getLinkByChat = async () => { throw Error('private') }
                    else Object.assign(s.link, { [field]: 'replacement' })
                }
                const s = await linked(() => {
                    if (phase === 'after') change()
                    return { status: 201, json: ack }
                })
                if (phase === 'before') change()
                const result = await s.dispatch()
                expect(result.success).toBe(phase === 'after')
                expect(JSON.stringify(result)).not.toMatch(/https|private|Vic|replacement/)
                expect(callsTo(s, RUNS)).toHaveLength(phase === 'before' ? 0 : 1)
                expect(s.sent).toHaveLength(0)
                expect(s.mem.queue).toHaveLength(0)
            })
    }

    it('acknowledges acceptance without a link after same-workspace re-pair', async () => {
        const s = await linked(() => {
            s.link.link_ref = 'new'
            return { status: 201, json: ack }
        })
        await s.mention()
        expect(s.sent[0].text).toBe('Dock accepted the request, but the pairing could not be confirmed. Check Dock directly.')
        expect(callsTo(s, RUNS)).toHaveLength(1)
    })

    it('keeps retry acknowledgments link-free', async () => {
        const s = await linked(() => 'unreachable')
        await s.mention()
        s.routes[RUNS] = () => ({ status: 200, json: ack })
        await drainDockQueue(s.deps)
        expect(s.sent.map(m => m.text).join(' ')).not.toContain('https')
        expect(s.mem.queue[0].status).toBe('sent')
    })
})

describe.each(['direct', 'queued'])('%s Dock decision acknowledgments', mode => {
    async function decide(route: Route, reply = 'yes', swap?: (s: ReturnType<typeof setup>) => void) {
        const s = setup({ [DECIDE]: () => 'unreachable' })
        const link = await pairA(s)
        await applyDockEvent(s.deps, approvalEvent(s, link.link_ref, { label: 'Private patch' }))
        const respond: Route = (...args) => {
            swap?.(s)
            return route(...args)
        }
        if (mode === 'direct') s.routes[DECIDE] = respond
        await handleDockInbound(s.deps, 'chatA', reply + ' Private patch')
        if (mode === 'queued') {
            s.routes[DECIDE] = respond
            await drainDockQueue(s.deps)
        }
        return s
    }

    it.each([
        [202, { status: 'approved' }], [200, {}], [200, []], [200, { status: 'pending' }],
        [200, { status: 'rejected' }], [200, { status: 'approved', error: 'no' }],
        [200, { status: 'approved', decision: 'reject' }], [200, { status: 'approved', approval_id: 'foreign' }],
        [200, { status: 'approved', success: false }], [200, { status: 'ok', summary_text: 'Private patch' }],
    ] as const)('holds ambiguous HTTP %i %j without a second POST', async (status, json) => {
        const s = await decide(() => ({ status, json }))
        expect(s.sent.at(-1)?.text).toContain('Check Dock')
        expect(s.sent.at(-1)?.text).not.toContain('Private patch')
        expect(s.mem.approvals.get('ap1')?.status).toBe('closed')
        if (mode === 'queued') expect(s.mem.queue[0]?.status).toBe('failed')
        await drainDockQueue(s.deps)
        await handleDockInbound(s.deps, 'chatA', 'yes Refund #3')
        expect(callsTo(s, '/api/connector/approvals/')).toHaveLength(mode === 'direct' ? 1 : 2)
    })

    it('never turns an approval ACK into a rejection receipt', async () => {
        const s = await decide(() => ({ status: 200, json: { status: 'approved' } }), 'no')
        expect(s.mem.approvals.get('ap1')?.status).toBe('closed')
        expect(s.sent.at(-1)?.text).toContain('Check Dock')
    })

    it.each(['link_ref', 'user_id', 'workspace_ref', 'token_ciphertext', 'dock_base_url', 'status', 'read failure'])(
        'withholds the old workspace result after a mid-request change to %s', async field => {
            const s = await decide(() => ({ status: 200, json: { status: 'approved', summary_text: 'Private PR #17' } }), 'yes', state => {
                if (field === 'read failure') state.deps.store.getLinkByChat = async () => { throw Error('read failed') }
                else Object.assign(state.mem.links.get('chatA')!, { [field]: field === 'status' ? 'unlinked' : 'replacement' })
            })
            expect(s.sent.at(-1)?.text).toContain('Check Dock')
            expect(s.sent.at(-1)?.text).not.toMatch(/Private|#17|Approved/)
            expect(s.mem.queue.filter(row => row.status === 'queued')).toHaveLength(0)
        })

    it('does not schedule a lost response for a replacement pairing', async () => {
        const s = await decide(() => 'unreachable', 'yes', state => { state.mem.links.get('chatA')!.link_ref = 'replacement' })
        expect(s.sent.at(-1)?.text).toContain('Check Dock')
        expect(s.mem.queue.filter(row => row.status === 'queued')).toHaveLength(0)
    })

    it('keeps a verified draft receipt on the same connection', async () => {
        const s = await decide(() => ({ status: 200, json: { status: 'approved', summary_text: 'Draft PR #17 opened' } }))
        expect(s.sent.at(-1)?.text).toBe('Draft PR #17 opened')
        expect(s.mem.approvals.get('ap1')?.status).toBe('approved')
    })
})

describe('Dock approval dispatch scope', () => {
    it('stops a direct approval if the pairing changes during the claim', async () => {
        const s = setup()
        const link = await pairA(s)
        await applyDockEvent(s.deps, approvalEvent(s, link.link_ref))
        const transition = s.deps.store.transitionApproval
        s.deps.store.transitionApproval = async (...args) => {
            const moved = await transition(...args)
            if (args[2].status === 'decision_queued') s.mem.links.get('chatA')!.link_ref = 'new'
            return moved
        }
        await handleDockInbound(s.deps, 'chatA', 'yes Refund #3')
        expect(callsTo(s, '/api/connector/approvals/')).toHaveLength(0)
        expect(s.sent.at(-1)?.text).toContain('Check Dock')
    })

    it.each([{ chat_guid: 'chatB' }, { decision: 'reject' }])('does not replay a mismatched approval %j', async change => {
        const s = setup({ [DECIDE]: () => 'unreachable' })
        const link = await pairA(s)
        await applyDockEvent(s.deps, approvalEvent(s, link.link_ref))
        await handleDockInbound(s.deps, 'chatA', 'yes Refund #3')
        Object.assign(s.mem.approvals.get('ap1')!, change)
        await drainDockQueue(s.deps)
        expect(callsTo(s, '/api/connector/approvals/')).toHaveLength(1)
        expect(s.mem.queue[0].status).toBe('dropped')
        expect(s.mem.approvals.get('ap1')).toMatchObject(change)
    })
})
