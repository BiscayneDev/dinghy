-- Disposable test databases only. Deliberately outside the deployment sequence.
begin;
create table public.inbox_watch (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.users on delete cascade,
  chat text unique not null references public.spectrum_identities(chat_guid) on delete cascade,
  link text not null, workspace text not null,
  account text not null check (account = 'fixture-inbox'),
  polling boolean not null default false,
  source_cursor text check (char_length(source_cursor) between 1 and 256),
  revision uuid not null default gen_random_uuid(),
  zone text not null, due timestamptz not null,
  enabled boolean not null default false, notify boolean not null default false,
  expires timestamptz not null default now() + interval '7 days',
  remaining int not null default 12 check (remaining between 0 and 12)
);
create table public.inbox_occurrence (
  workflow uuid primary key default gen_random_uuid(),
  watch uuid not null references public.inbox_watch on delete cascade,
  evidence text not null, qualified boolean not null,
  state text not null default 'pending' check (state in ('pending','leased','failed','quiet','proposed')),
  attempts int not null default 0, available timestamptz not null default now(),
  lease uuid, brief uuid, eligible boolean not null default false,
  unique(watch,evidence)
);
alter table public.inbox_watch enable row level security;
alter table public.inbox_occurrence enable row level security;
revoke all on public.inbox_watch, public.inbox_occurrence from public, anon, authenticated;

