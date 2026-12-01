import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase/server'
import { GATEWAY_URL, SHIPYARD_API_KEY } from '@/lib/spectrum/config'

export const dynamic = 'force-dynamic'

interface TableCheck {
    ok: boolean
    table: string
    errorCode: string | null
}

async function checkTable(
    db: ReturnType<typeof createServerClient>,
    table: string,
    columns: string
): Promise<TableCheck> {
    try {
        const { error } = await db.from(table).select(columns).limit(0)
        if (!error) return { ok: true, table, errorCode: null }
        return { ok: false, table, errorCode: String(error.code || 'query_error').slice(0, 32) }
    } catch {
        return { ok: false, table, errorCode: 'exception' }
    }
}

export async function GET(request: NextRequest) {
    const deep = request.nextUrl.searchParams.get('deep') === '1'
    const gatewayConfigured = Boolean(SHIPYARD_API_KEY && GATEWAY_URL)

    if (!deep) {
        const ok = gatewayConfigured
        return NextResponse.json(
            {
                status: ok ? 'ok' : 'degraded',
                gatewayConfigured,
                checkedAt: new Date().toISOString(),
            },
            { status: ok ? 200 : 503 }
        )
    }

    const db = createServerClient()
    const [gatewayCalls, runStages, dockLinks, files, upstreamGateway] = await Promise.all([
        checkTable(
            db,
            'dinghy_gateway_calls',
            'id,created_at,outcome,http_status,error_code,error_detail,latency_ms'
        ),
        checkTable(db, 'dinghy_run_stages', 'id,run_id,stage,detail,created_at'),
        checkTable(db, 'dock_links', 'chat_guid,link_ref,workspace_ref,chief_name,status'),
        checkTable(db, 'dinghy_files', 'id,title,kind,share_token_hash,shared_state'),
        (async () => {
            if (!GATEWAY_URL) return { ok: false, status: null as number | null }
            try {
                const res = await fetch(`${GATEWAY_URL.replace(/\/+$/, '')}/healthz?deep=1`, {
                    signal: AbortSignal.timeout(5000),
                })
                return { ok: res.ok, status: res.status }
            } catch {
                return { ok: false, status: null as number | null }
            }
        })(),
    ])

    const allOk =
        gatewayConfigured &&
        gatewayCalls.ok &&
        runStages.ok &&
        dockLinks.ok &&
        files.ok &&
        upstreamGateway.ok

    return NextResponse.json(
        {
            status: allOk ? 'ok' : 'degraded',
            gatewayConfigured,
            upstreamGateway,
            stores: {
                gatewayCalls,
                runStages,
                dockLinks,
                files,
            },
            checkedAt: new Date().toISOString(),
        },
        { status: allOk ? 200 : 503 }
    )
}
