-- The Clear button beside each session in the iPhone sessions widget. It takes the same road as Restart all:
-- a tap adds a row through the todo connector, and Products/sessions-app/agent/restart.py on the mini picks it up.
-- A row still carries no text to run: a restart has no name, and a clear has a name of letters, digits, - and _.
-- The mini looks that name up in its own list; the router is refused here as well.
-- Changes no row. Only the check and the one-open-request index are replaced by wider ones.

begin;

alter table public.session_commands add column if not exists session text;

alter table public.session_commands drop constraint if exists session_commands_action_check;
alter table public.session_commands add constraint session_commands_action_check check (
  (action = 'restart_idle' and session is null)
  or (action = 'clear' and session is not null and session ~ '^[A-Za-z0-9_-]{1,40}$' and session <> 'discord')
);

-- One open request at a time: one restart, and one clear for each session.
create unique index if not exists session_commands_one_open_each
  on public.session_commands (action, coalesce(session, '')) where finished_at is null;
drop index if exists public.session_commands_one_open;

grant insert (action, session) on public.session_commands to anon, authenticated;

commit;

notify pgrst, 'reload schema';
