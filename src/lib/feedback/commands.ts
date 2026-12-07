import { decideLesson, listLessons, type LessonRow } from './store'

export type LessonCommand = { kind: 'list' } | { kind: 'decide'; seq: number; approve: boolean }

/** Owner-only texts: "lessons", "approve lesson 3", "reject lesson 3". */
export function parseLessonCommand(text: string): LessonCommand | null {
    const t = text.trim().toLowerCase().replace(/[.!]+$/, '')
    if (t === 'lessons' || t === '/lessons' || t === 'show lessons' || t === 'pending lessons') return { kind: 'list' }
    const m = t.match(/^(approve|reject|revoke)(?: lesson)? #?(\d{1,6})$/)
    if (m && t.includes('lesson')) return { kind: 'decide', seq: Number(m[2]), approve: m[1] === 'approve' }
    return null
}

export function renderLessons(rows: LessonRow[]): string {
    const pending = rows.filter((r) => r.status === 'pending')
    const approved = rows.filter((r) => r.status === 'approved')
    if (!pending.length && !approved.length) return 'No lessons yet. They show up here after Dinghy fails or you complain, and nothing applies until you approve it.'
    const lines: string[] = []
    if (pending.length) {
        lines.push('Waiting on you:')
        for (const r of pending) lines.push(`${r.seq}. ${r.text} (seen ${r.evidence_count}x in ${r.chat_count} chat${r.chat_count === 1 ? '' : 's'})`)
        lines.push('Say "approve lesson N" or "reject lesson N".')
    }
    if (approved.length) {
        lines.push(pending.length ? '' : 'Nothing waiting.', 'In use:')
        for (const r of approved) lines.push(`${r.seq}. ${r.text}`)
        lines.push('Say "reject lesson N" to turn one off.')
    }
    return lines.filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n')
}

export async function runLessonCommand(cmd: LessonCommand, by: string): Promise<string> {
    if (cmd.kind === 'list') return renderLessons(await listLessons())
    const row = await decideLesson(cmd.seq, cmd.approve, by)
    if (!row) return `Lesson ${cmd.seq} is not waiting on a decision${cmd.approve ? '' : ' or in use'}.`
    return cmd.approve
        ? `Approved. Dinghy will follow lesson ${row.seq} from the next run: ${row.text}`
        : `Rejected lesson ${row.seq}. It will not be used.`
}
