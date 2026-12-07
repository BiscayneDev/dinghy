import { selectDeliverable, stickyDeliverable, type DeliverableContract } from '@/lib/files/deliverable-contract'
import { deliverableIntentEnabled, selectDeliverableModelOwned } from '@/lib/files/deliverable-intent'
import { GATEWAY_URL, SHIPYARD_API_KEY } from './config'

type Line = { role: string; content: string }
const ctx = (full: Line[], n: number) => JSON.stringify(full.slice(-n).map((m) => ({ role: m.role, content: m.content }))).slice(0, 10000)

export async function decideTurnDeliverable(o: { text: string; full: Line[]; sender?: string }): Promise<DeliverableContract | null> {
    if (deliverableIntentEnabled(o.sender)) {
        const decided = await selectDeliverableModelOwned({
            gatewayUrl: GATEWAY_URL,
            apiKey: SHIPYARD_API_KEY ?? '',
            request: o.text,
            context: ctx(o.full, 4),
            signal: AbortSignal.timeout(8000),
            legacy: () => selectDeliverable(o.full),
        })
        return decided ?? stickyDeliverable(o.full)
    }
    return selectDeliverable(o.full)
}
