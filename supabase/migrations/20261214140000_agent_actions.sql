-- Agents act, Michael undoes, 2026-12-14 (hypothesis 84430bc4).
--
-- Michael (#improve-kanbanplanning): "have it do things but then I go up there
-- and undo if I don't feel like it's right. That comes back into the learnings
-- of the agent so it gets better at acting on my behalf". And, two minutes
-- before: suggestions he can accept or reject, and links to the work agents do.
--
-- One row per thing an agent did, suggests, or is working on. The change itself
-- runs here, in one transaction with the row, so the inbox can't claim a change
-- that didn't happen, or miss one that did.
--
-- Two rules live in agent_act() so no agent has to remember them:
--   * A new task is always a suggestion. (2026-08-10: "stop proposing todos in
--     my todo, it's too aggressive".) What he dictates goes through td_add.
--   * A kind of action he keeps undoing turns into a suggestion: three noes
--     among the last five of that kind. Accepted suggestions push the noes out
--     of the five, and then agents may act on that kind again.

create table if not exists public.agent_actions (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default clock_timestamp(),
  agent      text not null check (length(agent) between 1 and 60),
  kind       text not null check (kind in ('did', 'suggest', 'work')),
  -- what sort of change: move, priority, edit, done, drop, reopen, add, mixed, work
  action     text not null,
  task_id    uuid references public.tasks(id) on delete cascade,
  title      text not null check (length(title) between 1 and 200),
  why        text check (length(why) <= 600),
  changes    jsonb not null default '{}',
  previous   jsonb not null default '{}',
  links      jsonb not null default '[]' check (jsonb_typeof(links) = 'array'),
  status     text not null check (status in ('applied', 'pending', 'accepted', 'rejected', 'undone', 'working', 'ready')),
  feedback   text check (length(feedback) <= 1000),
  decided_at timestamptz,
  seen_at    timestamptz
);

create index if not exists agent_actions_created_idx on public.agent_actions (created_at desc);
create index if not exists agent_actions_task_idx on public.agent_actions (task_id);

alter table public.agent_actions enable row level security;
create policy "Allow all access to agent_actions" on public.agent_actions
  for all using ((select public.board_access()) <> 'none')
  with check ((select public.board_access()) <> 'none');

-- 'agent' joins the sources, so the event log tells an agent's change from his.
alter table public.task_events drop constraint if exists task_events_source_check;
alter table public.task_events add constraint task_events_source_check check (source = any (array[
  'cli', 'imessage', 'discord', 'pwa', 'morning', 'triage', 'plan_tomorrow', 'mcp', 'agent']));

-- Write a patch to one task and log each field. Returns the fields that really
-- changed, with their old values. Internal to the functions below.
create or replace function public.agent_apply_patch(p_task_id uuid, p_changes jsonb) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  t public.tasks;
  n public.tasks;
  v_before jsonb;
  v_after jsonb;
  v_prev jsonb := '{}';
  k text;
begin
  select * into t from public.tasks where id = p_task_id for update;
  if not found then raise exception 'task % not found', p_task_id; end if;
  for k in select jsonb_object_keys(p_changes) loop
    if k not in ('title', 'description', 'notes', 'priority', 'due_date', 'status', 'task_type') then
      raise exception 'agents can''t change "%"', k;
    end if;
  end loop;

  n := jsonb_populate_record(t, p_changes);
  v_before := to_jsonb(t);
  v_after := to_jsonb(n);
  for k in select jsonb_object_keys(p_changes) loop
    if v_before -> k is distinct from v_after -> k then
      v_prev := v_prev || jsonb_build_object(k, v_before -> k);
    end if;
  end loop;
  if v_prev = '{}' then return v_prev; end if;

  update public.tasks set
    title = n.title, description = n.description, notes = n.notes, priority = n.priority,
    due_date = n.due_date, status = n.status, task_type = n.task_type,
    -- A new day or a new P starts the card at its P level, as on the board.
    sort_order = case when v_prev ?| array['due_date', 'priority'] then null else sort_order end,
    updated_at = now()
  where id = p_task_id;

  insert into public.task_events (task_id, event_type, previous_value, new_value, source)
  select p_task_id,
         case e.key when 'title' then 'title_changed' when 'description' then 'description_changed'
                    when 'notes' then 'note_added' when 'priority' then 'priority_changed'
                    when 'due_date' then case when e.value = 'null' then 'due_date_set' else 'deferred' end
                    when 'status' then 'status_changed' end,
         e.value #>> '{}', v_after ->> e.key, 'agent'
  from jsonb_each(v_prev) e
  where e.key <> 'task_type';

  return v_prev;
end;
$$;

-- Does he want to be asked first about this kind of action?
create or replace function public.agent_asks_first(p_action text) returns boolean
language sql stable security invoker set search_path = ''
as $$
  select p_action = 'add' or (
    select count(*) filter (where status in ('undone', 'rejected')) >= 3
    from (
      select status from public.agent_actions
      where action = p_action and status in ('applied', 'accepted', 'undone', 'rejected')
      order by coalesce(decided_at, created_at) desc limit 5
    ) recent
  );
$$;

-- What agents should know before they act: his latest noes, in his words.
create or replace function public.agent_feedback(p_action text default null, p_limit int default 15) returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object(
    'ask_first', (
      select coalesce(jsonb_agg(a order by a), '[]') from (
        select distinct action a from public.agent_actions where action <> 'work' union select 'add'
      ) x where public.agent_asks_first(a)),
    'record', (
      select coalesce(jsonb_object_agg(action, c), '{}') from (
        select action, jsonb_build_object(
          'kept', count(*) filter (where status in ('applied', 'accepted')),
          'undone', count(*) filter (where status = 'undone'),
          'rejected', count(*) filter (where status = 'rejected')) c
        from public.agent_actions where action <> 'work' group by action) y),
    'noes', (
      select coalesce(jsonb_agg(to_jsonb(z) order by z.decided_at desc), '[]') from (
        select action, title, why, status, feedback, changes, decided_at
        from public.agent_actions
        where status in ('undone', 'rejected') and (p_action is null or action = p_action)
        order by decided_at desc limit least(greatest(p_limit, 1), 50)) z));
$$;

create or replace function public.agent_act(
  p_agent text, p_title text, p_why text, p_changes jsonb,
  p_task_id uuid default null, p_links jsonb default '[]', p_suggest boolean default false
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  v_keys text[] := array(select jsonb_object_keys(p_changes));
  v_action text;
  v_asks boolean;
  v_prev jsonb := '{}';
  v_row public.agent_actions;
begin
  if cardinality(v_keys) = 0 then raise exception 'no changes given'; end if;
  if coalesce(trim(p_why), '') = '' then raise exception 'say why in one line, it is what Michael reads'; end if;

  v_action := case
    when p_task_id is null then 'add'
    when 'status' = any (v_keys) then
      case p_changes ->> 'status' when 'done' then 'done' when 'dropped' then 'drop' when 'open' then 'reopen' end
    when v_keys = array['due_date'] then 'move'
    when v_keys = array['priority'] then 'priority'
    when v_keys <@ array['title', 'description', 'notes', 'task_type'] then 'edit'
    else 'mixed' end;
  if v_action is null then raise exception 'status must be open, done or dropped'; end if;
  if v_action = 'add' and coalesce(trim(p_changes ->> 'title'), '') = '' then raise exception 'a new task needs a title'; end if;

  v_asks := p_suggest or public.agent_asks_first(v_action);
  if not v_asks then
    v_prev := public.agent_apply_patch(p_task_id, p_changes);
    if v_prev = '{}' then raise exception 'nothing to change, the task already looks like that'; end if;
  end if;

  insert into public.agent_actions (agent, kind, action, task_id, title, why, changes, previous, links, status)
  values (p_agent, case when v_asks then 'suggest' else 'did' end, v_action, p_task_id, p_title, p_why,
          p_changes, v_prev, coalesce(p_links, '[]'), case when v_asks then 'pending' else 'applied' end)
  returning * into v_row;

  return jsonb_build_object(
    'outcome', case when not v_asks then 'done' else 'waiting for Michael' end,
    'asked_because', case when not v_asks or p_suggest then null
                          when v_action = 'add' then 'new tasks are always suggestions'
                          else 'he undid this kind of change too often lately' end,
    'row', to_jsonb(v_row),
    'noes', public.agent_feedback(v_action, 5) -> 'noes');
end;
$$;

-- Work in progress on a card, or work that is ready, with links to it. One row
-- per agent and task while it is being worked on, so a card shows one status.
create or replace function public.agent_log_work(
  p_agent text, p_title text, p_task_id uuid default null, p_links jsonb default '[]', p_ready boolean default false
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  v_row public.agent_actions;
  v_status text := case when p_ready then 'ready' else 'working' end;
begin
  update public.agent_actions
     set title = p_title, status = v_status, created_at = clock_timestamp(), seen_at = null,
         links = case when coalesce(p_links, '[]') = '[]' then links else p_links end
   where id = (
     select id from public.agent_actions
     where kind = 'work' and status = 'working' and agent = p_agent and task_id is not distinct from p_task_id
     order by created_at desc limit 1)
  returning * into v_row;
  if not found then
    insert into public.agent_actions (agent, kind, action, task_id, title, links, status)
    values (p_agent, 'work', 'work', p_task_id, p_title, coalesce(p_links, '[]'), v_status)
    returning * into v_row;
  end if;
  return to_jsonb(v_row);
end;
$$;

-- His answer. accept and reject are for suggestions, undo for what was done.
-- Undo only puts back fields that still hold the agent's value: if he has
-- changed one himself since, his change stands.
create or replace function public.agent_decide(p_id uuid, p_decision text, p_feedback text default null) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  a public.agent_actions;
  v_now jsonb;
  v_back jsonb := '{}';
  v_kept text[] := '{}';
  v_prev jsonb;
  v_task uuid;
  k text;
begin
  select * into a from public.agent_actions where id = p_id for update;
  if not found then raise exception 'action % not found', p_id; end if;

  if p_decision = 'accept' then
    if a.status <> 'pending' then raise exception 'already %', a.status; end if;
    if public.board_access() = 'agent' then raise exception 'only Michael accepts suggestions'; end if;
    if a.action = 'add' then
      insert into public.tasks (title, description, priority, due_date, task_type, status, created_by, review_state)
      values (a.changes ->> 'title', a.changes ->> 'description', coalesce((a.changes ->> 'priority')::int, 3),
              (a.changes ->> 'due_date')::date, a.changes ->> 'task_type', 'open', 'agent', 'accepted')
      returning id into v_task;
      insert into public.task_events (task_id, event_type, new_value, source)
      values (v_task, 'created', 'P' || coalesce(a.changes ->> 'priority', '3'), 'agent');
      v_prev := '{}';
    else
      v_task := a.task_id;
      v_prev := public.agent_apply_patch(a.task_id, a.changes);
    end if;
    update public.agent_actions set status = 'accepted', task_id = v_task, previous = v_prev,
      feedback = coalesce(p_feedback, feedback), decided_at = clock_timestamp(), seen_at = coalesce(seen_at, now())
    where id = p_id returning * into a;

  elsif p_decision = 'reject' then
    if a.status <> 'pending' then raise exception 'already %', a.status; end if;
    update public.agent_actions set status = 'rejected', feedback = coalesce(p_feedback, feedback),
      decided_at = clock_timestamp(), seen_at = coalesce(seen_at, now())
    where id = p_id returning * into a;

  elsif p_decision = 'undo' then
    if a.status not in ('applied', 'accepted') then raise exception 'already %', a.status; end if;
    if a.action = 'add' then
      perform public.agent_apply_patch(a.task_id, '{"status": "dropped"}');
    else
      select to_jsonb(t) into v_now from public.tasks t where id = a.task_id;
      for k in select jsonb_object_keys(a.previous) loop
        if v_now -> k is not distinct from a.changes -> k then
          v_back := v_back || jsonb_build_object(k, a.previous -> k);
        else
          v_kept := v_kept || k;
        end if;
      end loop;
      if v_back <> '{}' then perform public.agent_apply_patch(a.task_id, v_back); end if;
    end if;
    update public.agent_actions set status = 'undone', feedback = coalesce(p_feedback, feedback),
      decided_at = clock_timestamp(), seen_at = coalesce(seen_at, now())
    where id = p_id returning * into a;

  elsif p_decision = 'feedback' then
    update public.agent_actions set feedback = p_feedback where id = p_id returning * into a;
  else
    raise exception 'decision must be accept, reject, undo or feedback';
  end if;

  return jsonb_build_object('row', to_jsonb(a), 'kept_his_change', to_jsonb(v_kept));
end;
$$;

notify pgrst, 'reload schema';
