-- "Good": he saw what an agent did and it's fine, 2026-12-14.
--
-- Michael: "be able to not just click 'Undo' but also click 'Good' or
-- something. It just checks it off as fine and won't show there anymore".
--
-- The status stays what it was, so Undo still works from the card. Agents see
-- how often each kind of change got a "good", next to what he undid.

alter table public.agent_actions add column if not exists good_at timestamptz;

create or replace function public.agent_good(p_id uuid, p_good boolean default true) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare a public.agent_actions;
begin
  if public.board_access() = 'agent' then raise exception 'only Michael says what is good'; end if;
  update public.agent_actions
     set good_at = case when p_good then clock_timestamp() end,
         seen_at = coalesce(seen_at, now()), card_seen_at = coalesce(card_seen_at, now())
   where id = p_id and status in ('applied', 'accepted', 'ready')
  returning * into a;
  if not found then raise exception 'this one changed in the meantime'; end if;
  return to_jsonb(a);
end;
$$;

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
          'good', count(*) filter (where good_at is not null and status in ('applied', 'accepted')),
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

notify pgrst, 'reload schema';
