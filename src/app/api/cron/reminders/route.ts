import { tickFixture, watchEnabled } from '@/lib/spectrum/inbox-watch'
import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase/server'
import { enqueueOutbox } from '@/lib/spectrum/outbox'
import { reminderText } from '@/lib/spectrum/reminders'

/**
 * iMessage reminders: claim due rows (fired flips in the same statement, so
 * each fires once) and hand them to the Spectrum outbox; the spectrum-sweep
 * cron sends and retries. A row that cannot be enqueued is put back.
 * No quiet hours here: the user picked the time.
 */
async function fireImessageReminders(supabase: ReturnType<typeof createServerClient>): Promise<number> {
  const { data, error } = await supabase.rpc('dinghy_claim_due_reminders', { p_limit: 100 })
  if (error) {
    console.error('imessage reminders claim failed:', error.message)
    return 0
  }
  let queued = 0
  for (const r of (data as { id: string; chat_guid: string; message: string }[] | null) ?? []) {
    const id = await enqueueOutbox(r.chat_guid, 'reminder', reminderText(r.message))
    if (id) {
      queued++
    } else {
      await supabase.rpc('dinghy_reminder_unclaim', { p_id: r.id })
    }
  }
  return queued
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const supabase = createServerClient()
  const imessageQueued = await fireImessageReminders(supabase)
  if (watchEnabled() && process.env.CRON_SECRET) {
    try {
      await tickFixture()
    } catch {
      // Keep ordinary reminders independent. Never log a provider error or mail payload.
      return NextResponse.json({ fired: 0, imessageQueued, fixtureDeferred: true })
    }
  }
  return NextResponse.json({ fired: 0, imessageQueued })
}
