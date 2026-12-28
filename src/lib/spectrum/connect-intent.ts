import type { HistoryMessage } from '@/spectrum/store'
import type { FirstPartyService } from '@/lib/tools/connect-integration'

const names = {
    github: 'GitHub', google: 'Google', dock: 'Dock', paybox: 'PayBox', oura: 'Oura', whoop: 'WHOOP',
} satisfies Record<FirstPartyService, string>
export const connectName = (service: FirstPartyService): string => names[service]

const aliases: Record<FirstPartyService, RegExp> = {
    github: /\b(?:github|git hub)\b/i,
    google: /\b(?:google|gmail)\b/i,
    dock: /\bdock\b/i,
    paybox: /\bpaybox\b/i,
    oura: /\boura\b/i,
    whoop: /\bwhoop\b/i,
}
const services = (text: string) => (Object.keys(aliases) as FirstPartyService[]).filter(s => aliases[s].test(text))

type Intent = { kind: 'link'; service: FirstPartyService } | { kind: 'clarify' } | { kind: 'decline' } | { kind: 'consent'; service: FirstPartyService }
type Request = { kind: 'named'; providers: FirstPartyService[] } | { kind: 'generic' } | { kind: 'answer'; yes: boolean } | { kind: 'retry' } | { kind: 'choice'; service: FirstPartyService } | { kind: 'decline' }
const normalize = (text: string) => text.trim().replace(/[.!]+$/, '').replace(/\s+/g, ' ')

