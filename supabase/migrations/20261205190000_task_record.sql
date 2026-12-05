-- The todo list as a record of everything Michael does, 2026-12-05.
--
-- Michael (#pa, 2026-12-05): "Ideally I'd save all history with descriptions and
-- context so this becomes sort of my repo of everything I do." Three parts:
--
-- 1. When he finishes a task he can dictate what happened into a free-text box,
--    or skip it. That text lands in tasks.notes, which existed but had never
--    been written once (0 of 1,893 rows on 12-05). A 'note_added' event logs it.
-- 2. Every night Claude looks for the evidence behind each task finished that
--    day (mail, calendar, meetings, commits, files) and links it in
--    task_evidence. enriched_at marks a task as looked at, so the run knows what
--    is left. The UI never waits on this.
-- 3. The same nightly run writes one page per day into the vault.
--
-- completed_at is set by trigger, so every path (td, the MCP server, the board,
-- a raw REST PATCH) stamps it without code changes.

alter table tasks add column if not exists completed_at timestamptz;
alter table tasks add column if not exists enriched_at timestamptz;

create or replace function tasks_stamp_completed_at() returns trigger
language plpgsql as $$
begin
  if new.status = 'done' and (tg_op = 'INSERT' or old.status is distinct from 'done') then
    new.completed_at := now();
    new.enriched_at := null;          -- a reopened-then-redone task gets looked at again
  elsif new.status <> 'done' then
    new.completed_at := null;
  end if;
  return new;
end $$;

drop trigger if exists tasks_stamp_completed_at on tasks;
create trigger tasks_stamp_completed_at
  before insert or update of status on tasks
  for each row execute function tasks_stamp_completed_at();

-- Backfill: the last time each done task was moved to done, else updated_at.
-- (The event log starts 2026-03-30; older tasks fall back to updated_at.)
-- The trigger only fires on status updates, so this does not reset anything.
update tasks t set completed_at = coalesce(
  (select max(e.created_at) from task_events e
    where e.task_id = t.id and e.event_type = 'status_changed' and e.new_value = 'done'),
  t.updated_at)
where t.status = 'done' and t.completed_at is null;

-- History before today counts as already looked at. The nightly run starts with
-- tasks finished from 2026-12-05 on; a historical backfill is a separate choice.
update tasks set enriched_at = now()
where status = 'done' and completed_at < '2026-12-05' and enriched_at is null;

create index if not exists tasks_unenriched_idx on tasks (completed_at)
  where status = 'done' and enriched_at is null;

create table if not exists task_evidence (
  id          uuid primary key default gen_random_uuid(),
  task_id     uuid not null references tasks(id) on delete cascade,
  kind        text not null check (kind in ('note','mail','calendar','meeting','commit','file','url','vault','message')),
  title       text not null,
  ref         text,                    -- URL, file path, commit sha, mail/meeting id
  snippet     text,                    -- the line that ties it to the task
  occurred_at timestamptz,             -- when the evidence happened, not when it was found
  found_by    text not null default 'claude-nightly',
  created_at  timestamptz not null default now()
);
create unique index if not exists task_evidence_dedupe on task_evidence (task_id, kind, coalesce(ref, title));
create index if not exists task_evidence_task_idx on task_evidence (task_id);

-- Same access model as tasks / task_events / task_links in this project.
alter table task_evidence enable row level security;
drop policy if exists "Allow all access to task_evidence" on task_evidence;
create policy "Allow all access to task_evidence" on task_evidence for all using (true) with check (true);

alter table task_events drop constraint if exists task_events_event_type_check;
alter table task_events add constraint task_events_event_type_check check (event_type = any (array[
  'created','status_changed','priority_changed','deferred','due_date_set',
  'title_changed','description_changed','note_added']));
