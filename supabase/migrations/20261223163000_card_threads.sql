-- Threads on a card, drawn as yarn, 2026-12-23 (hypothesis 9ef54b09).
--
-- Michael (#todo): "The yarn - but the logic needs to make sense". So the board
-- draws three facts and nothing it has guessed:
--
--   * thread       the topic an update belongs to. One topic, one strand.
--   * thread_from  the topic it grew out of. Without one, a strand starts by itself.
--   * needs        what only he can do next. It makes the end of the strand loose.
--
-- How a strand ends follows from its last knot, so no agent has to keep a status:
-- something he has to do = his turn, a prompt or work in progress = an agent has
-- it, anything else = tied off.
--
-- Agents that say nothing about threads still land right: a new row joins the
-- newest strand its own channel worked on or was asked in.

alter table public.agent_actions
  add column if not exists thread text check (length(thread) between 1 and 40),
  add column if not exists thread_from text check (length(thread_from) between 1 and 40),
  add column if not exists needs text check (length(needs) between 1 and 300),
  add column if not exists needs_met_at timestamptz;
alter table public.task_asks
  add column if not exists thread text check (length(thread) between 1 and 40),
  -- the name is only his first words, so the agent may give it a better one
  add column if not exists thread_auto boolean not null default false;

create or replace function public.ask_agent(p_channel text) returns text
language sql immutable set search_path = ''
as $$ select case when coalesce(p_channel, 'pa') = 'pa' then 'PA' else '#' || p_channel end $$;

create or replace function public.agent_pick_thread() returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  if new.task_id is null or new.thread is not null then return new; end if;
  select x.thread into new.thread from (
    select a.thread, a.created_at, a.agent from public.agent_actions a where a.task_id = new.task_id
    union all
    select k.thread, k.created_at, public.ask_agent(k.channel) from public.task_asks k where k.task_id = new.task_id
  ) x
  where x.thread is not null
  order by (x.agent = new.agent) desc, x.created_at desc limit 1;
  new.thread := coalesce(new.thread, 'Updates');
  return new;
end;
$$;
drop trigger if exists agent_pick_thread on public.agent_actions;
create trigger agent_pick_thread before insert on public.agent_actions
  for each row execute function public.agent_pick_thread();

-- The agent says which strand, right after its row was made.
create or replace function public.agent_thread(
  p_id uuid, p_thread text default null, p_from text default null, p_needs text default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  a public.agent_actions;
  v_name text := nullif(trim(p_thread), '');
  v_from text := nullif(trim(p_from), '');
begin
  if public.board_access() not in ('owner', 'agent') then
    raise exception 'no access' using errcode = 'insufficient_privilege';
  end if;
  select * into a from public.agent_actions where id = p_id for update;
  if not found then raise exception 'action % not found', p_id; end if;
  if a.task_id is null and (v_name is not null or v_from is not null) then raise exception 'a thread needs a card'; end if;

  if v_name is not null then
    -- The same topic in other capitals is the same strand.
    select x.thread into v_name from (
      select thread, 1 as o from public.agent_actions where task_id = a.task_id and id <> a.id
      union all select thread, 2 from public.task_asks where task_id = a.task_id
      union all select v_name, 3) x
    where lower(x.thread) = lower(v_name) order by x.o limit 1;
    -- His question had only its first words for a name, and this is the first answer: name them both.
    if v_name is distinct from a.thread and not exists (
      select 1 from public.agent_actions where task_id = a.task_id and thread = a.thread and id <> a.id
    ) then
      update public.task_asks set thread = v_name, thread_auto = false
       where task_id = a.task_id and thread = a.thread and thread_auto;
    end if;
  end if;
  if v_from is not null then
    select thread into v_from from public.agent_actions
     where task_id = a.task_id and lower(thread) = lower(v_from) and lower(thread) <> lower(coalesce(v_name, a.thread)) limit 1;
    if v_from is null then raise exception 'no other thread called "%" on this card', p_from; end if;
  end if;

  update public.agent_actions set
    thread = coalesce(v_name, thread), thread_from = coalesce(v_from, thread_from),
    needs = coalesce(nullif(trim(p_needs), ''), needs)
  where id = p_id returning * into a;
  return to_jsonb(a);
end;
$$;
revoke all on function public.agent_thread(uuid, text, text, text) from public;
grant execute on function public.agent_thread(uuid, text, text, text) to anon, authenticated;

-- His answer in a strand stays in it. "Do it now" starts a new one.
drop function if exists public.ask_pa(uuid, uuid, text, text);
create or replace function public.ask_pa(
  p_id uuid, p_task_id uuid, p_words text, p_channel text default null, p_thread text default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_words text := trim(coalesce(p_words, ''));
  v_channel text := nullif(lower(trim(both '# ' from coalesce(p_channel, ''))), '');
  v_thread text := nullif(left(trim(coalesce(p_thread, '')), 40), '');
  v_auto boolean := false;
  v_title text;
  v_ask public.task_asks;
begin
  if public.board_access() is distinct from 'owner' then
    raise exception 'only Michael can send this' using errcode = 'insufficient_privilege';
  end if;
  if v_words = '' then raise exception 'write what should be done'; end if;
  if length(v_words) > 1500 then raise exception 'that is too long, 1500 characters is the most'; end if;
  if v_channel is not null and v_channel !~ '^[a-z0-9-]{1,40}$' then raise exception 'that is not a channel name'; end if;
  select left(regexp_replace(title, '\s+', ' ', 'g'), 160) into v_title from public.tasks where id = p_task_id;
  if not found then raise exception 'that card is gone'; end if;
  if v_thread is null then
    v_auto := true;
    -- whole words, as many as fit
    v_thread := coalesce(substring(regexp_replace(v_words, '\s+', ' ', 'g') || ' ' from '^(.{1,36}) '), left(v_words, 36));
  end if;

  -- His words first. The agents' instructions look for the last line.
  insert into public.task_asks (id, task_id, words, message, channel, thread, thread_auto)
  values (p_id, p_task_id, v_words,
          v_words || E'\n\n' || case when v_auto then '' else 'Thread on the card: ' || v_thread || E'\n' end
          || '(Do it now, from the to-do board. Card ' || p_task_id || ': ' || v_title || ')',
          v_channel, v_thread, v_auto)
  on conflict (id) do nothing;
  select * into v_ask from public.task_asks where id = p_id;
  return to_jsonb(v_ask);
end;
$$;
revoke all on function public.ask_pa(uuid, uuid, text, text, text) from public, anon;
grant execute on function public.ask_pa(uuid, uuid, text, text, text) to authenticated;

notify pgrst, 'reload schema';
