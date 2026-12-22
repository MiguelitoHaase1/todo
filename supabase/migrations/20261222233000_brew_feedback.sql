-- "Change this plan" on the Day page, 2026-12-22.
--
-- Michael: "I speak freely in the text box … then you adapt the plan by calling
-- Claude Code to make a better plan within the day interface."
--
-- One row per thing he said. bin/replan.sh on the Mac mini claims it, has Claude
-- make a new plan, and answers here. `before` is the plan it replaced.
create table if not exists public.brew_feedback (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  date        date not null,
  words       text not null check (length(trim(words)) between 1 and 4000),
  claimed_at  timestamptz,
  finished_at timestamptz,
  reply       text check (length(reply) <= 600),
  error       text check (length(error) <= 300),
  before      jsonb,
  undone_at   timestamptz
);
create index if not exists brew_feedback_waiting on public.brew_feedback (created_at) where claimed_at is null;
alter table public.brew_feedback enable row level security;
create policy "Allow all access to brew_feedback" on public.brew_feedback for all
  using ((select public.board_access()) <> 'none') with check ((select public.board_access()) <> 'none');
notify pgrst, 'reload schema';
