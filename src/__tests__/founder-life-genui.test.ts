import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/data-portability/erasure-state', () => ({ assertAccountActive: vi.fn(async () => {}) }))

import { selectDeliverable, deliverablePageError, contractNote } from '@/lib/files/deliverable-contract'
import { decideDeliverable } from '@/lib/files/deliverable-intent'
import { renderHtml } from '@/lib/files/render'
import { buildSystemPrompt, chatWithTools } from '@/lib/spectrum/dinghy'
import { UI_DECISION_FLAG } from '@/lib/pages/catalogue'

afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
})

describe('Dinghy Work + Life + Generative UI (Bachelor Party, Travel Plans & Interactive Pages)', () => {
    it('classifies bachelor party, founder offsite, and travel plan asks as structured itinerary deliverables', () => {
        expect(selectDeliverable([{ role: 'user', content: 'Help me plan my bachelor party in Austin for 8 guys' }])?.kind).toBe('itinerary')
        expect(selectDeliverable([{ role: 'user', content: 'Put a travel plan together for our Miami founder offsite' }])?.kind).toBe('itinerary')
        expect(selectDeliverable([{ role: 'user', content: 'Write a day-by-day itinerary for Tokyo' }])?.kind).toBe('itinerary')
        expect(selectDeliverable([{ role: 'user', content: 'What is an itinerary?' }])).toBeNull()
    })

    it('accepts Jev model-owned itinerary classification', async () => {
        const c = await decideDeliverable({
            gatewayUrl: 'https://gateway.test',
            apiKey: 'test-key',
            request: 'Help me plan my bachelor party in Cabo next month',
            context: '[]',
            fetch: vi.fn(async () =>
                new Response(
                    JSON.stringify({
                        provider: 'typesafe',
                        model: 'jev-1',
                        answers: { deliverable: { type: 'choice', choice: 'itinerary', confidence: 0.94, probabilities: { itinerary: 0.94 } } },
                    })
                )
            ),
        })
        expect(c?.kind).toBe('itinerary')
    })

    it('enforces structured day/stay/route/calc substance on bachelor-party & travel itinerary deliverables', () => {
        const contract = selectDeliverable([{ role: 'user', content: 'Help me plan my bachelor party in Austin' }])!
        expect(contractNote(contract)).toContain(':::calc')
        expect(contractNote(contract)).toContain(':::stay')
        // Rejects lazy prose
        expect(deliverablePageError(contract, { body: 'Austin has great BBQ and lake rentals.' }, [])).toContain('Itinerary contract')

        // Accepts rich Generative UI composition: countdown + stay + route + live bill split + interactive checklist
        const richBody = [
            ':::countdown',
            'Austin Bachelor Weekend | 2027-04-16 | Book East Austin villa; Lock boat charter; Confirm BBQ preorder',
            ':::',
            '',
            ':::stay',
            'East Austin Pool House | $1,200/night | 4.9 | East Cesar Chavez | Strict 10pm outdoor speaker rule | | https://example.com/austin-villa',
            'South Congress Boutique Hotel | $380/night | 4.7 | South Congress | Separate rooms instead of one house | | https://example.com/soco-hotel',
            ':::',
            '',
            '## Friday',
            '- 16:00 Check in at East Austin house and stock cooler',
            '- 19:30 Dinner at Suerte (East 6th)',
            '',
            ':::route',
            'East Austin Villa | Lake Travis Marina | Sprinter van | 38 min | 11am Saturday boat charter | https://maps.apple.com/?q=Lake+Travis',
            ':::',
            '',
            ':::calc',
            'split | 4800 | Alex, Sam, Jordan, Taylor, Chris, Pat, Morgan',
            ':::',
            '',
            ':::pages',
            JSON.stringify({
                version: 1,
                components: [
                    {
                        id: 'bachelor-checklist',
                        type: 'checklist',
                        title: 'Crew RSVP & Bookings',
                        rows: [
                            { id: 'villa', label: 'Put deposit on East Austin house', detail: 'Split 7 ways covering the groom' },
                            { id: 'boat', label: 'Confirm 4-hour Lake Travis pontoon', detail: 'Saturday 11:30am slot' },
                        ],
                    },
                ],
            }),
            ':::',
        ].join('\n')

        expect(deliverablePageError(contract, { body: richBody }, ['https://example.com/austin-villa'])).toBeNull()

        // Verify the rendered HTML actually mounts the countdown hero, stay cards, route timeline, live-editable split calculator, and sandboxed Pages checklist!
        const html = renderHtml({ title: 'Austin Bachelor Weekend', subtitle: '8 guys · April 16–18', body: richBody })
        expect(html).toContain('data-calc="split"')
        expect(html).toContain('7 people')
        expect(html).toContain('$685.71')
        expect(html).toContain('Lake Travis Marina')
        expect(html).toContain('Interactive page controls')
    })

    it('triggers Jev generate_ui coding worker for novel interactive life tools and auto-publishes the sandboxed UI', async () => {
        vi.stubEnv(UI_DECISION_FLAG, 'on')
        const createdBodies: string[] = []
        const createFile = {
            name: 'create_file',
            description: 'create_file',
            inputSchema: {},
            execute: vi.fn(async (input: { body: string }) => {
                createdBodies.push(input.body)
                return { success: true, data: { status: 'queued_for_delivery' } }
            }),
        }

        let chatStep = 0
        vi.stubGlobal(
            'fetch',
            vi.fn(async (url: unknown, init?: RequestInit) => {
                const u = String(url)
                if (u.includes('/v1/decisions')) {
                    return new Response(
                        JSON.stringify({
                            provider: 'typesafe',
                            model: 'jev-1',
                            answers: { ui: { type: 'choice', choice: 'generate', confidence: 0.95, probabilities: { generate: 0.95 } } },
                        })
                    )
                }
                const body = JSON.parse(String(init?.body ?? '{}'))
                if (body.response_format?.type === 'json_object') {
                    return new Response(
                        JSON.stringify({
                            choices: [
                                {
                                    message: {
                                        content: JSON.stringify({
                                            version: 1,
                                            title: 'Bachelor Party Budget Slider',
                                            fallback: 'Villa $3,600 + Boat $1,200 across 7 paying guests = $685.71 each.',
                                            controls: [
                                                { id: 'guests', label: 'Paying guests (groom free)', type: 'number', value: '7' },
                                                { id: 'villa', label: 'Villa total ($)', type: 'number', value: '3600' },
                                                { id: 'boat', label: 'Boat charter ($)', type: 'number', value: '1200' },
                                            ],
                                            code: 'const g = Math.max(1, Number(values.guests)||7); const total = (Number(values.villa)||0) + (Number(values.boat)||0); return `<p><strong>$${(total/g).toFixed(2)}</strong> per paying guest ($${total} total)</p>`;',
                                        }),
                                    },
                                },
                            ],
                        })
                    )
                }
                chatStep++
                if (chatStep === 1) {
                    return new Response(
                        JSON.stringify({
                            choices: [
                                {
                                    finish_reason: 'tool_calls',
                                    message: {
                                        content: null,
                                        tool_calls: [
                                            {
                                                id: 'gen-1',
                                                type: 'function',
                                                function: {
                                                    name: 'generate_ui',
                                                    arguments: JSON.stringify({
                                                        brief: 'Interactive bachelor party per-person cost slider covering the groom',
                                                        facts: '7 paying guests, $3,600 villa, $1,200 boat charter.',
                                                    }),
                                                },
                                            },
                                        ],
                                    },
                                },
                            ],
                        })
                    )
                }
                return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'Built an interactive bachelor party budget calculator so you can tweak headcount and villa spend.' } }] }))
            })
        )

        const res = await chatWithTools(
            [{ role: 'user', content: 'Build me an interactive bachelor party budget slider where the groom rides free' }],
            { gatewayUrl: 'https://gateway.test', apiKey: 'test-key', model: 'auto' },
            [createFile as never],
            { userId: 'u-1', telegramId: 0, telegramChatId: 0, name: 'Founder', timezone: 'America/New_York', tokens: {} }
        )

        expect(createFile.execute).toHaveBeenCalledTimes(1)
        expect(createdBodies[0]).toContain('Bachelor Party Budget Slider')
        expect(res.reply).toContain('bachelor party budget calculator')

        const prompt = buildSystemPrompt([], false, { google: true, wallet: false, files: true })
        expect(prompt).toContain('bachelor party')
        expect(prompt).toContain(':::stay')
        expect(prompt).toContain(':::calc')
    })
})
