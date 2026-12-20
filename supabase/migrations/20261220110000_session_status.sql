-- What every Claude session on the mini is doing, for the iPhone sessions widget.
-- Products/sessions-app writes one row a minute; the todo connector's sessions_status reads it.
-- Behind the same lock as the board, without its 'open' case: no key and no sign-in sees nothing.

create table if not exists public.session_status (
  id         text primary key,
  data       jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.session_status enable row level security;
revoke all on public.session_status from anon, authenticated;
grant select, insert, update on public.session_status to anon, authenticated;

create policy "session_status read" on public.session_status
  for select using ((select public.board_access()) in ('owner', 'agent'));
create policy "session_status insert" on public.session_status
  for insert with check ((select public.board_access()) = 'agent');
create policy "session_status update" on public.session_status
  for update using ((select public.board_access()) = 'agent')
  with check ((select public.board_access()) = 'agent');

notify pgrst, 'reload schema';
