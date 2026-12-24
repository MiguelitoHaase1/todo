-- Where a to-do sits on the map, 2026-12-24 (hypothesis 65bd5937).
--
-- Michael picked "Branches": his to-dos by area and topic, beside the days. The
-- topic is one line, 'People / Meet'. bin/card-topics.mjs fills in the empty
-- ones; one he picked himself is never empty, so it stays where he put it.

alter table public.tasks add column if not exists topic text check (length(topic) between 1 and 80);

-- Sorting is not working on a card. Without this the planning run, which reads
-- "done and updated today", would take every old card we sort for today's work.
create or replace function public.tasks_touch_updated_at() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if to_jsonb(new) - 'topic' - 'updated_at' = to_jsonb(old) - 'topic' - 'updated_at' then
    new.updated_at = old.updated_at;
  else
    new.updated_at = now();
  end if;
  return new;
end;
$$;

create or replace trigger tasks_updated_at before update on public.tasks
  for each row execute function public.tasks_touch_updated_at();
