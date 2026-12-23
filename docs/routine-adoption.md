# Synthetic inbox watch · review checklist

- [x] Audit Dinghy efea737 and Dock aaac187. Local reference fork [Botstack 266f90910c7ebfc5b3aed2bf8eb16ba3d71c7a4b](https://github.com/ComposioHQ/botstack/tree/266f90910c7ebfc5b3aed2bf8eb16ba3d71c7a4b), [Sampark Inc. MIT](licenses/botstack.txt). Adapt the timezone parser from src/server/routines/schedule.ts. Existing cron-parser, Zod and Vitest are MIT, PGlite is Apache-2.0. No new dependencies or upstream install.
- [x] P0. Use the reminders tick. Botstack tick-routines advances before enqueue and Dinghy reminders undo a failed enqueue. Commit due work and advance together instead. Keep run-routine's bounded retry and quiet result. Replace dispatch-composio-event payload text with a closed, signed fixture and retain its owner and enabled checks.
- [x] P0. Test a private chat through proposed brief and outbox in a disposable database. Validate the contract at both ends with loopback HTTP.
- [x] P0. Recover missed synthetic replies by polling, checkpoint accepted work, reconcile expired cursors and verify thread freshness before staging.
- [ ] Before any live pilot, review erasure and retention, credential rotation, consent and revocation through delivery. Integrate grant issuance and cancellation with the existing link lifecycle. Keep Dock responsible for approval and spend.
- [ ] P1. Model the explicit account and waiting state from session-config over first-party OAuth. Test a fake manifest for discovery, expiry, revocation and approvals before considering a provider.
- [ ] P2. Evaluate owner USER.md and bot SOUL.md exports separately against memory.ts isolation. Exclude group transcripts, require scoped import consent. Track setup checkpoints like run-setup with idempotent link verification. No channel migration.

## Reproduce the offline slice

Apply the full Dinghy patch to efea737ed6c5b02c2df99f6ec6b9b36211d8059f and the Dock patch to b0ef56597a987ba52db6b12c3ae3d16b61b15b12. Run `npm ci --ignore-scripts` in both. From Dinghy run the following with an absolute path to the reviewed Dock checkout.

```sh
DOCK_FIXTURE_ROOT=/absolute/path/to/dock npm test -- inbox-watch
```

All thirteen tests should run. Without DOCK_FIXTURE_ROOT, twelve run with a stubbed fetch and the cross-product case skips. Vitest supplies synthetic identities, ephemeral databases, fake encryption and signing keys, and a loopback server. It imports the actual Dock POST handler from this checkout. Dock unit command is `node --test test/inbox-brief.test.mjs`.

Only NODE_ENV=test plus DINGHY_FIXTURE_WATCH=1 enables this code. The SQL fixture is outside migrations. Never load it into a connected instance. Production cannot opt into this route with the flag alone.

The test drives handleSpectrumMessage with `fixture watch on` or `fixture watch silent`, then `fixture watch list` and `fixture watch off`. One immutable opt-in per disposable database and chat. Repeating enable preserves the original settings and budget. Disable is terminal. A new test starts with a fresh subscription. In event mode the first due date and daily recurrence use 09:00 in the bound owner's IANA zone. A missed check coalesces to one quiet synthetic scan. Twelve total accepted inputs or seven days end intake. Zone or link changes fail closed. This fixture does no mailbox polling.

## Source reliability · synthetic polling

The current VIP email pulse in src/lib/spectrum/founder-pulse.ts reads up to five recent unread important messages and deduplicates alerts by user and message. It does not store a mailbox change cursor. The Gmail tools and connect research also list messages on demand. These paths remain untouched.

Google documents [delayed and dropped notifications](https://developers.google.com/workspace/gmail/api/guides/push) and [full synchronization after a history 404](https://developers.google.com/workspace/gmail/api/guides/sync). The fixture models those failure modes with a single fictional thread and an injected source. It implements no Google transport or Pub/Sub registration.

- Use `fixture watch poll` or `fixture watch poll silent` for the initial opt-in. The existing minute reminders cron polls while the watch is enabled, bound, unexpired and has budget. Existing signed events can only read an already accepted receipt in this mode. Delayed, repeated and out-of-order hints cannot move the checkpoint or create work.
- Each read includes the fixed owner and selected account. The watch row binds those to the exact chat, link and workspace. Cursor and page tokens are opaque strings, never numeric or sorted. A null initial cursor requests the complete fictional thread. Each window allows three pages of four messages, with a two-second timeout per read. A 404 discards any partial history and permits one bounded snapshot. Missing terminal tokens, page loops, invalid scope or incomplete windows defer without advancing. Persistent overflow requires review and a larger or resumable scan before live use.
- A watch-row lock and UUID revision fence concurrent readers. One transaction inserts only unseen message IDs and qualification booleans, debits the budget and records the final cursor. A rejected write or insufficient budget rolls back the entire window. Accepted backlog drains before more polling. An unchanged cursor is safe. Raw mail and provider errors stay out of logs, receipts and Dock.
- A fresh read of the latest reply is mandatory before every qualifying staging attempt. Only the same still-positive message can proceed after a final lease and opt-in check. A later reply, missing thread or changed content quietly supersedes the old match. A failed read retries within the existing lease budget. The last read and remote commit are separate, so a change during that gap still requires reconciliation. This milestone does not retract already staged work.
- Quiet hours, silent mode and live conversation checks control private notifications. They do not authorize an external action. The test-only bridge can stage an internal draft while suppressing the notification. A source failure reports only `fixtureDeferred` alongside ordinary reminder counts.

## Version 1 wire contract

Dinghy src/lib/spectrum/inbox-watch.ts constructs the request. Dock lib/inbox-brief.ts validates it. The sender signs the raw JSON bytes using the existing timestamp + HMAC convention in lib/dock/hmac with independent test keys. The replay window is five minutes.

1. In direct event mode ingestFixture accepts only the fixed owner, direct chat, workspace, account, synthetic source, inbox.reply kind, partner-demo thread, current watch UUID, event ID, v=1 and a bounded body. Only the exact positive fixture qualifies. The database keeps evidence and a boolean. The watch binds one provider/account and dedupes by watch plus event ID, or by the stored due instant. A replay reads the existing workflow.
2. GET /api/cron/reminders leases one row per tick for 60 seconds. Stage failures back off 30 then 60 seconds. Three failed attempts are terminal. Lease IDs fence completion. A lost acknowledgement retries the same workflow. After three failures reconcile manually by occurrence, without generating a replacement ID.
3. POST /api/connector/inbox-briefs receives only v=1, kind=synthetic.partner-reply, account=fixture-inbox, Dinghy owner, watch, workspace, link and occurrence. Dinghy rechecks the linked row before decrypting the connector bearer. The stored origin must exactly match FIXTURE_DOCK_ORIGIN on IPv4 loopback. Redirects are forbidden. Dock checks HMAC, bearer and current scope. Success is 201 for a new proposal or 200 for an existing one, with matching workspace, occurrence, briefId, state=proposed, spentCents=0 and replayed. No email content, contact detail, chat transcript, user-selected goal or tool name crosses the boundary.
4. The private service receipt contains workflow, evidence, stage, brief, eligible and dedupe. A successful match may enqueue one Spectrum reply atomically with completion. Silent mode, the owner's quiet hours, outside 08:00–21:00 local time or a user message in the last ten minutes suppress that reply. No synthetic outbox row leaves the disposable database.

## Dock staging and recovery

Dock's normal connector runs route starts work. Its MCP staging path requires broader file_run rights and createBriefs writes the ledger separately. The isolated route uses authenticateConnectorToken and composeScopedSwarmBrief. A single deal-flow assignment drafts internal notes. A one-cent proposed ceiling satisfies the minimum budget constraint. Nothing is charged, approved or queued. The resulting project_briefs row is available to the existing owner review and approval path. No approval endpoint is invoked.

The trusted test setup inserts an expiring inbox_brief_grants row for the exact watch, Dinghy owner, account and connection. Grant issuance is never a request parameter. db/pilots/inbox-brief-v1.sql locks that grant, the current connection and workspace, checking ownership, link, token hash and revocation. A unique occurrence claims the receipt in the same transaction as the proposed brief and brief_proposed ledger entry. A replay must still be authorized and match the original scope. Removed or decided briefs cannot be recreated by replay. An occurrence tombstone survives brief deletion.

## Evidence and release gates

The joint test starts at handleSpectrumMessage and the authenticated reminders GET handler, then crosses HTTP to Dock. It injects a failing ledger constraint and drops the first successful response. It expects rollback, one 201, replay with 200 and the same brief ID in Dinghy. It also checks revoked links between authentication and write, expired grants, changed owners, forged signatures, account substitution, duplicate delivery and zero runs or approvals. Supabase transport and channel provisioning are simulated. PGlite executes Dock migrations 0007_project_briefs_ledger, 0008_connector and 0009_task_assignments plus both fixtures on separate databases with minimal prerequisites. Independent PostgreSQL 17.12 races used twelve clients. Dinghy debited the budget once. Dock created one receipt, one proposal and one ledger entry, returned eleven replays and created no runs.

Before any live use, review data retention for receipt tombstones and implement account erasure. Bind grants to explicit consent and propagate cancellation across both products, including already leased work and pending delivery. Disabling Dinghy alone cannot retract an in-flight request already accepted by Dock. Verify full migrations, RLS with authenticated users, token rotation, protected service transport and the real Dock inbox display. Keep live mail, external events and spending out of the fixture.

## Approval boundary

Stop at the offline source proof. A real pilot requires explicit authorization for a named owner, inbox account, read scope, matching rule, destination workspace and notification preferences. Review consent expiry, revocation and storage policy before enabling it. Deployment, database migrations and any provider subscription require separate authorization. This fixture does not authorize mail sends, inference, spend, approval or execution.
