-- The Restart all button of the iPhone sessions widget. A tap adds a row through the todo connector;
-- Products/sessions-app/agent/restart.py on the mini picks it up and writes back how it went.
-- The check is the point: a row can ask for this one thing and carries no text to run.

create table if not exists public.session_commands (
  id          uuid primary key default gen_random_uuid(),
  action      text not null default 'restart_idle' check (action = 'restart_idle'),
  asked_at    timestamptz not null default now(),
  started_at  timestamptz,
  finished_at timestamptz,
  result      jsonb
);

-- One open request at a time, so a double tap can't queue two restarts.
create unique index if not exists session_commands_one_open on public.session_commands (action) where finished_at is null;

alter table public.session_commands enable row level security;
revoke all on public.session_commands from anon, authenticated;
grant select on public.session_commands to anon, authenticated;
grant insert (action) on public.session_commands to anon, authenticated;
grant update (started_at, finished_at, result) on public.session_commands to anon, authenticated;

create policy "session_commands read" on public.session_commands
  for select using ((select public.board_access()) in ('owner', 'agent'));
create policy "session_commands insert" on public.session_commands
  for insert with check ((select public.board_access()) = 'agent');
create policy "session_commands update" on public.session_commands
  for update using ((select public.board_access()) = 'agent')
  with check ((select public.board_access()) = 'agent');

notify pgrst, 'reload schema';
