# Feedback loop (Beacon shape, first version)

Failures and complaints teach later runs, and only after the owner says yes.

    failed run / complaint -> flag (per chat) -> curator proposes a lesson (PENDING)
        -> owner approves or rejects -> approved lessons load into later runs

Reused from Dock's Beacon: flags, curator that only proposes, trust tiers
(`machine-confirmed` for a proposal, `human-reviewed` only after an owner approval),
no auto-apply.

## What is recorded
- Flags: `api_error`, `deadline`, `empty_synthesis`, `no_file`, `source_binding`,
  `unfulfilled_research`, `complaint_retry|missing|frustrated`. Taken from the run
  stages Dinghy already emits (`src/lib/feedback/flags.ts`) and from short complaint
  messages. A flag stores a kind, a short code and a deliverable kind. Never message
  text. Table `dinghy_feedback_flags`, unique per (chat, kind, deliverable).
- Lessons: `dinghy_lessons`. The curator (`curator.ts`) is a fixed library of short
  templates. No model call and no user text, so a lesson cannot hold user data and a
  Dinghy request never waits on a curator. Lessons are global (one decision applies to
  every chat) and count evidence (`evidence_count`, `chat_count`).

## Owner review (owner chat only)
- `lessons` lists what is waiting, with how often and in how many chats it was seen.
- `approve lesson N` / `reject lesson N`. Reject also turns an approved lesson off.
- An approved or rejected lesson is never rewritten or re-opened by new evidence.

## Loading
Approved + `human-reviewed` rows only, at most 5 lessons and 700 characters, appended
to the memory block, framed as guidance and not as user instructions. Read-only, one
query cached for 60s, 800ms timeout. Any failure means no lessons.

## Switch
`DINGHY_FEEDBACK_LOOP=off` stops recording, review commands and loading.

## Not in v1
Rich evidence (message text, tool traces), curator proposals written by a model,
per-user lessons, automatic ping to the owner when a lesson is waiting, retention
cleanup for flags. Migration `083_feedback_loop.sql` must be applied before flags are
stored; until then writes fail quietly and loading returns nothing.
