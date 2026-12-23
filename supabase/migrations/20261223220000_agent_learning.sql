-- Agents learn from his answers, 2026-12-23 (hypothesis c3e49aae).
--
-- Michael (on the card): "Create a flow whereby I give feedback on the agents as
-- they're doing my work in the to-do and they continuously improve how they act".
--
-- Finished work only had "Good", so an agent never heard that something was off.
--
--   * agent_not_quite()  his tap, with one of four reasons or his own words.
--   * agent_learned()    what an agent is handed together with a card: the lessons
--                        that stand, and his answers, this card's first. td and the
--                        connector call it, so no agent has to think of asking.
--
-- A tap is his answer to one result. It becomes a rule only as a row in
-- agent_lessons, which he can drop.

alter table public.agent_actions
  add column if not exists not_quite_at timestamptz,
  add column if not exists not_quite text check (not_quite in ('wrong idea', 'missed something', 'too long', 'should have asked me'));

create or replace function public.agent_not_quite(
  p_id uuid, p_reason text default null, p_words text default null, p_on boolean default true
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare a public.agent_actions;
begin
  if public.board_access() = 'agent' then raise exception 'only Michael says what is not quite right'; end if;
  update public.agent_actions set
    not_quite_at = case when p_on then coalesce(not_quite_at, clock_timestamp()) end,
    not_quite = case when p_on then coalesce(p_reason, not_quite) end,
    feedback = coalesce(nullif(trim(p_words), ''), feedback),
    good_at = case when p_on then null else good_at end,
    seen_at = coalesce(seen_at, now()), card_seen_at = coalesce(card_seen_at, now())
   where id = p_id and status in ('applied', 'accepted', 'ready')
  returning * into a;
  if not found then raise exception 'this one changed in the meantime'; end if;
  return to_jsonb(a);
end;
$$;

create or replace function public.agent_good(p_id uuid, p_good boolean default true) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare a public.agent_actions;
begin
  if public.board_access() = 'agent' then raise exception 'only Michael says what is good'; end if;
  update public.agent_actions
     set good_at = case when p_good then clock_timestamp() end,
         not_quite_at = case when p_good then null else not_quite_at end,
         not_quite = case when p_good then null else not_quite end,
         seen_at = coalesce(seen_at, now()), card_seen_at = coalesce(card_seen_at, now())
   where id = p_id and status in ('applied', 'accepted', 'ready')
  returning * into a;
  if not found then raise exception 'this one changed in the meantime'; end if;
  return to_jsonb(a);
end;
$$;

create or replace function public.agent_learned(p_task_id uuid default null, p_agent text default null) returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object(
    'lessons', (
      select coalesce(jsonb_agg(l.lesson order by l.created_at desc), '[]') from (
        select lesson, created_at from public.agent_lessons
        where scope = 'board' and status <> 'dropped'
        order by (status = 'kept') desc, created_at desc limit 20) l),
    'his_answers', (
      select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
          'he_said', x.he_said, 'his_words', left(x.feedback, 500), 'result', x.title, 'agent', x.agent,
          'on_this_card', x.here, 'when', x.said_at::date)) order by x.here desc, x.same desc, x.said_at desc), '[]')
      from (
        select a.title, a.agent, a.feedback,
               coalesce(a.task_id = p_task_id, false) as here,
               coalesce(a.agent = p_agent, false) as same,
               coalesce(greatest(a.not_quite_at, a.decided_at), a.good_at, a.created_at) as said_at,
               case when a.status = 'undone' then 'undid it'
                    when a.status = 'rejected' then 'no'
                    when a.not_quite_at is not null then 'not quite' || coalesce(': ' || a.not_quite, '')
                    when a.good_at is not null then 'used it'
                    when a.status = 'accepted' then 'yes' else 'a comment' end as he_said
        from public.agent_actions a
        where (a.not_quite_at is not null or a.status in ('undone', 'rejected') or a.feedback is not null)
          and coalesce(greatest(a.not_quite_at, a.decided_at), a.good_at, a.created_at) > now() - interval '90 days'
        order by here desc, same desc, said_at desc limit 8) x));
$$;

-- The same for an agent that reads the inbox: "not quite" is a no with a reason, and work counts too.
create or replace function public.agent_feedback(p_action text default null, p_limit int default 15) returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object(
    'ask_first', (
      select coalesce(jsonb_agg(a order by a), '[]') from (
        select distinct action a from public.agent_actions where action <> 'work' union select 'add'
      ) x where public.agent_asks_first(a)),
    'lessons', public.agent_learned() -> 'lessons',
    'record', (
      select coalesce(jsonb_object_agg(action, c), '{}') from (
        select action, jsonb_build_object(
          'kept', count(*) filter (where status in ('applied', 'accepted', 'ready')),
          'good', count(*) filter (where good_at is not null and status in ('applied', 'accepted', 'ready')),
          'not_quite', count(*) filter (where not_quite_at is not null and status in ('applied', 'accepted', 'ready')),
          'undone', count(*) filter (where status = 'undone'),
          'rejected', count(*) filter (where status = 'rejected')) c
        from public.agent_actions group by action) y),
    'noes', (
      select coalesce(jsonb_agg(to_jsonb(z) order by z.decided_at desc), '[]') from (
        select action, title, why, case when status in ('undone', 'rejected') then status else 'not quite' end as status,
               not_quite as reason, feedback, changes, greatest(decided_at, not_quite_at) as decided_at
        from public.agent_actions
        where (status in ('undone', 'rejected') or not_quite_at is not null) and (p_action is null or action = p_action)
        order by greatest(decided_at, not_quite_at) desc limit least(greatest(p_limit, 1), 50)) z));
$$;

notify pgrst, 'reload schema';
