/**
 * What kind of work a gateway call is, and how long it can reasonably take.
 * Sent as plain request headers so the router has a prior instead of guessing
 * from the last message alone. Headers are ignored by a gateway that does not
 * read them, so this is safe to ship ahead of router support. It never names
 * or pins a model and never touches the provider allowlist.
 */
export type TaskClass = 'chat' | 'lookup' | 'research' | 'synthesize' | 'create' | 'background'

export const LATENCY_BUDGET_MS: Record<TaskClass, number | null> = {
    chat: 4_000,
    lookup: 12_000,
    research: 40_000,
    synthesize: 12_000,
    create: 60_000,
    background: null,
}

const RESEARCH = /\b(research|compare|comparison|versus|vs\.?|best|pros and cons|deep dive|analy[sz]e|analysis|report|investigate|in[- ]depth|summari[sz]e (the|this|these)|news|latest on)\b/i
const LOOKUP = /\b(near(by| me)?|where|open( now)?|hours|address|phone|directions?|weather|forecast|price of|how much|what time|when does|restaurants?|food|eat|coffee|find|search|look up|who is|what is)\b/i
// Generative-UI signal: the user asks for something to be BUILT — a page,
// component, widget, chart, dashboard. When no exact comp exists the model
// has to author it, which is code generation and deserves the frontier rung.
const CREATE = /\b(build|create|make|generate|design|code|write)\b[^.?!]*\b(page|component|widget|view|dashboard|chart|graph|visuali[sz]|card|tracker|tool|interface|ui|website|site|app|landing|form|calculator|planner)\b/i
// Comps that ALREADY exist (kinds.ts blocks + deliverable contracts): a
// build-ask naming one of these is served by the designed page builder at the
// normal tier, not novel code generation. Only an UNMATCHED build-ask is `create`.
const KNOWN_COMP = /\b(weather|forecast|score|game|match|movie|film|book|show|stay|hotel|hostel|airbnb|route|direction|itinerary|trip|travel plan|briefing|news|gallery|photo|checklist|to-?do|comparison|versus|pros and cons|map)\b/i

// A first draft, not a deployment. This is deliberately narrower than CREATE:
// existing research, itinerary, generated UI and integration requests stay on
// their current paths. The same predicate controls the draft-only tool lane.
export function founderDraftTurn(text: string): boolean {
    const request = text.trim().replace(/^(?:hey[ ,]+)?dinghy[ ,]+/i, '').replace(/^(?:please\s+)?(?:(?:can|could|would) you\s+)?(?:please\s+)?/i, '')
    if (/\b(?:don't|do not|never mind|cancel|instead of|publish|deploy|share|send to|dispatch|chief|crew|dock|github|research|look up|current data|live data|from my|using my|connect|integration)\b/i.test(request)) return false
    if (!/^(?:spin up|build|make|create|design|draft|prototype|put together)\s+(?:(?:me|us)\s+)?/i.test(request)) return false
    const object = request.replace(/^(?:spin up|build|make|create|design|draft|prototype|put together)\s+(?:(?:me|us)\s+)?/i, '')
    return /^(?:(?:a|an|the|new|first|quick|simple|internal|product|business|startup)\s+)*(?:idea|concept|landing page(?: design)?|(?:gtm|go[- ]to[- ]market) tracker|internal tracker)\b/i.test(object)
}

/** Deterministic first guess for a user turn. The router can still disagree. */
export function classifyUserTurn(text: string): TaskClass {
    const t = text.trim()
    if (founderDraftTurn(t)) return 'create'
    if (CREATE.test(t) && !KNOWN_COMP.test(t)) return 'create'
    if (RESEARCH.test(t) || t.length > 400) return 'research'
    if (LOOKUP.test(t) || /\?\s*$/.test(t)) return 'lookup'
    return 'chat'
}

/** After tool results are in, the model is mostly writing the answer: that is synthesis unless the turn is research or creation. */
export function classForIteration(base: TaskClass, iteration: number): TaskClass {
    if (base === 'background' || base === 'research' || base === 'create') return base
    return iteration > 1 ? 'synthesize' : base
}

export function hintHeaders(cls: TaskClass | undefined, needsTools: boolean): Record<string, string> {
    if (!cls) return {}
    const budget = LATENCY_BUDGET_MS[cls]
    return {
        'x-dinghy-task-class': cls,
        'x-dinghy-needs-tools': needsTools ? '1' : '0',
        ...(budget === null ? {} : { 'x-dinghy-latency-budget-ms': String(budget) }),
    }
}
