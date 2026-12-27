# Direct Chief terminal receipts v1

This is an offline contract. Only tests import the projector. The existing [Dock connector](dock-connector.md) continues to handle chat, tool calls and signed webhooks. No flag enables receipts. Do not submit work to discover whether a peer supports v1.

## Evidence required before binding

1. A future trusted caller must load an explicitly enrolled, live connection and its original private chat and user. Keep the Dock owner, workspace, connection, link and credential generation pinned. The current chat-code flow can lack a bound user. Such a connection is ineligible.
2. Persist one 64-character lowercase hex client ID per intent before dispatch. Compute the fingerprint as lowercase SHA-256 hex of the exact trimmed UTF-8 message sent. Retain the same ID and fingerprint across retries. The current sender generates shorter IDs. Never reinterpret a legacy submission as enrolled work.
3. The proposed direct Chief POST to `/api/connector/runs` carries only `message` and `client_message_id`. Require the scoped credential and `X-Dock-Terminal: 1`, `X-Dock-Workspace`, `X-Dock-Link` and `X-Dock-Generation` on every request. A 201 or replayed 200 ACK supplies a candidate run ID.
4. Fetch independent acceptance evidence with GET on the same pinned endpoint, adding `X-Dock-Acceptance: 1`, `X-Dock-Run` and `X-Dock-Client`. Require the complete binding on 202 or 200. Neither status proves execution. Never follow redirects or bind an ID from display text.

## Terminal evidence

An ordinary authenticated GET omits the acceptance header. A 202 with null leaves the state unchanged. A 200 may supply the exact v1 event. For a webhook, first verify the timestamp and signature over the original body with `verifyDockSignature`. Never pass unverified data or a user-supplied previous receipt to the projector. A deterministic event ID correlates a packet and does not authenticate it.

The projector accepts only revision 1 for the exact accepted run. Cancellation and failure require explicit terminal evidence. A successful run without affirmative storage evidence remains `succeeded`. Only success with `result_saved: true` becomes `saved`. No state proves notification delivery, billing or approval. Private receipts stay outside public per-turn SourceRecords.

A null projection means reject the observation and retain prior evidence. Surface unavailable when verification fails. Replays return the same object. Two valid outcomes for one revision, or two proven runs for one intent, yield a sticky conflict retaining the first evidence. Suppress notices and automatic retries pending explicit review.

## Activation remains blocked

Before wiring this into the application, require a protected Dock writer, binding rechecks around network calls, atomic attempt-fenced persistence and durable conflict handling. Reconcile early events by authenticated lookup after binding. Never trust ordinary member-writable rows. Retire stale pairings and old workers safely. Handle ambiguous dispatch and delivery separately. The pure reducer cannot provide these guarantees.

Run the offline tests with `npm test -- src/__tests__/dock-terminal-receipt.test.ts`.
