-- Undo puts everything back, 2026-12-14 (hypothesis 84430bc4, from its review).
--
--   * Undo in the wrong order: an agent moves a card Mon > Wed > Fri, and he
--     undoes the first move first. It said "undone" and Monday was lost. Now it
--     asks him to undo the newer one first.
--   * What a change does on the side: closing a card takes its "next" mark,
--     reopening clears when it was done, a move clears the order he gave it by
--     hand. Those come back too.
--   * Undoing a new task he accepted drops it only while it is still open.
--
-- And set_next_task says so when it changed nothing, as the lock makes possible.

-- {sort_order, is_next, completed_at} right before and right after the change.
alter table public.agent_actions add column if not exists side_before jsonb not null default '{}';
alter table public.agent_actions add column if not exists side_after jsonb not null default '{}';

create or replace function public.agent_side(p_task_id uuid) returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object('sort_order', sort_order, 'is_next', is_next, 'completed_at', completed_at)
  from public.tasks where id = p_task_id;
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
  v_before jsonb := '{}';
  v_after jsonb := '{}';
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
    v_before := coalesce(public.agent_side(p_task_id), '{}');
    v_prev := public.agent_apply_patch(p_task_id, p_changes);
    if v_prev = '{}' then raise exception 'nothing to change, the task already looks like that'; end if;
    v_after := public.agent_side(p_task_id);
  end if;

  insert into public.agent_actions
    (agent, kind, action, task_id, title, why, changes, previous, links, status, side_before, side_after)
  values (p_agent, case when v_asks then 'suggest' else 'did' end, v_action, p_task_id, p_title, p_why,
          p_changes, v_prev, coalesce(p_links, '[]'), case when v_asks then 'pending' else 'applied' end, v_before, v_after)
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

create or replace function public.agent_decide(p_id uuid, p_decision text, p_feedback text default null) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  a public.agent_actions;
  v_now jsonb;
  v_side jsonb;
  v_back jsonb := '{}';
  v_kept text[] := '{}';
  v_prev jsonb := '{}';
  v_before jsonb := '{}';
  v_after jsonb := '{}';
  v_task uuid;
  v_newer text;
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
    else
      v_task := a.task_id;
      v_before := coalesce(public.agent_side(v_task), '{}');
      v_prev := public.agent_apply_patch(v_task, a.changes);
      v_after := public.agent_side(v_task);
    end if;
    update public.agent_actions set status = 'accepted', task_id = v_task, previous = v_prev,
      side_before = v_before, side_after = v_after,
      feedback = coalesce(p_feedback, feedback), decided_at = clock_timestamp(), seen_at = coalesce(seen_at, now())
    where id = p_id returning * into a;

  elsif p_decision = 'reject' then
    if a.status <> 'pending' then raise exception 'already %', a.status; end if;
    update public.agent_actions set status = 'rejected', feedback = coalesce(p_feedback, feedback),
      decided_at = clock_timestamp(), seen_at = coalesce(seen_at, now())
    where id = p_id returning * into a;

  elsif p_decision = 'undo' then
    if a.status not in ('applied', 'accepted') then raise exception 'already %', a.status; end if;
    select title into v_newer from public.agent_actions b
     where b.task_id = a.task_id and b.id <> a.id and b.status in ('applied', 'accepted')
       and coalesce(b.decided_at, b.created_at) > coalesce(a.decided_at, a.created_at)
       and exists (select 1 from jsonb_object_keys(b.previous) f where a.previous ? f)
     order by coalesce(b.decided_at, b.created_at) desc limit 1;
    if found then raise exception 'a newer change sits on top of this one. Undo "%" first', v_newer; end if;

    select to_jsonb(t) into v_now from public.tasks t where id = a.task_id for update;
    if a.action = 'add' then
      if v_now ->> 'status' = 'open' then perform public.agent_apply_patch(a.task_id, '{"status": "dropped"}');
      else v_kept := array['status']; end if;
    else
      for k in select jsonb_object_keys(a.previous) loop
        if v_now -> k is not distinct from a.changes -> k then
          v_back := v_back || jsonb_build_object(k, a.previous -> k);
        else
          v_kept := v_kept || k;
        end if;
      end loop;
      if v_back <> '{}' then
        perform public.agent_apply_patch(a.task_id, v_back);
        -- What the change did on the side, unless it has moved on since.
        v_side := '{}';
        for k in select jsonb_object_keys(a.side_before) loop
          if a.side_before -> k is distinct from a.side_after -> k and v_now -> k is not distinct from a.side_after -> k then
            v_side := v_side || jsonb_build_object(k, a.side_before -> k);
          end if;
        end loop;
        -- completed_at belongs to a done task, "next" to an open one, and only one card is next.
        update public.tasks t set
          sort_order = case when v_side ? 'sort_order' then (v_side ->> 'sort_order')::double precision else t.sort_order end,
          completed_at = case when v_side ? 'completed_at' and t.status = 'done' then (v_side ->> 'completed_at')::timestamptz else t.completed_at end,
          is_next = t.is_next or (coalesce((v_side ->> 'is_next')::boolean, false) and t.status = 'open'
                                  and not exists (select 1 from public.tasks o where o.is_next))
        where t.id = a.task_id and v_side <> '{}';
      end if;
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

create or replace function public.set_next_task(p_id uuid) returns void
language plpgsql set search_path to 'public'
as $$
begin
  if public.board_access() = 'none' then raise exception 'the board is locked'; end if;
  update tasks set is_next = false where is_next and (p_id is null or id <> p_id);
  if p_id is not null then
    update tasks set is_next = true, snoozed_until = null where id = p_id;
    if not found then raise exception 'task % not found', p_id; end if;
  end if;
end;
$$;

-- Task titles too, and only the weekly script uses them (it carries the key).
drop policy if exists "Public read" on public.recurring_tasks;
drop policy if exists "Public insert" on public.recurring_tasks;
drop policy if exists "Public update" on public.recurring_tasks;
create policy "Board access" on public.recurring_tasks for all
  using ((select public.board_access()) <> 'none')
  with check ((select public.board_access()) <> 'none');

notify pgrst, 'reload schema';
