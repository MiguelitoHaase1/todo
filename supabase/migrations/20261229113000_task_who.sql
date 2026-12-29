-- Who does a to-do, 2026-12-29 (hypothesis fe10ca3e).
--
-- Michael: "tasks that have to be done by me, tasks that can be prepared by an
-- AI, and then tasks that the AI can do fully end-to-end". One word per card:
--   me    only he can do it
--   prep  an agent gets it ready, he finishes it
--   ai    an agent does all of it
-- bin/card-who.mjs fills in the empty ones. who_fixed says he picked it himself:
-- those are the examples the sorter learns from.

alter table public.tasks add column if not exists who text check (who in ('me', 'prep', 'ai'));
alter table public.tasks add column if not exists who_fixed boolean not null default false;

-- Sorting is not working on a card, as with the topic (20261224170000).
create or replace function public.tasks_touch_updated_at() returns trigger
language plpgsql set search_path = ''
as $$
declare
  v_sorting constant text[] := array['topic', 'who', 'who_fixed', 'updated_at'];
begin
  if to_jsonb(new) - v_sorting = to_jsonb(old) - v_sorting then
    new.updated_at = old.updated_at;
  else
    new.updated_at = now();
  end if;
  return new;
end;
$$;
