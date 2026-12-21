-- "Send to Discord" (87f97101): a card's job no longer always goes to #pa. The
-- poller on the Mac mini lets a router pick the channel and writes its name here,
-- so the card can say where the job went and link to it.

alter table public.task_asks
  add column if not exists channel text check (channel ~ '^[a-z0-9-]{1,40}$');
comment on column public.task_asks.channel is 'The Discord channel the job went to, without the #. Empty on rows from before 2026-12-21: those went to #pa.';

grant update (channel) on public.task_asks to anon;

notify pgrst, 'reload schema';
