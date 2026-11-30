export type RsvpStatus = 'in' | 'maybe' | 'out'

export interface RsvpEntry {
  name: string
  status: RsvpStatus
  /** Share weight for group splits: 1 = full stay, 0.67 = partial/2-night stay, 2 = couple/+1. */
  weight: number
  label?: string
  updatedAt: string
}

export interface SharedPageState {
  rsvps?: Record<string, RsvpEntry>
  checks?: Record<string, boolean>
  votes?: Record<string, string[]>
  pagesState?: Record<string, { query?: string; checked?: string[]; ids?: string[] }>
  calcOverrides?: Record<string, Record<string, string>>
}

export interface VotableOption {
  id: string
  name: string
  meta?: string
}

export interface SharedChecklistItem {
  id: string
  label: string
  defaultChecked: boolean
}

export interface ExtractedPageFeatures {
  isGroupPlan: boolean
  splitTotalCents: number | null
  votableOptions: VotableOption[]
  checklistItems: SharedChecklistItem[]
}

export function computeLiveSplitShares(
  totalCents: number | null,
  rsvps: Record<string, RsvpEntry> | undefined
): Array<{ name: string; weight: number; label?: string; cents: number; formatted: string }> {
  if (!totalCents || totalCents <= 0 || !rsvps) return []
  const going = Object.values(rsvps).filter((r) => r.status === 'in' && r.weight > 0)
  if (!going.length) return []
  const weightSum = going.reduce((acc, g) => acc + g.weight, 0)
  if (!Number.isFinite(weightSum) || weightSum <= 0) return []

  let allocated = 0
  return going.map((g, idx) => {
    const cents = idx < going.length - 1 ? Math.round((totalCents * g.weight) / weightSum) : totalCents - allocated
    allocated += cents
    return {
      name: g.name,
      weight: g.weight,
      label: g.label,
      cents,
      formatted: `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
    }
  })
}
