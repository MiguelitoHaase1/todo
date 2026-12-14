-- Which cards has an agent touched that he hasn't opened? 2026-12-14 (e1df4fa4).
--
-- Michael: "can I add a little marker that marks out that that card has had an
-- agent on it that I haven't seen yet? If I click it it should be obvious what
-- the agent did". Two things were missing:
--
--   * A card has its own "seen". Looking in the inbox clears the bell, not the
--     mark on the card.
--   * Agents also edit a description with plain `td edit` or td_update, and the
--     inbox never heard of it. Both tools write a description_changed event, so
--     that event now makes the inbox row, and gets Undo with it.

alter table public.agent_actions add column if not exists card_seen_at timestamptz;

create or replace function public.agent_note_edit() returns trigger
language plpgsql security invoker set search_path = ''
as $$
declare
  v_agent text := case new.source when 'cli' then 'Claude' else 'An agent' end;
  v_before text;
  v_title text;
  v_open uuid;
begin
  if not exists (select 1 from public.tasks where id = new.task_id and status = 'open') then return new; end if;

  -- Several edits before he looks are one piece of news, from the first text to the last.
  select id, previous ->> 'description' into v_open, v_before from public.agent_actions
   where task_id = new.task_id and agent = v_agent and action = 'edit' and status = 'applied'
     and card_seen_at is null and seen_at is null and why is null
     and changes ->> 'description' is not distinct from new.previous_value
     and (select count(*) from jsonb_object_keys(changes)) = 1
   order by created_at desc limit 1;
  if v_open is null then v_before := new.previous_value; end if;

  v_title := case
    when coalesce(new.new_value, '') = '' then 'Cleared the description'
    when coalesce(v_before, '') = '' then 'Wrote a description'
    when starts_with(new.new_value, v_before) then 'Added to the description'
    else 'Changed the description' end;

  if v_open is not null then
    update public.agent_actions set title = v_title, created_at = clock_timestamp(),
      changes = jsonb_build_object('description', new.new_value)
    where id = v_open;
  else
    insert into public.agent_actions (agent, kind, action, task_id, title, changes, previous, status)
    values (v_agent, 'did', 'edit', new.task_id, v_title, jsonb_build_object('description', new.new_value),
            jsonb_build_object('description', new.previous_value), 'applied');
  end if;
  return new;
end;
$$;

drop trigger if exists agent_note_edit on public.task_events;
create trigger agent_note_edit after insert on public.task_events
  for each row when (new.event_type = 'description_changed' and new.source in ('cli', 'mcp'))
  execute function public.agent_note_edit();

notify pgrst, 'reload schema';