-- v1 permits exactly one synthetic direct chat. The watch UUID fences old configurations.
create function public.inbox_watch_v1(op text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  w inbox_watch;
  o inbox_occurrence;
  u users;
  l dock_links;
  local_time time;
  evidence_key text;
  deliver boolean;
  item jsonb;
  inserted int := 0;
begin
  if (p->>'chat') is distinct from 'any;-;+12025550123' or
     (p->>'owner') is distinct from '11111111-1111-4111-8111-111111111111' or
     (p->>'account') is distinct from 'fixture-inbox' or
     (p->>'workspace') is distinct from '22222222-2222-4222-8222-222222222222' then
    raise exception 'invalid scope';
  end if;
  select a.* into strict u from users a join spectrum_identities i on i.user_id=a.id
    where i.chat_guid=p->>'chat' and a.id::text=p->>'owner'
      and i.bound_at is not null and i.handle='+12025550123' for share of i,a;
  select * into strict l from dock_links where chat_guid=p->>'chat' and user_id=u.id
    and workspace_ref=p->>'workspace' and status='linked' for share;
  if op='zone' then return to_jsonb(u.timezone); end if;
  if op='enable' then
    if u.timezone is distinct from (p->>'zone') then raise exception 'stale timezone'; end if;
    insert into inbox_watch(owner_id,chat,link,workspace,account,zone,due,enabled,notify,polling)
      values(u.id,l.chat_guid,l.link_ref,l.workspace_ref,p->>'account',u.timezone,
        (p->>'next')::timestamptz,true,(p->>'notify')::boolean,coalesce((p->>'polling')::boolean,false))
      on conflict(chat) do nothing;
  end if;
  select * into w from inbox_watch where chat=l.chat_guid and owner_id=u.id
    and link=l.link_ref and workspace=l.workspace_ref and account=p->>'account' for update;
  if not found then return null; end if;
  if op='disable' then
    update inbox_watch set enabled=false where id=w.id;
    update inbox_occurrence set state='failed',lease=null where watch=w.id and state in ('pending','leased');
    return null;
  end if;
  if op in ('enable','list') then
    return to_jsonb(w) || jsonb_build_object('active',w.enabled and w.expires>now() and w.zone=u.timezone);
  end if;
  if not w.enabled or w.expires<=now() or w.zone is distinct from u.timezone
    or (p->>'watch') is distinct from w.id::text then raise exception 'inactive'; end if;

  if op='backlog' then
    return to_jsonb(exists(select from inbox_occurrence where watch=w.id and state in ('pending','leased')));
  end if;

  if op='poll' then
    -- The watch lock serializes acceptance. A stale reader cannot overwrite a newer
    -- cursor, even if the provider returned the same opaque cursor twice.
    if not w.polling or (p->>'revision') is distinct from w.revision::text then return to_jsonb(false); end if;
    if jsonb_typeof(p->'cursor') is distinct from 'string'
      or jsonb_typeof(p->'messages') is distinct from 'array'
      or jsonb_array_length(p->'messages')>12 then raise exception 'invalid window'; end if;
    for item in select * from jsonb_array_elements(p->'messages') loop
      if coalesce(item->>'event','') !~ '^[a-z0-9-]{1,48}$'
        or jsonb_typeof(item->'qualified') is distinct from 'boolean' then raise exception 'invalid event'; end if;
      insert into inbox_occurrence(watch,evidence,qualified)
        values(w.id,'synthetic:reply:' || (item->>'event'),(item->>'qualified')::boolean)
        on conflict(watch,evidence) do nothing;
      if found then inserted := inserted+1; end if;
    end loop;
    if inserted>w.remaining then raise exception 'insufficient watch budget'; end if;
    update inbox_watch set source_cursor=p->>'cursor',revision=gen_random_uuid(),
      remaining=remaining-inserted where id=w.id;
    return to_jsonb(true);
  end if;

  if op in ('event','tick') then
    if op='tick' then
      if w.due>now() or w.due is distinct from (p->>'due')::timestamptz then return null; end if;
      evidence_key := 'daily:' || extract(epoch from w.due)::text;
    else
      evidence_key := 'synthetic:reply:' || (p->>'event');
    end if;
    select * into o from inbox_occurrence where watch=w.id and evidence=evidence_key;
    if found then return to_jsonb(o) || '{"replayed":true}'::jsonb; end if;
    -- Signed hints may read existing receipts but cannot create work for polling watches.
    if w.polling or w.remaining=0 then return null; end if;
    insert into inbox_occurrence(watch,evidence,qualified)
      values(w.id,evidence_key,op='event' and (p->>'qualified')::boolean) returning * into o;
    update inbox_watch set remaining=remaining-1,
      due=case when op='tick' then (p->>'next')::timestamptz else due end where id=w.id;
    return to_jsonb(o) || '{"replayed":false}'::jsonb;
  end if;

  if op='claim' then
    update inbox_occurrence set state='failed',lease=null where watch=w.id
      and state='leased' and available<=now() and attempts>=3;
    select * into o from inbox_occurrence where watch=w.id and state in ('pending','leased')
      and available<=now() and attempts<3 order by available,workflow limit 1 for update skip locked;
    if not found then return null; end if;
    update inbox_occurrence set state='leased',attempts=attempts+1,lease=gen_random_uuid(),
      available=now()+interval '1 minute' where workflow=o.workflow returning * into o;
    return to_jsonb(o);
  end if;

  select * into strict o from inbox_occurrence where watch=w.id and workflow=(p->>'workflow')::uuid
    and state='leased' and lease=(p->>'lease')::uuid and available>now() for update;
  if op='preflight' then return to_jsonb(w.polling and o.qualified); end if;
  if op='superseded' and w.polling then
    update inbox_occurrence set state='quiet',lease=null,qualified=false where workflow=o.workflow returning * into o;
  elsif op='retry' then
    update inbox_occurrence set state=case when attempts>=3 then 'failed' else 'pending' end,
      lease=null,available=now()+interval '30 seconds'*attempts where workflow=o.workflow returning * into o;
  elsif op='finish' then
    if o.qualified <> (p->>'brief' is not null) then raise exception 'unexpected brief'; end if;
    local_time := (now() at time zone w.zone)::time;
    deliver := o.qualified and w.notify and local_time>=time '08:00' and local_time<time '21:00'
      and case when u.quiet_hours_start is null and u.quiet_hours_end is null then true
        when u.quiet_hours_start < u.quiet_hours_end then local_time<u.quiet_hours_start or local_time>=u.quiet_hours_end
        else local_time>=u.quiet_hours_end and local_time<u.quiet_hours_start end
      and not exists(select from spectrum_messages where chat_guid=w.chat and role='user'
        and created_at>now()-interval '10 minutes');
    update inbox_occurrence set state=case when qualified then 'proposed' else 'quiet' end,
      lease=null,brief=(p->>'brief')::uuid,eligible=coalesce(deliver,false)
      where workflow=o.workflow returning * into o;
    if deliver then
      insert into spectrum_outbox(chat_guid,kind,text) values(w.chat,'reply',
        format('Synthetic partnership reply (%s). Draft %s awaits Dock approval. Workflow %s.',o.evidence,o.brief,o.workflow));
    end if;
  else raise exception 'unknown operation';
  end if;
  return to_jsonb(o);
end $$;
revoke all on function public.inbox_watch_v1(text,jsonb) from public,anon,authenticated;
grant execute on function public.inbox_watch_v1(text,jsonb) to service_role;
commit;
