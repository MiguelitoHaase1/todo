-- Ideas clipboard, 2026-12-30.
--
-- Michael: "a place for loose thoughts, not to-dos". One row per idea. The phone posts to the edge function
-- save-idea, the only writer. No link to tasks: he said not now.
--
-- Read with `td ideas`: his agents (board key) and he (Google login) may read, nobody else. This names the two
-- on purpose instead of `<> 'none'`: board_access() says 'open' to everyone if his login ever goes missing.

create table if not exists public.ideas (
  id         uuid primary key default gen_random_uuid(),
  text       text not null check (btrim(text, E' \t\r\n') <> ''),
  created_at timestamptz not null default now(),
  source     text not null default 'iphone'
);

-- The same words are the same idea, so a retry can't make a second row, not even two at the same moment.
create unique index if not exists ideas_text_once on public.ideas (md5(text));
create index if not exists ideas_newest on public.ideas (created_at desc);

alter table public.ideas enable row level security;
revoke all on public.ideas from anon, authenticated;
grant select on public.ideas to anon, authenticated;
grant select, insert, delete on public.ideas to service_role;
drop policy if exists "He and his agents read ideas" on public.ideas;
create policy "He and his agents read ideas" on public.ideas
  for select using ((select public.board_access()) in ('agent', 'owner'));

-- The phone's token. It can add an idea and nothing else. Made here, so it is never in a file in this repo.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'ideas_token') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'ideas_token');
  end if;
end $$;

create or replace function public.ideas_token_ok(candidate text)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select exists (
    select 1 from vault.decrypted_secrets
    where name = 'ideas_token' and decrypted_secret = candidate
  );
$$;

revoke all on function public.ideas_token_ok(text) from public, anon, authenticated;
grant execute on function public.ideas_token_ok(text) to service_role;
notify pgrst, 'reload schema';
