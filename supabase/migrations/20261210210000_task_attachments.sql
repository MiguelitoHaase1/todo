-- Files on a board card, 2026-12-10 (hypothesis aecdc4d7).
--
-- Michael (#improve-kanbanplanning): "On each card also allow user to add files
-- (images, pdfs, markdowns, etc) for more context". The board uploads to a
-- private Storage bucket and records each file here. The board checks for this
-- table on load and hides the Attach field until it exists, so the code can
-- ship before this migration is applied.
--
-- Access matches every other table here: single-user system, open policy for
-- the board's publishable key. The bucket is private, so files are never on a
-- public URL; the board opens them through short-lived signed URLs. Anyone
-- holding the publishable key can still list and read them, exactly as they can
-- read tasks today.

create table if not exists task_attachments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  path text not null unique,            -- object path inside the task-files bucket
  filename text not null,
  mime text,
  size_bytes integer check (size_bytes >= 0),
  created_at timestamptz not null default now()
);

create index if not exists task_attachments_task_id_idx on task_attachments(task_id);

alter table task_attachments enable row level security;
drop policy if exists "Allow all access to task_attachments" on task_attachments;
create policy "Allow all access to task_attachments" on task_attachments
  for all using (true) with check (true);

-- 20 MB per file, enforced by Storage as well as by the board.
insert into storage.buckets (id, name, public, file_size_limit)
values ('task-files', 'task-files', false, 20971520)
on conflict (id) do update set public = false, file_size_limit = 20971520;

drop policy if exists "task-files read" on storage.objects;
drop policy if exists "task-files insert" on storage.objects;
drop policy if exists "task-files delete" on storage.objects;
create policy "task-files read" on storage.objects
  for select using (bucket_id = 'task-files');
create policy "task-files insert" on storage.objects
  for insert with check (bucket_id = 'task-files');
create policy "task-files delete" on storage.objects
  for delete using (bucket_id = 'task-files');

-- The board logs file_added and file_removed to task_events, so the record of
-- what Michael did shows the context he attached. Same list as
-- 20261205190000_task_record.sql, plus the two new types.
alter table task_events drop constraint if exists task_events_event_type_check;
alter table task_events add constraint task_events_event_type_check check (event_type = any (array[
  'created','status_changed','priority_changed','deferred','due_date_set',
  'title_changed','description_changed','note_added','file_added','file_removed']));
