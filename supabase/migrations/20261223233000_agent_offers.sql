-- Good work may just happen next time, 2026-12-23 (hypothesis f82141de).
--
-- Asked in #todo whether an agent that did something good unasked should just do
-- it next time, Michael said "yes". The plan he was shown: a kind of job starts as
-- an offer and earns the right to just happen after five yeses. Three noes among
-- the last five, and it has to ask again.
--
--   * agent_offer()        an agent wants to do work he didn't ask for. It hears
--                          "go ahead", or the offer waits on the card.
--   * agent_answer_offer() his tap. A yes sends the job off like "Do it now".
--   * agent_jobs()         where each kind stands.
--
-- A yes is an accepted offer, or "Used it" on work an agent started itself. A no is
-- a rejected offer, or "Not quite" because it was the wrong idea or should have been
-- asked. "Too long" says how, not whether, so it counts for neither.
--
-- This is about preparing work on a card. New tasks still always ask, and sending,
-- booking, paying and deleting are not kinds of job.

alter table public.agent_actions
  -- only on work he didn't ask for
  add column if not exists job text check (job in ('research', 'comparison', 'draft', 'check', 'plan'));

create or replace function public.agent_jobs()
returns table (job text, yeses int, recent_noes int, may_start boolean)
language sql stable security invoker set search_path = ''
as $$
  with said as (
    select a.job, x.yes, row_number() over (partition by a.job order by greatest(a.decided_at, a.good_at, a.not_quite_at) desc) as n
    from public.agent_actions a
    cross join lateral (select case
      -- He said go ahead, and then the result was the wrong idea: that is a no.
      when a.action = 'offer' and a.status = 'accepted' then not exists (
        select 1 from public.agent_actions w where w.task_id = a.task_id and w.agent = a.agent and w.thread = a.thread
          and w.action = 'work' and w.job is null and w.created_at > a.decided_at and w.not_quite in ('wrong idea', 'should have asked me'))
      when a.action = 'offer' and a.status = 'rejected' then false
      when a.action = 'work' and a.good_at is not null then true
      when a.action = 'work' and a.not_quite in ('wrong idea', 'should have asked me') then false end as yes) x
    where a.job is not null and x.yes is not null)
  select k.job, count(*) filter (where s.yes)::int, count(*) filter (where not s.yes and s.n <= 5)::int,
         count(*) filter (where s.yes) >= 5 and count(*) filter (where not s.yes and s.n <= 5) < 3
  from unnest(array['research', 'comparison', 'draft', 'check', 'plan']) k(job)
  left join said s on s.job = k.job
  group by k.job order by k.job;
$$;

-- p_scheduled: a run he set up himself (18:30). It may start, unless he said no too often.
create or replace function public.agent_offer(
  p_agent text, p_title text, p_why text, p_task_id uuid, p_job text, p_scheduled boolean default false
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  v_job record;
  v_row public.agent_actions;
begin
  if coalesce(trim(p_why), '') = '' then raise exception 'say why in one line, it is what Michael reads'; end if;
  select * into v_job from public.agent_jobs() j where j.job = p_job;
  if not found then raise exception 'job must be research, comparison, draft, check or plan'; end if;
  perform 1 from public.tasks where id = p_task_id and status = 'open';
  if not found then raise exception 'that card is not open'; end if;
  if exists (select 1 from public.agent_actions where task_id = p_task_id and action = 'offer' and job = p_job
             and status = 'rejected' and decided_at > now() - interval '30 days') then
    raise exception 'he said no to this on this card. Leave it';
  end if;

  if exists (select 1 from public.agent_actions where task_id = p_task_id and action = 'offer' and status = 'pending') then
    raise exception 'an offer already waits on this card';
  end if;

  if v_job.may_start or (p_scheduled and v_job.recent_noes < 3) then
    -- What he asked for keeps its own row, so his answer to that never counts here.
    if exists (select 1 from public.agent_actions where task_id = p_task_id and agent = p_agent and status = 'working') then
      raise exception 'you are already working on this card. Finish that first';
    end if;
    insert into public.agent_actions (agent, kind, action, task_id, title, why, status, job)
    values (p_agent, 'work', 'work', p_task_id, p_title, p_why, 'working', p_job) returning * into v_row;
    return jsonb_build_object('outcome', 'go ahead', 'row', to_jsonb(v_row));
  end if;

  if (select count(*) from public.agent_actions a join public.tasks t on t.id = a.task_id
      where a.action = 'offer' and a.status = 'pending' and t.status = 'open') >= 2 then
    raise exception 'two offers wait for him already. That is enough';
  end if;
  insert into public.agent_actions (agent, kind, action, task_id, title, why, status, job)
  values (p_agent, 'suggest', 'offer', p_task_id, p_title, p_why, 'pending', p_job) returning * into v_row;
  return jsonb_build_object('outcome', 'waiting for Michael', 'row', to_jsonb(v_row));
end;
$$;

create or replace function public.agent_answer_offer(p_id uuid, p_yes boolean) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare a public.agent_actions;
begin
  if public.board_access() is distinct from 'owner' then
    raise exception 'only Michael answers offers' using errcode = 'insufficient_privilege';
  end if;
  update public.agent_actions set status = case when p_yes then 'accepted' else 'rejected' end,
    decided_at = clock_timestamp(), seen_at = coalesce(seen_at, now()), card_seen_at = coalesce(card_seen_at, now())
   where id = p_id and action = 'offer' and status = 'pending' returning * into a;
  if not found then raise exception 'this one changed in the meantime'; end if;
  if p_yes then
    -- To the channel that offered it. An agent without one goes through the router.
    perform public.ask_pa(gen_random_uuid(), a.task_id, 'Go ahead with what you offered: ' || a.title,
      case when a.agent = 'PA' then 'pa' when a.agent ~ '^#[a-z0-9-]{1,40}$' then substr(a.agent, 2) end, a.thread);
  end if;
  return jsonb_build_object('row', to_jsonb(a), 'kept_his_change', '[]'::jsonb);
end;
$$;

-- As in 20261214150000, plus the line about offers.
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
  -- A yes to an offer has to send the job, and what is sent can't be undone.
  if a.action = 'offer' and p_decision in ('accept', 'undo') then raise exception 'reload the board to answer this offer'; end if;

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

-- An offer is not the change that was coming, and work with a job on it ends with "ready", so his answer finds it.
create or replace function public.agent_work_ends() returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  delete from public.agent_actions
   where kind = 'work' and status = 'working' and job is null and agent = new.agent and task_id = new.task_id
     and new.action <> 'offer';
  return null;
end;
$$;

notify pgrst, 'reload schema';
