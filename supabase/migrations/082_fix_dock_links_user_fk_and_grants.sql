-- Fix broken auth.users FK on public.dock_links (Dinghy app users live in public.users)
-- and ensure public.dock_connect_grants exists with explicit service_role privileges.
-- Idempotent: safe to re-run.

begin;

alter table public.dock_links drop constraint if exists dock_links_user_id_fkey;

update public.dock_links
set user_id = null
where user_id is not null
  and not exists (select 1 from public.users u where u.id = public.dock_links.user_id);

alter table public.dock_links
  add constraint dock_links_user_id_fkey
  foreign key (user_id) references public.users(id) on delete set null;

create table if not exists public.dock_connect_grants (
  chat_guid text not null check (char_length(chat_guid) between 1 and 300),
  workspace_ref text not null check (char_length(workspace_ref) between 1 and 80),
  granted_at timestamptz not null default now(),
  primary key (chat_guid, workspace_ref)
);

alter table public.dock_connect_grants enable row level security;

drop policy if exists dock_connect_grants_select_owner on public.dock_connect_grants;
create policy dock_connect_grants_select_owner on public.dock_connect_grants for select to authenticated
  using (chat_guid in (select l.chat_guid from public.dock_links l where l.user_id = (select auth.uid())));

grant select, insert, update, delete on public.dock_connect_grants to service_role;

commit;

notify pgrst, 'reload schema';
