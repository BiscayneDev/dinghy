/**
 * One row per gateway call, written whatever the outcome (success, deadline,
 * HTTP error, network error). inference_usage only ever saw successes, so the
 * slow turns that hit the deadline left no trace. Never throws; awaited writes are bounded to 1.5 seconds per call.
 */
import { createServerClient } from '@/lib/supabase/server'

export type GatewayOutcome = 'ok' | 'deadline' | 'http_error' | 'error'

export interface GatewayCallRow {
    chat_guid: string | null
    source: 'chat' | 'tool_loop' | 'synthesis'
    iteration: number | null
    requested_model: string | null
    resolved_model: string | null
    provider: string | null
    tier: string | null
    outcome: GatewayOutcome
    http_status: number | null
    error_code?: string | null
    error_detail?: string | null
    input_tokens: number | null
    cached_tokens: number | null
    output_tokens: number | null
    latency_ms: number
    cost_usd: number | null
    tools_offered: number | null
    prompt_chars: number | null
    private_route: boolean
    deadline_left_ms: number | null
}

type HeaderBag = { headers: { get(name: string): string | null } }
type UsageBody = {
    model?: string
    usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } }
}

export interface CallContext {
    chatGuid?: string | null
    source: GatewayCallRow['source']
    iteration?: number
    requestedModel: string
    toolsOffered?: number
    promptChars?: number
    privateRoute?: boolean
    deadlineAt?: number
}

export interface GatewayErrorDiagnostic {
    errorCode: string
    errorDetail: string | null
    isSpendCap: boolean
}

export const SPEND_CAP_USER_REPLY =
    'Inference hit its daily spend ceiling on my side. Give me a bit or raise the cap on Shipyard, then text me again.'

export class GatewayHttpError extends Error {
    readonly status: number
    readonly errorCode: string
    readonly errorDetail: string | null
    readonly isSpendCap: boolean

    constructor(status: number, diag: GatewayErrorDiagnostic, fallbackText = '') {
        super(`Gateway ${status} [${diag.errorCode}]: ${diag.errorDetail || fallbackText || 'HTTP error'}`)
        this.name = 'GatewayHttpError'
        this.status = status
        this.errorCode = diag.errorCode
        this.errorDetail = diag.errorDetail
        this.isSpendCap = diag.isSpendCap
    }
}

function scrubDiagnosticText(raw: string): string {
    return raw
        .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, 'Bearer [REDACTED]')
        .replace(/\b(sk|ghp|github_pat|pbxk1)[-_][A-Za-z0-9._\-]+/g, '[REDACTED]')
        .replace(/\+?\d{8,15}/g, '[REDACTED]')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 240)
}

/**
 * Classifies non-200 gateway responses into structured diagnostic codes.
 * Distinguishes real spend/budget ceilings (`402` with `spend_cap`/`project_cap`/`budget`)
 * from unauthenticated `x402` challenge fallbacks (`accepts: [...]`) so iMessage copy
 * only surfaces a spend-ceiling notice when a cap was genuinely hit.
 */
export function classifyGatewayHttpError(status: number, rawBody: string): GatewayErrorDiagnostic {
    const trimmed = (rawBody ?? '').trim()
    let parsed: Record<string, unknown> | null = null
    if (trimmed.startsWith('{')) {
        try {
            const obj = JSON.parse(trimmed) as unknown
            if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
                parsed = obj as Record<string, unknown>
            }
        } catch {
            // Non-JSON upstream error body
        }
    }

    if (status === 402) {
        if (parsed && Array.isArray(parsed.accepts)) {
            return {
                errorCode: 'x402_auth_fallback',
                errorDetail: 'Gateway returned x402 payment challenge instead of resolving API key',
                isSpendCap: false,
            }
        }
        const errObj =
            parsed?.error && typeof parsed.error === 'object' && !Array.isArray(parsed.error)
                ? (parsed.error as Record<string, unknown>)
                : parsed
        const rawCode =
            (typeof errObj?.code === 'string' && errObj.code) ||
            (typeof errObj?.type === 'string' && errObj.type) ||
            ''
        const rawMsg =
            (typeof errObj?.message === 'string' && errObj.message) ||
            (typeof parsed?.error === 'string' && parsed.error) ||
            trimmed
        const combined = `${rawCode} ${rawMsg}`.toLowerCase()
        const isSpendCap = /spend|cap|ceiling|budget|quota|exhausted|insufficient/.test(combined)
        return {
            errorCode: isSpendCap
                ? rawCode.trim()
                    ? scrubDiagnosticText(rawCode).slice(0, 48)
                    : 'spend_cap_exceeded'
                : 'http_402',
            errorDetail: rawMsg ? scrubDiagnosticText(rawMsg) : 'Payment required (402)',
            isSpendCap,
        }
    }

    const errObj =
        parsed?.error && typeof parsed.error === 'object' && !Array.isArray(parsed.error)
            ? (parsed.error as Record<string, unknown>)
            : parsed
    const explicitCode =
        (typeof errObj?.code === 'string' && errObj.code.trim()) ||
        (typeof errObj?.type === 'string' && errObj.type.trim()) ||
        ''
    const messageText =
        (typeof errObj?.message === 'string' && errObj.message.trim()) ||
        (typeof parsed?.error === 'string' && parsed.error.trim()) ||
        trimmed

    let defaultCode = `http_${status}`
    if (status === 401 || status === 403) defaultCode = 'auth_rejected'
    else if (status === 429) defaultCode = 'rate_limited'
    else if (status >= 500) defaultCode = 'upstream_unavailable'

    return {
        errorCode: (explicitCode ? scrubDiagnosticText(explicitCode).slice(0, 48) : defaultCode) || defaultCode,
        errorDetail: messageText ? scrubDiagnosticText(messageText) : null,
        isSpendCap: false,
    }
}