/** Narrow commands only. Never match repository links, unrelated tasks, or a negated instruction. */
function request(text: string): Request | null {
    if (text.includes('\n') || text.length > 160) return null
    const t = normalize(text)
    if (t === '?') return { kind: 'retry' }
    if (/^(?:yes|y|yeah|yep|sure|ok|okay|go ahead|send it|please do)$/i.test(t)) return { kind: 'answer', yes: true }
    if (/^(?:no|n|no thanks|not now|never mind|cancel)$/i.test(t)) return { kind: 'answer', yes: false }
    const single = services(t)
    if (single.length === 1 && /^(?:github|git hub|google|gmail|dock|paybox|oura|whoop)$/i.test(t)) return { kind: 'choice', service: single[0] }
    const trimmed = t.replace(/^(?:yes|ok(?:ay)?|sure)[, ]+|^please\s+/i, '')
    const named = services(trimmed)
    if (named.length && /^(?:do not|don['’]?t|never)\s+(?:re-?)?connect\s+/i.test(trimmed)) return { kind: 'decline' }
    if (named.length > 1 && /^(?:re-?)?connect\s+/i.test(trimmed)) return { kind: 'named', providers: named }
    // Explicit short connect/reconnect commands, not an instruction that merely mentions GitHub.
    const p = '(?:github|git hub|google|gmail|dock|paybox|oura|whoop)'
    const account = '(?:(?:my|the|another|other|second|work|personal|business)\\s+)*'
    if (new RegExp('^(?:(?:re-?)?connect|link|add|re-?authori[sz]e)\\s+' + account + p + '(?:\\s+(?:account|again|please))*$', 'i').test(trimmed)) {
        return { kind: 'named', providers: named }
    }
    if (/^(?:send|resend|re-send|show|give)(?:\s+me)?\s+(?:a|the|my|that)?\s*(?:fresh\s+|new\s+)?(?:connect(?:ion)?\s+)?link(?:\s+(?:again|please))*$/i.test(trimmed)
        || /^(?:where(?:'s| is) (?:the|my) (?:connect(?:ion)? )?link|(?:i )?(?:still )?(?:didn['’]?t (?:get|see|receive)|don['’]?t see|not seeing) (?:the|a) (?:connect(?:ion)? )?link)\??$/i.test(trimmed)) return { kind: 'generic' }
    // A provider link must actually be a connect request, not a PR/repository link.
    if (named.length && new RegExp('^(?:send|resend|re-send|show|give)(?:\\s+me)?\\s+(?:(?:the|a|my|that|fresh|new)\\s+)*(?:' + p + '\\s+connect(?:ion)?\\s+link|connect(?:ion)?\\s+link\\s+(?:for|to)\\s+' + account + p + '|link\\s+to\\s+(?:(?:re-?)?connect|link)\\s+' + account + p + ')(?:\\s+(?:account|again|please))*$', 'i').test(trimmed)) {
        return { kind: 'named', providers: named }
    }
    if (named.length && /^(?:send|resend|re-send)(?:\s+me)?\s+.{1,80}\bconnect(?:ion)?\s+links?\b/i.test(trimmed) && named.length > 1) return { kind: 'named', providers: named }
    return null
}

export function isPossibleConnectReply(text: string): boolean { return request(text) !== null }

type Context = { type: 'offer' | 'delivered' | 'clarify'; providers: FirstPartyService[] }
/** Only the offer/promise clause, not the other services in a status inventory. */
function context(text: string): Context | null {
    if (text === 'Which account should I connect: GitHub, Google, Dock, PayBox, Oura or WHOOP?') return { type: 'clarify', providers: [] }
    const clauses = text.split(/(?<=[.!?])\s+|\n+/).map(x => x.trim()).filter(Boolean)
    for (const clause of clauses.reverse()) {
        const explicit = /^(?:want me to|would you like me to|shall i|should i|can i|do you want me to)\b.*\b(?:connect(?:ion)?\s+links?|link\s+to\s+(?:(?:re-?)?connect|link))\b/i.test(clause)
        const delivery = /^(?:approve on the .+ connect page|i couldn't confirm delivery of the .+ connect link|sending (?:you )?(?:the|a|your) link (?:now )?to (?:(?:re-?)?connect|link)|tap (?:this|the) link to connect|tap to connect)\b/i.test(clause)
        if (!explicit && !delivery) {
            if (clause.endsWith('?')) return null
            continue
        }
        const providers = services(clause)
        if (providers.length) return { type: explicit || !/^(?:tap to connect|approve on the) /i.test(clause) ? 'offer' : 'delivered', providers }
    }
    return null
}

export function resolveConnectIntent(text: string, history: HistoryMessage[], replyTo?: { text: string; fromAgent: boolean }, now = Date.now()): Intent | null {
    const req = request(text)
    if (!req) return null
    if (req.kind === 'decline') return { kind: 'decline' }
    if (req.kind === 'named') return req.providers.length === 1 ? { kind: 'link', service: req.providers[0] } : { kind: 'clarify' }

    let found: Context | null = null
    if (replyTo) {
        if (!replyTo.fromAgent) return null
        found = context(replyTo.text)
    } else {
        const recent = history.at(-1)
        if (recent?.role === 'assistant' && recent.at) {
            const age = now - Date.parse(recent.at)
            if (Number.isFinite(age) && age >= 0 && age <= 30 * 60_000) found = context(recent.content)
        }
    }
    if (!found) return null
    if (req.kind === 'choice') return found.type === 'clarify' ? { kind: 'link', service: req.service } : null
    if (req.kind === 'answer' && !req.yes) return { kind: 'decline' }
    if (found.providers.length !== 1) return { kind: 'clarify' }
    const service = found.providers[0]
    if (req.kind === 'answer' && found.type === 'delivered') return { kind: 'consent', service }
    // A question mark after an exact offer/promise recovers a missing link.
    return { kind: 'link', service }
}

/** Explicit connect-only requests must not be replayed as a fresh model task after consent. */
export function isProviderConnectOnly(provider: string, pendingRequest: string): boolean {
    return ['github', 'paybox', 'oura', 'whoop'].includes(provider) && pendingRequest.trim().toLowerCase() === `connect ${provider}`
}

/** Covers the legacy "sending now" language and the server's own tappable-link line. */
export function promisedConnectService(reply: string): FirstPartyService | null {
    // An offer is fine. A delivery claim must have a real server-side link.
    const clause = reply.split(/(?<=[.!?])\s+|\n+/).find(t =>
        /^(?:sending|i (?:sent|(?:have|just) sent|will send|am sending)|tap to connect|tap (?:the|this) link to connect)\b/i.test(t.trim())
        && /\b(?:connect|reconnect|connection|re-?authori[sz]e)\b/i.test(t))
    const providers = clause ? services(clause) : []
    return providers.length === 1 ? providers[0] : null
}
