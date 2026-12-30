-- The Ideas app, 2026-12-30. Michael: an idea is a string of text, "call that description". A daily job gives new
-- ones a title, a theme, tags and a maturity, and recommends what to enrich, drop or turn into a to-do. He decides
-- in the app (Products/ideas).
--
-- Who may do what is enforced here, not in the job's prompt. His agents come in as `anon` with the board key, he as
-- `authenticated` with his Google login. So the column grants differ: the job can sort and recommend, and it can't
-- change his words, delete, or make a to-do out of an idea.

alter table public.ideas rename column text to description;

alter table public.ideas
  add column title        text,
  add column theme        text,
  add column tags         text[] not null default '{}',
  add column maturity     text check (maturity in ('raw', 'shaping', 'ready')),
  add column maturity_why text,
  add column fixed        text[] not null default '{}', -- fields he set himself: the job leaves them alone
  add column status       text not null default 'active' check (status in ('active', 'deleted', 'graduated')),
  add column task_id      uuid references public.tasks(id) on delete set null,
  add column updated_at   timestamptz not null default now(),
  add column sorted_at    timestamptz,                  -- null: waits for the job
  add column enriched_at  timestamptz,
  add column seen_at      timestamptz;                  -- he saw how it was sorted

-- Deleted words may come back as a new idea. With the old index the phone would say "Saved" and nothing would show.
drop index if exists public.ideas_text_once;
create unique index ideas_text_once on public.ideas (md5(description)) where status = 'active';

create table public.idea_suggestions (
  id         uuid primary key default gen_random_uuid(),
  idea_id    uuid not null references public.ideas(id) on delete cascade,
  kind       text not null check (kind in ('drop', 'enrich', 'graduate')),
  reason     text not null check (btrim(reason) <> ''),
  payload    jsonb not null default '{}',
  status     text not null default 'open' check (status in ('open', 'accepted', 'dismissed', 'expired')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create unique index idea_suggestions_one_open on public.idea_suggestions (idea_id, kind) where status = 'open';
create index idea_suggestions_newest on public.idea_suggestions (created_at desc);

-- One row per run, so the app can say when it last ran and that it failed.
create table public.idea_runs (
  id       bigint generated always as identity primary key,
  ran_at   timestamptz not null default now(),
  ok       boolean not null,
  sorted   integer not null default 0,
  suggested integer not null default 0,
  note     text
);

-- His edit of the words sends the idea back to the job, and what was recommended about the old words goes.
create or replace function public.ideas_touch() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.updated_at := now();
  if new.description is distinct from old.description then
    new.sorted_at := null;
    new.enriched_at := null;
  end if;
  if new.description is distinct from old.description or (new.status <> 'active' and old.status = 'active') then
    update public.idea_suggestions set status = 'expired', decided_at = now() where idea_id = new.id and status = 'open';
  end if;
  return new;
end $$;
revoke all on function public.ideas_touch() from public, anon, authenticated;
create trigger ideas_touch before update on public.ideas for each row execute function public.ideas_touch();

alter table public.idea_suggestions enable row level security;
alter table public.idea_runs enable row level security;
revoke all on public.idea_suggestions, public.idea_runs from anon, authenticated;

create policy "He changes ideas" on public.ideas for all to authenticated
  using ((select public.board_access()) = 'owner') with check ((select public.board_access()) = 'owner');
create policy "The job sorts ideas" on public.ideas for update to anon
  using ((select public.board_access()) = 'agent' and status = 'active') with check ((select public.board_access()) = 'agent');
grant insert (description, title, theme, tags, maturity, fixed, source) on public.ideas to authenticated;
grant update (description, title, theme, tags, maturity, fixed, status, seen_at) on public.ideas to authenticated;
grant update (title, theme, tags, maturity, maturity_why, sorted_at, enriched_at) on public.ideas to anon;

create policy "He and his agents read suggestions" on public.idea_suggestions
  for select using ((select public.board_access()) in ('agent', 'owner'));
create policy "The job suggests" on public.idea_suggestions for insert to anon
  with check ((select public.board_access()) = 'agent' and status = 'open');
create policy "The job takes back its own open ones" on public.idea_suggestions for update to anon
  using ((select public.board_access()) = 'agent' and status = 'open')
  with check ((select public.board_access()) = 'agent' and status = 'expired');
create policy "He decides" on public.idea_suggestions for update to authenticated
  using ((select public.board_access()) = 'owner') with check ((select public.board_access()) = 'owner');
grant select on public.idea_suggestions to anon, authenticated;
grant insert (idea_id, kind, reason, payload) on public.idea_suggestions to anon;
grant update (status, decided_at) on public.idea_suggestions to anon, authenticated;

create policy "He and his agents read runs" on public.idea_runs
  for select using ((select public.board_access()) in ('agent', 'owner'));
create policy "The job logs runs" on public.idea_runs for insert to anon with check ((select public.board_access()) = 'agent');
grant select on public.idea_runs to anon, authenticated;
grant insert (ok, sorted, suggested, note) on public.idea_runs to anon;

-- Idea to to-do in one go: the task, its event, the idea's new state and the recommendation, or none of them.
create or replace function public.graduate_idea(p_idea uuid, p_title text, p_description text default null, p_priority int default 3, p_due date default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_task uuid;
begin
  if public.board_access() is distinct from 'owner' then raise exception 'only Michael turns an idea into a to-do' using errcode = 'insufficient_privilege'; end if;
  if btrim(coalesce(p_title, '')) = '' then raise exception 'a to-do needs a title'; end if;
  if p_priority is null or p_priority not between 0 and 4 then raise exception 'priority must be 0 to 4'; end if;
  perform 1 from public.ideas where id = p_idea and status = 'active' for update;
  if not found then raise exception 'that idea is not on the list any more'; end if;

  insert into public.tasks (title, description, priority, due_date, status, created_by)
  values (btrim(p_title), nullif(btrim(coalesce(p_description, '')), ''), p_priority, p_due, 'open', 'michael') returning id into v_task;
  insert into public.task_events (task_id, event_type, new_value, source) values (v_task, 'created', 'P' || p_priority, 'pwa');
  update public.idea_suggestions set status = 'accepted', decided_at = now() where idea_id = p_idea and kind = 'graduate' and status = 'open';
  update public.ideas set status = 'graduated', task_id = v_task where id = p_idea;
  return v_task;
end $$;
revoke all on function public.graduate_idea(uuid, text, text, int, date) from public, anon;
grant execute on function public.graduate_idea(uuid, text, text, int, date) to authenticated;

-- Taking an enrichment in: the new words, and no second round of the job on them the same day.
create or replace function public.enrich_idea(p_suggestion uuid, p_description text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_idea uuid;
begin
  if public.board_access() is distinct from 'owner' then raise exception 'only Michael changes an idea' using errcode = 'insufficient_privilege'; end if;
  if btrim(coalesce(p_description, '')) = '' then raise exception 'an idea needs words'; end if;
  update public.idea_suggestions set status = 'accepted', decided_at = now()
   where id = p_suggestion and kind = 'enrich' and status = 'open' returning idea_id into v_idea;
  if not found then raise exception 'that suggestion is not open any more'; end if;
  update public.ideas set description = p_description where id = v_idea and status = 'active';
  if not found then raise exception 'that idea is not on the list any more'; end if;
  update public.ideas set enriched_at = now() where id = v_idea;
end $$;
revoke all on function public.enrich_idea(uuid, text) from public, anon;
grant execute on function public.enrich_idea(uuid, text) to authenticated;

notify pgrst, 'reload schema';
