-- The top of the Agenda, 2026-12-23. Michael: "What is the most important thing today?", context about
-- the day, and "some rationale for why you didn't do the full to-do list if you didn't".
-- {goal, about, left_out}. Null: a plan from before this day.
alter table public.brew_days add column if not exists brief jsonb check (jsonb_typeof(brief) = 'object');
notify pgrst, 'reload schema';
