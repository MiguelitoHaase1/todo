-- The recap that grows through the day, 2026-12-30.
--
-- Michael: "after 2 pm, every hour, you should do a little recap: just append a little bit more to that recap".
--
-- recap_log: [{from, at, headline, points: [..], meetings: [id], missing: [..]}], oldest first, only ever added to
-- by src/day-recap.ts. recap_at: when it last looked, also when nothing was new.
alter table public.brew_days add column if not exists recap_log jsonb not null default '[]' check (jsonb_typeof(recap_log) = 'array');
alter table public.brew_days add column if not exists recap_at timestamptz;
notify pgrst, 'reload schema';
