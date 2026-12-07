import { generatedPage, parsePageSpec } from '@/lib/pages/runtime'
import { mapArtifactTurn, mapPageError } from './map-artifact'
import { weeklyListRequest, weeklyPageError } from './weekly-standard'

type Line = { role: string; content: string }
export type DeliverableKind = 'itinerary' | 'map' | 'comparison' | 'list' | 'note'
export type DeliverableContract = { kind: DeliverableKind; request: string }
export type DeliverableState = 'completed' | 'unfulfilled'

const artifact = /\b(?:make|create|build|prepare|write|put together|plan|send|give|show|organize)\b/i
const itineraryAsk =
    /\b(?:itinerar(?:y|ies)|day-by-day|travel plan|trip plan|weekend trip|bachelor(?:ette)? party|founder offsite|team offsite|retreat plan|weekend getaway)\b/i

function classify(request: string): DeliverableContract | null {
    let kind: DeliverableKind | null = null
    if (!/\bwhat is an? itinerary\b/i.test(request) && (itineraryAsk.test(request) || (artifact.test(request) && /\b(?:trip|offsite|getaway|vacation|weekend in)\b/i.test(request)))) {
        kind = 'itinerary'
    } else if (/\bcompare\b/i.test(request) || (artifact.test(request) && /\b(?:comparison|versus|vs\.?)\b/i.test(request))) {
        kind = 'comparison'
    } else if ((artifact.test(request) && /\b(?:list|checklist)\b/i.test(request)) || /\b(?:top|best|popular|trending)\s+\d+\b/i.test(request) || weeklyListRequest(request)) {
        kind = 'list'
    } else if (artifact.test(request) && /\b(?:note|notes|document|page|file|pdf|memo|brief)\b/i.test(request)) {
        kind = 'note'
    }
    return kind ? { kind, request } : null
}

