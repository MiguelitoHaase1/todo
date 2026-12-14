-- Send a card to his PA, 2026-12-14.
--
-- Michael: "within a Kanban to-do card, click it and send a prompt straight to
-- the PA channel in Discord so that it right away acts on it".
--
-- What he types becomes a row here. A small program on the Mac mini posts it to
-- #pa, once (my-crm/bin/ask-poller.mjs, the same one the CRM's "Do it now"
-- uses). The PA reads the card, does the work and answers on the card through
-- agent_act and agent_log_work.
--
-- Whatever is posted there is followed as his own words. So only ask_pa() can
-- write a row, and only for him: the agents' key can read rows and mark them
-- posted, not make one or change the text.

create table if not exists public.task_asks (
  id         uuid primary key, -- made on the board, so sending twice makes one row
  task_id    uuid not null references public.tasks(id) on delete cascade,
  words      text not null check (length(words) between 1 and 1500),
  message    text not null check (length(message) <= 2000), -- what goes to Discord
  created_at timestamptz not null default clock_timestamp(),
  claimed_at timestamptz, -- set before posting, so a crash can't post twice
  posted_at  timestamptz,
  link       text check (link ~ '^https://discord\.com/'), -- the message in #pa
  error      text
);
create index if not exists task_asks_waiting on public.task_asks (created_at) where claimed_at is null;
create index if not exists task_asks_task_idx on public.task_asks (task_id);

alter table public.task_asks enable row level security;
revoke all on public.task_asks from anon, authenticated;
grant select on public.task_asks to anon, authenticated;
grant update (claimed_at, posted_at, link, error) on public.task_asks to anon;
create policy "He and his agents read asks" on public.task_asks
  for select using ((select public.board_access()) in ('owner', 'agent'));
create policy "The Mac mini marks them posted" on public.task_asks
  for update using ((select public.board_access()) = 'agent') with check ((select public.board_access()) = 'agent');

create or replace function public.ask_pa(p_id uuid, p_task_id uuid, p_words text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_words text := trim(coalesce(p_words, ''));
  v_title text;
  v_ask public.task_asks;
begin
  if public.board_access() is distinct from 'owner' then
    raise exception 'only Michael can send this' using errcode = 'insufficient_privilege';
  end if;
  if v_words = '' then raise exception 'write what should be done'; end if;
  if length(v_words) > 1500 then raise exception 'that is too long, 1500 characters is the most'; end if;
  select left(regexp_replace(title, '\s+', ' ', 'g'), 160) into v_title from public.tasks where id = p_task_id;
  if not found then raise exception 'that card is gone'; end if;

  -- His words first. The PA's instructions look for this last line.
  insert into public.task_asks (id, task_id, words, message)
  values (p_id, p_task_id, v_words,
          v_words || E'\n\n(Do it now, from the to-do board. Card ' || p_task_id || ': ' || v_title || ')')
  on conflict (id) do nothing;
  select * into v_ask from public.task_asks where id = p_id;
  return to_jsonb(v_ask);
end;
$$;
revoke all on function public.ask_pa(uuid, uuid, text) from public, anon;
grant execute on function public.ask_pa(uuid, uuid, text) to authenticated;

-- "PA is working on it" ends when the same agent changes the card. It only said
-- that a change was coming, and here it is.
create or replace function public.agent_work_ends() returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  delete from public.agent_actions
   where kind = 'work' and status = 'working' and agent = new.agent and task_id = new.task_id;
  return null;
end;
$$;
drop trigger if exists agent_work_ends on public.agent_actions;
create trigger agent_work_ends after insert on public.agent_actions
  for each row when (new.kind <> 'work' and new.task_id is not null)
  execute function public.agent_work_ends();

notify pgrst, 'reload schema';
