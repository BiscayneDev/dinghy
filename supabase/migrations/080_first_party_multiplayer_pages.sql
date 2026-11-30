-- 080: First-party multiplayer Generative UI pages on getdinghy.sh/p/[token].
--
-- Extends public.dinghy_files in-place (zero new child FK tables so 068_account_erasure's
-- catalog-driven cleanup and erasure_write_guard cover every page automatically):
--   - share_token_hash: sha256(raw capability token); raw token is never stored in DB.
--   - subtitle / pdf_storage_path / reply_line / google_derived_page: render metadata for /p/[token].
--   - shared_state: bounded (<= 32 KB) multiplayer state (RSVPs, stay/option votes, checklists,
--     :::calc overrides, and :::pages state), mutated atomically under row lock via
--     public.dinghy_merge_page_state so concurrent group-chat taps never clobber each other.

begin;

alter table public.dinghy_files
  add column if not exists share_token_hash text
    check (share_token_hash is null or share_token_hash ~ '^[0-9a-f]{64}$'),
  add column if not exists subtitle text
    check (subtitle is null or char_length(subtitle) <= 240),
  add column if not exists pdf_storage_path text
    check (pdf_storage_path is null or char_length(pdf_storage_path) <= 400),
  add column if not exists reply_line text
    check (reply_line is null or char_length(reply_line) <= 32),
  add column if not exists google_derived_page boolean not null default false,
  add column if not exists shared_state jsonb not null default '{}'::jsonb
    check (jsonb_typeof(shared_state) = 'object' and pg_column_size(shared_state) <= 32768),
  add column if not exists shared_state_updated_at timestamptz;

create unique index if not exists dinghy_files_share_token_hash_idx
  on public.dinghy_files (share_token_hash)
  where share_token_hash is not null;

create or replace function public.dinghy_merge_page_state(
  p_token_hash text,
  p_kind text,
  p_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  f public.dinghy_files%rowtype;
  s jsonb;
  rsvps jsonb;
  checks jsonb;
  votes jsonb;
  pages_state jsonb;
  calc_state jsonb;
  k text;
  guest_name text;
  cur_arr jsonb;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return null;
  end if;

  select * into f
  from public.dinghy_files
  where share_token_hash = p_token_hash
    and deleted_at is null
    and revoked_at is null
    and (expires_at is null or expires_at > now())
  for update;

  if not found then
    return null;
  end if;

  s := coalesce(f.shared_state, '{}'::jsonb);

  if p_kind = 'rsvp' then
    k := left(coalesce(p_payload->>'guestId', ''), 48);
    if k = '' then
      raise exception 'invalid_guest_id';
    end if;
    rsvps := coalesce(s->'rsvps', '{}'::jsonb);
    if coalesce((p_payload->>'remove')::boolean, false) then
      rsvps := rsvps - k;
    else
      if not (rsvps ? k) and (select count(*) from jsonb_object_keys(rsvps)) >= 40 then
        raise exception 'rsvp_limit_reached';
      end if;
      rsvps := jsonb_set(rsvps, array[k], p_payload->'entry', true);
    end if;
    s := jsonb_set(s, '{rsvps}', rsvps, true);

  elsif p_kind = 'check' then
    k := left(coalesce(p_payload->>'itemId', ''), 80);
    if k = '' then
      raise exception 'invalid_item_id';
    end if;
    checks := coalesce(s->'checks', '{}'::jsonb);
    if not (checks ? k) and (select count(*) from jsonb_object_keys(checks)) >= 120 then
      raise exception 'check_limit_reached';
    end if;
    checks := jsonb_set(checks, array[k], to_jsonb(coalesce((p_payload->>'checked')::boolean, false)), true);
    s := jsonb_set(s, '{checks}', checks, true);

  elsif p_kind = 'vote' then
    k := left(coalesce(p_payload->>'optionId', ''), 80);
    guest_name := btrim(left(coalesce(p_payload->>'voter', ''), 40));
    if k = '' or guest_name = '' then
      raise exception 'invalid_vote';
    end if;
    votes := coalesce(s->'votes', '{}'::jsonb);
    cur_arr := coalesce(votes->k, '[]'::jsonb);
    if exists (select 1 from jsonb_array_elements_text(cur_arr) v where lower(v) = lower(guest_name)) then
      select coalesce(jsonb_agg(to_jsonb(v)), '[]'::jsonb) into cur_arr
      from jsonb_array_elements_text(cur_arr) v
      where lower(v) <> lower(guest_name);
    else
      if jsonb_array_length(cur_arr) >= 40 then
        raise exception 'vote_limit_reached';
      end if;
      cur_arr := cur_arr || jsonb_build_array(guest_name);
    end if;
    votes := jsonb_set(votes, array[k], cur_arr, true);
    s := jsonb_set(s, '{votes}', votes, true);

  elsif p_kind = 'pages' then
    pages_state := coalesce(p_payload->'state', '{}'::jsonb);
    if jsonb_typeof(pages_state) <> 'object' then
      raise exception 'invalid_pages_state';
    end if;
    s := jsonb_set(s, '{pagesState}', pages_state, true);

  elsif p_kind = 'calc' then
    k := left(coalesce(p_payload->>'calcId', ''), 48);
    if k = '' then
      raise exception 'invalid_calc_id';
    end if;
    calc_state := coalesce(s->'calcOverrides', '{}'::jsonb);
    calc_state := jsonb_set(calc_state, array[k], coalesce(p_payload->'values', '{}'::jsonb), true);
    s := jsonb_set(s, '{calcOverrides}', calc_state, true);

  else
    raise exception 'unsupported_state_kind';
  end if;

  if pg_column_size(s) > 32768 then
    raise exception 'shared_state_too_large';
  end if;

  update public.dinghy_files
  set shared_state = s,
      shared_state_updated_at = now()
  where id = f.id;

  return s;
end;
$$;

revoke all on function public.dinghy_merge_page_state(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.dinghy_merge_page_state(text, text, jsonb) to service_role;

commit;
notify pgrst, 'reload schema';
