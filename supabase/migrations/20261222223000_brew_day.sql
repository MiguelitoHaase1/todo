-- The morning brew moves behind the board's lock, 2026-12-22 (card 17d9b101).
--
-- Michael: "a simple overview: the planning first, recap second tab", "clear
-- which are actual hardcore meetings and which ones are proposed actions", and
-- "reinforcement loops where I … tap through suggestions so it improves".
--
-- The old page was public, so it had to call his meetings "Personal". Here the
-- real titles can show, because board_access() decides who reads them.

create table if not exists public.brew_days (
  date          date primary key,
  -- [{title, start, end, kind: fixed|routine, place, link}], times as HH:MM
  events        jsonb not null default '[]' check (jsonb_typeof(events) = 'array'),
  -- [{start, end, main, options: [{task_id, title, why, due}]}]
  slots         jsonb not null default '[]' check (jsonb_typeof(slots) = 'array'),
  planned_at    timestamptz, -- null: he wrote a recap on a day without a plan
  recap_note    text check (length(recap_note) <= 4000),
  tomorrow_note text check (length(tomorrow_note) <= 1000)
);

-- His answer to one suggested task on one day. A redone plan keeps them.
create table if not exists public.brew_answers (
  date        date not null,
  task_id     uuid not null references public.tasks(id) on delete cascade,
  title       text not null,
  start       text, -- the time it was suggested for, HH:MM
  answer      text not null check (answer in ('yes', 'no')),
  reason      text check (length(reason) <= 500),
  answered_at timestamptz not null default now(),
  primary key (date, task_id)
);

-- What an agent concluded from his answers, in one sentence he can keep or
-- drop. A lesson counts from the start; a dropped one is never used again.
create table if not exists public.agent_lessons (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  scope      text not null default 'brew',
  lesson     text not null check (length(lesson) between 1 and 200),
  evidence   text not null check (length(evidence) between 1 and 400),
  status     text not null default 'new' check (status in ('new', 'kept', 'dropped')),
  decided_at timestamptz
);

do $$
declare t text;
begin
  foreach t in array array['brew_days', 'brew_answers', 'agent_lessons'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all using ((select public.board_access()) <> ''none'') with check ((select public.board_access()) <> ''none'')',
      'Allow all access to ' || t, t);
  end loop;
end $$;

notify pgrst, 'reload schema';
