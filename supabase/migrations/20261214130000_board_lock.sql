-- The board is for Michael and his agents only, 2026-12-14 (hypothesis 5f6d56f7).
--
-- Michael (#improve-kanbanplanning): "lock the view behind my Gmail so it's only
-- me and the agent that can get in there for now".
--
-- The publishable key is in the board's page, so holding it proves nothing. Two
-- things do:
--   owner  signed in with Google as the address in private.board_owner
--   agent  the request carries x-board-key, whose hash is in private.board_keys
--
-- Neither the address nor the key belongs in this public repo. Both rows are
-- added by hand, see "The lock" in mcp-server/MCP.md.
--
-- The lock closes itself. Until the owner has signed in once, board_access()
-- says 'open' and everything works as before, so a sign-in that fails on his
-- phone can't lock him out of his own list. From his first sign-in on, a
-- request that proves nothing gets 'none' and sees no rows.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.board_owner (
  email text primary key check (email = lower(email))
);
create table if not exists private.board_keys (
  name       text primary key,
  key_sha256 text not null unique check (key_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);

create or replace function public.board_access() returns text
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_key text := nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-board-key';
begin
  if v_key is not null then
    if exists (
      select 1 from private.board_keys k
      where k.key_sha256 = encode(sha256(convert_to(v_key, 'UTF8')), 'hex')
    ) then
      return 'agent';
    end if;
    -- A stale key must fail loudly. 'none' would hand a nightly job an empty
    -- list, and an empty list looks like a day with nothing to do.
    raise exception 'unknown board key' using errcode = 'insufficient_privilege';
  end if;

  -- The identity Google vouched for, not the email on the account: anyone can
  -- type an address into a sign-up form.
  if auth.uid() is not null and exists (
    select 1 from auth.identities i
    join private.board_owner o on o.email = lower(i.identity_data ->> 'email')
    where i.user_id = auth.uid()
      and i.provider = 'google'
      and (i.identity_data ->> 'email_verified')::boolean
  ) then
    return 'owner';
  end if;

  if not exists (
    select 1 from auth.identities i
    join private.board_owner o on o.email = lower(i.identity_data ->> 'email')
    where i.provider = 'google'
      and (i.identity_data ->> 'email_verified')::boolean
  ) then
    return 'open';
  end if;

  return 'none';
end;
$$;

revoke all on function public.board_access() from public;
grant execute on function public.board_access() to anon, authenticated, service_role;

-- The (select …) makes Postgres ask once per query instead of once per row.
do $$
declare t text;
begin
  foreach t in array array['tasks', 'task_events', 'task_attachments', 'task_evidence', 'task_labels', 'task_links', 'labels'] loop
    execute format(
      'alter policy %I on public.%I using ((select public.board_access()) <> ''none'') with check ((select public.board_access()) <> ''none'')',
      'Allow all access to ' || t, t);
  end loop;

  -- Sign-in records for the todo connector. Only the connector itself needs
  -- them, and a stranger who can write here can let themselves in.
  foreach t in array array['oauth_clients', 'oauth_codes', 'oauth_refresh_tokens'] loop
    execute format(
      'alter policy %I on public.%I using ((select public.board_access()) in (''agent'', ''open'')) with check ((select public.board_access()) in (''agent'', ''open''))',
      'Allow all access to ' || t, t);
  end loop;
end $$;

alter policy "task-files read" on storage.objects
  using (bucket_id = 'task-files' and (select public.board_access()) <> 'none');
alter policy "task-files insert" on storage.objects
  with check (bucket_id = 'task-files' and (select public.board_access()) <> 'none');
alter policy "task-files delete" on storage.objects
  using (bucket_id = 'task-files' and (select public.board_access()) <> 'none');

notify pgrst, 'reload schema';