/** Build a row from whatever is known. Header names the gateway does not send stay null. */
export function buildCallRow(
    ctx: CallContext,
    outcome: GatewayOutcome,
    startedAt: number,
    res?: HeaderBag & { status?: number },
    data?: UsageBody,
    now = Date.now(),
    diag?: { errorCode?: string | null; errorDetail?: string | null }
): GatewayCallRow {
    const costHeader = Number.parseFloat(res?.headers.get('x-shipyard-cost-usd') ?? '')
    return {
        chat_guid: ctx.chatGuid ?? null,
        source: ctx.source,
        iteration: ctx.iteration ?? null,
        requested_model: ctx.requestedModel,
        resolved_model: res?.headers.get('x-shipyard-model') || data?.model || null,
        provider: res?.headers.get('x-shipyard-provider') ?? null,
        tier: res?.headers.get('x-shipyard-tier') ?? null,
        outcome,
        http_status: res?.status ?? null,
        ...(diag?.errorCode !== undefined ? { error_code: diag.errorCode } : {}),
        ...(diag?.errorDetail !== undefined ? { error_detail: diag.errorDetail } : {}),
        input_tokens: data?.usage?.prompt_tokens ?? null,
        cached_tokens: data?.usage?.prompt_tokens_details?.cached_tokens ?? null,
        output_tokens: data?.usage?.completion_tokens ?? null,
        latency_ms: Math.max(0, Math.round(now - startedAt)),
        cost_usd: Number.isFinite(costHeader) ? costHeader : null,
        tools_offered: ctx.toolsOffered ?? null,
        prompt_chars: ctx.promptChars ?? null,
        private_route: ctx.privateRoute ?? false,
        deadline_left_ms: ctx.deadlineAt === undefined ? null : Math.round(ctx.deadlineAt - startedAt),
    }
}

/** What was asked for: the pinned model, or `auto` plus the routing prefs actually sent. */
export function requestedLabel(pinned: string, routing: unknown): string {
    return routing ? 'auto' : pinned
}

const LOG_TIMEOUT_MS = 1500

/**
 * Awaited by callers (a fire-and-forget insert can be dropped when a serverless
 * function freezes after the reply), but capped so a slow database never holds
 * a reply for more than LOG_TIMEOUT_MS. Never throws.
 */
export async function logGatewayCall(row: GatewayCallRow): Promise<void> {
    try {
        const db = createServerClient()
        const runInsert = async () => {
            const first = await db.from('dinghy_gateway_calls').insert(row)
            if (first?.error && /error_code|error_detail|PGRST204|42703/.test(String(first.error.message ?? first.error.code ?? ''))) {
                const { error_code: _ec, error_detail: _ed, ...legacyRow } = row
                await db.from('dinghy_gateway_calls').insert(legacyRow)
            }
        }
        const insert = runInsert().then(() => undefined, () => undefined)
        let timer: ReturnType<typeof setTimeout> | undefined
        const cap = new Promise<void>((resolve) => {
            timer = setTimeout(resolve, LOG_TIMEOUT_MS)
        })
        await Promise.race([insert, cap])
        if (timer) clearTimeout(timer)
    } catch {
        // telemetry must never break a reply
    }
}
