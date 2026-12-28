import { createServerClient } from '@/lib/supabase/server'
import { looksSecret, resolveUserId, withTimeout } from './memory'
import { todayIn, type PlanRow } from './plans'
import { formatLocal, validTimezone } from './reminders'

type Saved = Pick<PlanRow, 'title' | 'details' | 'starts_on' | 'ends_on'>
type Pending = { message: string; fire_at: string }

const unavailable = 'I couldn’t check your saved work in this chat. Try again in a moment.'
const clean = (s: string) => s.replace(/\s+/g, ' ').trim()
const clip = (s: string, n: number) => s.length > n ? s.slice(0, n - 1) + '…' : s

// Match a title, never a changing list position. Keep the useful part inside
// withReplyContext's 280-character window for a follow-up on the same thread.
function pickUp(plans: Saved[], query: string): string {
    const key = query.toLowerCase()
    const exact = plans.filter(p => clean(p.title).toLowerCase() === key)
    const matches = exact.length ? exact : plans.filter(p => clean(p.title).toLowerCase().includes(key))
    if (!matches.length) return 'No matching saved plan in this chat. Ask “What work matters today?” to see recent options.'
    if (exact.length > 1) return 'Several saved plans have that title. I can’t tell which one to reopen.'
    if (matches.length > 1) return ['More than one match. Which plan?', ...matches.slice(0, 3).map(p => clean(p.title)),
        'Try “pick up plan” with a unique title.'].join('\n')
    const plan = matches[0]
    const lines = plan.details.split('\n').map(clean).filter(Boolean)
    const choice = lines.find(l => /^Chose: /i.test(l))
    const note = lines.find(l => !/^Chose: /i.test(l))
    const recap = [clean(plan.title), choice, note].filter(Boolean).join('\n')
    return 'Saved plan · ' + clip(recap, 252) + '\n\nReply to this message with the next step, like “draft a checklist”.'
}

async function readFocus(chat: string, owner: string, query: string | undefined, now: Date): Promise<string> {
    const db = createServerClient()
    const scope = () => db.from('dinghy_plans').select('title,details,starts_on,ends_on')
        .eq('user_id', owner).eq('chat_guid', chat).eq('source', 'user').is('deleted_at', null)
    if (query) {
        const result = await scope().order('updated_at', { ascending: false }).limit(51)
        if (result.error || !result.data) return unavailable
        if (result.data.length > 50) return 'Too many saved plans to identify one reliably. Please ask about the specific work instead.'
        return pickUp(result.data.filter(p => !looksSecret(p.title + ' ' + p.details)), query)
    }

    const profile = await db.from('users').select('timezone').eq('id', owner).maybeSingle()
    if (profile.error || !profile.data) return unavailable
    const zone = validTimezone(profile.data.timezone)
    const day = todayIn(zone, now)
    // Use the same records as reminder_list, with the bound owner as an additional filter.
    const [reminders, plans] = await Promise.all([
        db.from('reminders').select('message,fire_at').eq('chat_guid', chat).eq('user_id', owner)
            .eq('fired', false).order('fire_at').limit(51),
        scope().or(`starts_on.eq.${day},and(starts_on.lt.${day},ends_on.gte.${day}),and(starts_on.is.null,ends_on.is.null,kind.eq.other)`)
            .order('starts_on', { ascending: false, nullsFirst: false }).order('updated_at', { ascending: false }).limit(6),
    ])
    const lines = [`Today · ${day} · ${zone}`]
    if (reminders.error || !reminders.data) lines.push('Reminders unavailable.')
    else {
        const due = reminders.data.filter((r: Pending) => todayIn(zone, new Date(r.fire_at)) <= day)
        if (due.length) lines.push('Pending reminders')
        for (const r of due.slice(0, 3)) {
            const time = new Date(r.fire_at)
            const label = time < now ? 'Past due · ' : r === due[0] ? 'Next · ' : ''
            lines.push(`${label}${formatLocal(time, zone)} · ${looksSecret(r.message) ? 'Private reminder' : clip(clean(r.message), 90)}`)
        }
        if (due.length > 3) lines.push(`Plus ${due.length > 50 ? 'at least ' : ''}${due.length - 3} more due.`)
    }
    if (plans.error || !plans.data) lines.push('Saved plans unavailable.')
    else {
        const saved = plans.data.filter(p => !looksSecret(p.title + ' ' + p.details)).slice(0, 3)
        if (saved.length) {
            lines.push('Saved plans')
            for (const p of saved) lines.push((p.starts_on ? 'Today' : 'Undated') + ' · ' + clean(p.title))
            lines.push('For notes and choices, text “pick up plan ' + clean(saved[0].title) + '”.')
        }
    }
    if (lines.length === 1) lines.push('No pending reminders due or plans to show here today.')
    return lines.join('\n')
}

/** On-demand only. No calendar sync, model ranking, task execution or changes to reminders. */
export async function dailyFocus(chat: string, owner: string | null, text: string, now = new Date()): Promise<string | null> {
    const input = clean(text)
    const title = /^(?:pick up plan|continue goal) (.{1,140})$/i.exec(input)?.[1]
    if (!title && !/^(?:what (?:work )?matters today|what should I focus on today|focus today)[?!.]*$/i.test(input)) return null
    if (!owner) return 'I need a linked personal chat to check your saved work.'
    try {
        const result = await withTimeout((async () => {
            const reply = await readFocus(chat, owner, title, now)
            return await resolveUserId(chat) === owner ? reply : unavailable
        })(), 2000)
        return result ?? unavailable
    } catch {
        return unavailable
    }
}