export function deliverableCancelled(text: string): boolean {
    return /\b(?:don't|do not|no need to)\s+(?:make|create|send|plan)|\b(?:just|only)\s+(?:answer|text)|\b(?:cancel|never mind)\b/i.test(text)
}

export function selectDeliverable(history: Line[]): DeliverableContract | null {
    const users = history.filter((m) => m.role === 'user').slice(-2)
    const current = users.at(-1)?.content ?? ''
    if (deliverableCancelled(current)) return null
    if (mapArtifactTurn(history)) return { kind: 'map', request: current }
    const own = classify(current)
    if (own) return own
    const previous = classify(users.at(-2)?.content ?? '')
    if (previous && /^\s*(?:no[,!: ]|actually\b|i meant\b|not\b|instead\b|correction\b)/i.test(current) && current.trim().length >= 8) {
        return { ...previous, request: `${previous.request}\n\nLatest user correction (supersedes conflicting details above): ${current}` }
    }
    const retry = /\b(?:make|create|send|do|try)\b[^.!?\n]{0,50}\b(?:one|it|again)\b/i.test(current) ? previous : null
    return retry ?? stickyDeliverable(history)
}

const CONTINUATION =
    /^\s*(?:(?:please\s+)?(?:try|do|run|pull|redo|check|search|look)\b[^.!?\n]{0,40}\b(?:again|once more)\b|again\b|(?:you(?:'|\u2019)?re|you are|that(?:'|\u2019)?s|it(?:'|\u2019)?s|this is)\b[^.!?\n]{0,50}\b(?:missing|incomplete|wrong|short|not (?:all|everything|complete))|still missing|(?:add|include|also|update|fix|redo)\b)/i
const ACK = /^\s*(?:thanks|thank you|thx|ty|ok|okay|cool|great|nice|perfect|lol|haha|got it)\b/i
const FAILURE_NOTICE = /\b(?:hit its time limit|ran out of time|wasn't completed|something went wrong)\b/i
const STICKY_WINDOW = 14

/**
 * A follow-up on a requested deliverable ("try again", "you're missing some",
 * "all American and my gmail" after a question, a short complaint after a
 * failure notice) is still that deliverable. Without this, only the first
 * message of a flights-list thread carried the file contract; every retry ran
 * as plain chat, searched until the budget ended, and never built the file.
 */
export function stickyDeliverable(history: Line[]): DeliverableContract | null {
    let last = history.length - 1
    while (last >= 0 && history[last].role !== 'user') last--
    if (last < 0) return null
    const current = history[last].content ?? ''
    if (!current.trim() || deliverableCancelled(current) || ACK.test(current) || classify(current)) return null
    const window = history.slice(Math.max(0, last - STICKY_WINDOW), last)
    const prevAssistant = [...window].reverse().find((m) => m.role === 'assistant')?.content ?? ''
    const words = current.trim().split(/\s+/).length
    const isQuestion = /\?\s*$/.test(current.trim())
    const continues =
        CONTINUATION.test(current) ||
        (words <= 24 && !isQuestion && (FAILURE_NOTICE.test(prevAssistant) || /\?\s*$/.test(prevAssistant.trim())))
    if (!continues) return null
    // Anchor: the latest earlier user message that is itself a deliverable ask,
    // else the user message that led to a file the assistant already sent. An
    // unrelated question in between ends the thread.
    let broken = false
    for (let i = window.length - 1; i >= 0; i--) {
        const m = window[i]
        if (m.role === 'user') {
            const own = classify(m.content)
            if (own) return broken ? null : { ...own, request: `${own.request}\n\nFollow-up from the user: ${current}` }
            if (/\?\s*$/.test(m.content.trim()) && !CONTINUATION.test(m.content)) broken = true
        } else if (/\[\s*(?:sent )?file:/i.test(m.content)) {
            if (broken) return null
            for (let k = i - 1; k >= 0; k--) {
                if (window[k].role === 'user' && !CONTINUATION.test(window[k].content)) {
                    return { kind: 'note', request: `${window[k].content}\n\nFollow-up from the user: ${current}` }
                }
            }
            return null
        }
    }
    return null
}

export function contractNote(c: DeliverableContract): string {
    const shape = {
        itinerary:
            'A rich, structured trip/event/bachelor-party/offsite plan using kind="itinerary". Organize by day headings (## Friday / ## Day 1) or :::route legs, include vetted lodging/venue blocks (:::stay, :::places or :::options with real catches), add :::calc ("split | total | Name, Name...") when group cost-splitting helps, and add interactive :::pages (checklist/filter/comparison) when useful. Never invent venues, prices, hours or addresses; bind researched facts via source_records.',
        map: 'A source-linked locator, not a generic list; follow the map evidence and uncertainty rules.',
        comparison: 'At least two named options in a markdown table or :::options block, with the differences and catches visible.',
        list: 'A real numbered/bulleted list, checklist or structured option rows, not a prose announcement.',
        note: 'The requested memo/document body, not an announcement that a file exists.',
    }[c.kind]
    return `Deliverable contract: ${c.kind}. ${shape} Use create_file with the full body. A chat answer alone does not complete this requested deliverable. Existing confirmations and privacy rules still apply. Ask only for information that actually blocks the requested work. Never claim completion before the file tool succeeds.`
}

function blockRows(body: string, kinds: string): number {
    const block = body.match(new RegExp(`(?:^|\\n)\\s*:::(?:${kinds})\\s*\\n([\\s\\S]*?)\\n\\s*:::`, 'i'))?.[1] ?? ''
    return block.split('\n').filter((line) => line.split('|').filter((cell) => cell.trim()).length >= 2).length
}

function componentRows(body: string, types: string[]): number {
    const raw = body.match(/^:::pages[^\S\r\n]*\r?\n([\s\S]*?)\r?\n:::/m)?.[1]
    if (!raw) return 0
    const p = parsePageSpec(raw)
    return 'error' in p ? 0 : p.spec.components.filter((c) => types.includes(c.type)).reduce((n, c) => n + c.rows.length, 0)
}

function listRows(body: string): boolean {
    return /(?:^|\n)\s*(?:[-*] |\d+[.)] )\S/.test(body)
}

function itineraryStructured(body: string): boolean {
    if (/(?:^|\n)\s*#{2,3}\s+(?:day\s*\d+|mon|tue|wed|thu|fri|sat|sun|morning|afternoon|evening)/i.test(body)) return true
    if (/(?:^|\n)\s*(?:[-*]\s*)?\d{1,2}:\d{2}\b/.test(body)) return true
    if (blockRows(body, 'route|stay|places|options|calc') >= 1) return true
    if (componentRows(body, ['checklist', 'filter', 'comparison', 'map']) >= 1) return true
    const raw = body.match(/^:::pages[^\S\r\n]*\r?\n([\s\S]*?)\r?\n:::/m)?.[1]
    if (raw && generatedPage(raw) !== null) return true
    return false
}

export function deliverablePageError(c: DeliverableContract | null, input: unknown, urls: string[]): string | null {
    if (!c) return null
    const i = input as { body?: unknown; title?: unknown }
    const body = typeof i?.body === 'string' ? i.body.trim() : ''
    if (!body || /^(?:here you go\.?|done\.?|i (?:made|created) (?:the|a) (?:file|page|document|itinerary)\.?)$/i.test(body)) {
        return 'The requested deliverable needs its actual body, not a completion announcement.'
    }
    if (c.kind === 'itinerary') {
        if (!itineraryStructured(body)) {
            return 'Itinerary contract: organize with day headings (e.g. ## Day 1 / ## Friday), timed schedule rows, or structured :::stay / :::route / :::places / :::options blocks — not a generic paragraph.'
        }
        return weeklyPageError(input, c.request, urls)
    }
    if (c.kind === 'map') {
        const evidenceError = mapPageError(input, urls)
        if (evidenceError) return evidenceError
        const locatorBody = body.replace(/:::sources\s*\n[\s\S]*?\n\s*:::/gi, '')
        if (!componentRows(locatorBody, ['map']) && !listRows(locatorBody) && !blockRows(locatorBody, 'places|options') && !/\|[^|\n]+\|[^|\n]+\|/.test(locatorBody)) {
            return 'Map contract: include named venue/location rows in a list, table or :::places/:::options block. Sources and disclaimers alone are not a locator. Keep unsupported positions unknown.'
        }
        return null
    }
    if (c.kind === 'comparison') {
        const optionRows = blockRows(body, 'options')
        const tableRows = body.split('\n').filter((l) => /^\s*\|/.test(l) && !/^\s*\|[\s:|-]+\|\s*$/.test(l)).length - 1
        if (Math.max(optionRows, tableRows, componentRows(body, ['comparison'])) < 2) {
            return 'Comparison contract: supply at least two named options in a markdown table or :::options block. Show differences and catches; never invent missing values.'
        }
    }
    if (c.kind === 'list' && !listRows(body) && !blockRows(body, 'media|options|places|briefing') && !componentRows(body, ['checklist', 'filter', 'comparison'])) {
        return 'List contract: supply actual list/checklist items or structured rows, not a generic paragraph.'
    }
    return weeklyPageError(input, c.request, urls)
}

export function deliverableOutcome(c: DeliverableContract | null, completed: boolean) {
    return c ? { kind: c.kind, state: (completed ? 'completed' : 'unfulfilled') as DeliverableState } : undefined
}

export function truthfulDeliverableReply(reply: string, c: DeliverableContract | null, completed: boolean): string {
    if (!c || completed) return reply
    const clean = reply.replace(/\[\s*(?:sent )?file:[^\]]*\]/gi, '').trim()
    if (/\b(?:I(?:'ve| have)?|we(?:'ve| have)?)\s+(?:compiled|created|made|prepared|updated|put together)\b[\s\S]*\b(?:document|file|page|pdf|map|itinerary|plan)\b/i.test(clean) || !clean || clean === '(no response)') {
        return `The ${c.kind === 'map' ? 'locator' : c.kind} wasn't completed. There is no new file to send.`
    }
    return `${clean}\n\nThe ${c.kind === 'map' ? 'locator' : c.kind} wasn't completed; no new file was created.`
}
