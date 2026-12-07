-- Feedback loop (Beacon-style): failed runs and user complaints become per-chat flags,
-- a deterministic curator proposes a lesson as PENDING, the owner approves or rejects it,
-- and only approved lessons are loaded into later runs.
--
-- Metadata only. Flags hold a kind, a short code and a deliverable kind, never message
-- text. Lessons are fixed server-side templates, so a lesson never contains user data.
-- Service-role only. Idempotent.

create table if not exists public.dinghy_feedback_flags (
    id bigint generated always as identity primary key,
    chat_guid text not null,
    flag_hash text not null check (length(flag_hash) between 8 and 64),
    kind text not null check (kind in ('api_error','deadline','empty_synthesis','no_file','source_binding','unfulfilled_research','complaint_retry','complaint_missing','complaint_frustrated')),
    detail text check (length(detail) <= 80),
    deliverable_kind text check (length(deliverable_kind) <= 24),
    occurrences integer not null default 1,
    first_seen timestamptz not null default now(),
    last_seen timestamptz not null default now(),
    unique (chat_guid, flag_hash)
);
create index if not exists dinghy_feedback_flags_kind on public.dinghy_feedback_flags(kind);

create table if not exists public.dinghy_lessons (
    seq bigint generated always as identity primary key,
    lesson_key text not null unique check (length(lesson_key) between 1 and 64),
    text text not null check (length(text) between 1 and 400),
    source_kind text not null,
    status text not null default 'pending' check (status in ('pending','approved','rejected')),
    -- A curator proposal is machine-confirmed. Only an owner approval makes it human-reviewed.
    trust_tier text not null default 'machine-confirmed' check (trust_tier in ('unverified','machine-confirmed','human-reviewed')),
    evidence_count integer not null default 1,
    chat_count integer not null default 1,
    created_at timestamptz not null default now(),
    decided_at timestamptz,
    decided_by text,
    constraint dinghy_lessons_approved_is_reviewed check (status <> 'approved' or trust_tier = 'human-reviewed')
);

alter table public.dinghy_feedback_flags enable row level security;
alter table public.dinghy_lessons enable row level security;
revoke all on public.dinghy_feedback_flags from anon, authenticated;
revoke all on public.dinghy_lessons from anon, authenticated;
grant select, insert, update on public.dinghy_feedback_flags to service_role;
grant select, insert, update on public.dinghy_lessons to service_role;
grant usage, select on sequence public.dinghy_feedback_flags_id_seq to service_role;
grant usage, select on sequence public.dinghy_lessons_seq_seq to service_role;

-- One atomic write: bump or create the flag, then create or strengthen the PENDING lesson.
-- An existing lesson keeps its text and status (an approved or rejected lesson is never
-- rewritten or re-opened by new evidence); only its counters move.
create or replace function public.dinghy_feedback_record(
    p_chat_guid text, p_flag_hash text, p_kind text, p_detail text, p_deliverable text,
    p_lesson_key text, p_lesson_text text
) returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
    v_new boolean;
begin
    insert into public.dinghy_feedback_flags as f (chat_guid, flag_hash, kind, detail, deliverable_kind)
    values (p_chat_guid, p_flag_hash, p_kind, left(p_detail, 80), left(p_deliverable, 24))
    on conflict (chat_guid, flag_hash)
    do update set occurrences = f.occurrences + 1, last_seen = now()
    returning (xmax = 0) into v_new;

    insert into public.dinghy_lessons as l (lesson_key, text, source_kind)
    values (p_lesson_key, p_lesson_text, p_kind)
    on conflict (lesson_key)
    do update set evidence_count = l.evidence_count + 1,
                  chat_count = l.chat_count + case when v_new then 1 else 0 end;
end;
$$;

-- Owner decision. Approve only from pending; reject from pending or approved (a revoke).
create or replace function public.dinghy_lesson_decide(p_seq bigint, p_approve boolean, p_by text)
returns table (seq bigint, text text, status text)
language plpgsql
security invoker
set search_path = public
as $$
begin
    if p_approve then
        return query
        update public.dinghy_lessons l
           set status = 'approved', trust_tier = 'human-reviewed', decided_at = now(), decided_by = left(p_by, 80)
         where l.seq = p_seq and l.status = 'pending'
        returning l.seq, l.text, l.status;
    else
        return query
        update public.dinghy_lessons l
           set status = 'rejected', trust_tier = 'machine-confirmed', decided_at = now(), decided_by = left(p_by, 80)
         where l.seq = p_seq and l.status in ('pending', 'approved')
        returning l.seq, l.text, l.status;
    end if;
end;
$$;

revoke all on function public.dinghy_feedback_record(text,text,text,text,text,text,text) from public, anon, authenticated;
revoke all on function public.dinghy_lesson_decide(bigint,boolean,text) from public, anon, authenticated;
grant execute on function public.dinghy_feedback_record(text,text,text,text,text,text,text) to service_role;
grant execute on function public.dinghy_lesson_decide(bigint,boolean,text) to service_role;

comment on table public.dinghy_feedback_flags is 'Per-chat failure and complaint flags. Metadata only, no message text.';
comment on table public.dinghy_lessons is 'Curator-proposed lessons. Only status=approved rows are read into runs.';
