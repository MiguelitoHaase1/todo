-- What an AI does first on a to-do, and what is left for him, 2026-12-29 (bf4bcf5d).
--
-- The colour (20261229113000) was a guess from the title. Now the sorter has to
-- name the first step, or the card is his. who_tried says an agent did the work
-- and learned who it takes: the sorter learns from those as from his own picks.

alter table public.tasks add column if not exists ai_step   text check (length(ai_step) <= 200);
alter table public.tasks add column if not exists your_step text check (length(your_step) <= 200);
alter table public.tasks add column if not exists who_tried boolean not null default false;

-- Another title or another colour: the old steps no longer fit, and the sorter writes new ones.
create or replace function public.tasks_clear_steps() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.ai_step is not distinct from old.ai_step
     and (new.who is distinct from old.who or new.title is distinct from old.title) then
    new.ai_step = null;
    new.your_step = null;
  end if;
  return new;
end;
$$;

-- By name this one runs before tasks_updated_at, which has to see the end result.
create or replace trigger tasks_clear_steps before update on public.tasks
  for each row execute function public.tasks_clear_steps();

create or replace function public.tasks_touch_updated_at() returns trigger
language plpgsql set search_path = ''
as $$
declare
  v_sorting constant text[] := array['topic', 'who', 'who_fixed', 'who_tried', 'ai_step', 'your_step', 'updated_at'];
begin
  if to_jsonb(new) - v_sorting = to_jsonb(old) - v_sorting then
    new.updated_at = old.updated_at;
  else
    new.updated_at = now();
  end if;
  return new;
end;
$$;
