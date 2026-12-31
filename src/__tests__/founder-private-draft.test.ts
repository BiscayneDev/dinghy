import { afterEach, describe, expect, it, vi } from 'vitest'
vi.mock('@/lib/data-portability/erasure-state', () => ({ assertAccountActive: vi.fn(async () => {}) }))
import { founderDraftTurn, classifyUserTurn } from '@/lib/spectrum/turn-class'
import { chat, chatWithTools } from '@/lib/spectrum/dinghy'
import { UI_DECISION_FLAG } from '@/lib/pages/catalogue'

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

describe('private founder drafts', () => {
    it('routes original founder examples without changing unrelated requests', () => {
        for (const brief of ['spin up an idea for folding lanterns', 'Dinghy, spin up a landing page design', 'spin up an internal GTM tracker']) {
            expect(founderDraftTurn(brief)).toBe(true)
            expect(classifyUserTurn(brief)).toBe('create')
        }
        for (const brief of ['what is a GTM tracker?', 'Do not create a landing page', 'build a landing page and deploy it',
            'make a GTM tracker using my CRM', 'design a page for my itinerary', 'spin up an idea and dispatch Chief']) {
            expect(founderDraftTurn(brief)).toBe(false)
        }
    })
    it('plain text-only creation receives useful draft instructions without a file or Dock dependency', async () => {
        const prompt = 'spin up an idea for folding lanterns'
        const draft = 'Concept: a folding lantern with a pleated shade. Validate the packed weight and light spread with a paper model.'
        vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init?: RequestInit) => {
            const body = JSON.parse(String(init?.body ?? '{}'))
            expect(JSON.stringify(body.messages)).toContain(prompt)
            expect(JSON.stringify(body.messages)).toContain('first validation step')
            return new Response(JSON.stringify({ choices: [{ message: { content: draft } }] }))
        }))
        expect(await chat([{ role: 'user', content: prompt }], {
            gatewayUrl: 'https://gateway.test', apiKey: 'test-key', model: 'auto', capabilities: { google: false, wallet: false },
        })).toBe(draft)
    })
    it('keeps non-publishing creator tools, passes the original request and forces attachment even on a model-requested link', async () => {
        vi.stubEnv(UI_DECISION_FLAG, '1')
        const execute = vi.fn(async () => ({ success: true, data: { note: 'file queued as an attachment' } }))
        const share = vi.fn(async () => ({ success: true }))
        const prompt = 'spin up an internal GTM tracker'
        let turn = 0
        vi.stubGlobal('fetch', vi.fn(async (url: unknown, init?: RequestInit) => {
            expect(String(url)).toContain('/v1/chat/completions')
            const body = JSON.parse(String(init?.body ?? '{}'))
            const messages = JSON.stringify(body.messages)
            expect(messages).toContain(prompt)
            expect(messages).toContain('For this first-draft founder request')
            expect(body.tools.map((t: {function: {name: string}}) => t.function.name)).toEqual(['create_file'])
            const message = turn++ === 0 ? {
                content: null,
                tool_calls: [{ id: 'file-1', type: 'function', function: { name: 'create_file',
                    arguments: JSON.stringify({title:'GTM tracker starter', body:'Initiative,Owner,Channel,Goal,Next action,Due,Stage\n,,,,,,',format:'csv',attach:false}) } }],
            } : { content: 'Here is an editable CSV starter with owners, channels, goals, next actions, due dates and stages. This is not a live tracker.' }
            return new Response(JSON.stringify({choices:[{finish_reason:'tool_calls' in message?'tool_calls':'stop',message}]}))
        }))
        const result = await chatWithTools([{role:'user',content:prompt}],
            { gatewayUrl:'https://gateway.test',apiKey:'test-key',model:'auto', sender:'owner',
                capabilities:{ google:false,wallet:false,files:true,dockChiefName:'Chief'} },
            [{name:'create_file',description:'file',inputSchema:{type:'object',properties:{title:{type:'string'},body:{type:'string'},format:{type:'string'},attach:{type:'boolean'}}},execute},
             {name:'dispatch_dock_chief',description:'dispatch',inputSchema:{type:'object'},execute:share}],
            {userId:'u-1',telegramId:0,telegramChatId:0,name:'Founder',timezone:'America/New_York',tokens:{}})
        expect(execute).toHaveBeenCalledTimes(1)
        expect((execute.mock.calls as unknown as [Record<string,unknown>][])[0][0]).toMatchObject({attach:true,format:'csv'})
        expect(share).not.toHaveBeenCalled()
        expect(result.reply).toContain('not a live tracker')
    })
})
