-- Disposable contract only. Legacy dock_outbound rows must never drive a v1 request.
create schema if not exists private;
create table private.dock_run_receipts (
    intent text primary key check (intent ~ '^[0-9a-f]{64}$'),
    scope jsonb not null,
    enrollment text not null,
    state text not null check (state in ('ready','sending','unknown','verified')),
    attempt integer not null default 0,
    lease_until timestamptz,
    receipt jsonb,
    notice uuid,
    check ((state='verified') = (receipt is not null)),
    check ((state='sending') = (lease_until is not null))
);
create unique index dock_receipt_run on private.dock_run_receipts ((scope->>'connection_id'),(receipt->>'run'))
    where receipt is not null;
alter table private.dock_run_receipts enable row level security;
revoke all on private.dock_run_receipts from public, anon, authenticated, service_role;
