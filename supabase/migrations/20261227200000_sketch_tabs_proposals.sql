-- Tabs, proposals and earlier versions for the drawing on a card, 2026-12-27.
--
-- Michael (#pa): "the agent can go and actually propose things and I can accept
-- or reject them straight there in the drawing … there should be tabs … tell it
-- to adapt a few things and accept a few of these".
--
-- The first tab stays where it is, in task_sketches, and its id is the card's
-- id. So no drawing moves, and a page or a `td` from before today keeps
-- working. Extra tabs are rows in task_sketch_tabs. Everyone reads both through
-- the view sketch_tabs.
--
-- A proposal is never in the drawing itself: it is a row of its own until he
-- accepts parts of it. Only his sign-in can do that (sketch_decide), and each
-- time the drawing as it was is kept in task_sketch_versions. Nothing here
-- deletes: hidden tabs, rejected proposals and old versions all stay.

alter table public.task_sketches add column if not exists name text not null default 'Sketch' check (length(name) between 1 and 40);
alter table public.task_sketches add column if not exists hidden_at timestamptz;

create table if not exists public.task_sketch_tabs (
  id         uuid primary key default gen_random_uuid(),
  task_id    uuid not null references public.tasks(id) on delete cascade,
  name       text not null check (length(name) between 1 and 40),
  place      integer not null default 1,
  pending    boolean not null default false, -- an agent suggests this tab, he hasn't said yes
  hidden_at  timestamptz,
  elements   jsonb not null default '[]' check (jsonb_typeof(elements) = 'array'),
  items      integer not null default 0,
  rev        bigint not null default 0,
  png        text,
  png_rev    bigint not null default 0,
  png_box    jsonb,
  updated_by text not null default 'Michael',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists task_sketch_tabs_task_idx on public.task_sketch_tabs(task_id);

create table if not exists public.task_sketch_proposals (
  id         uuid primary key default gen_random_uuid(),
  task_id    uuid not null references public.tasks(id) on delete cascade,
  tab_id     uuid not null,               -- a tab's id, or the card's own for the first tab
  agent      text not null,
  say        text not null check (length(say) between 1 and 200),
  parts      jsonb not null check (jsonb_typeof(parts) = 'array'), -- each has key, op, state: open, accepted, rejected
  round      integer not null default 1,
  status     text not null default 'open' check (status in ('open', 'accepted', 'rejected', 'replaced')),
  feedback   text,                        -- what he wants different, in his words
  asked_at   timestamptz,
  replaces   uuid references public.task_sketch_proposals(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists task_sketch_proposals_one_open on public.task_sketch_proposals(tab_id) where status = 'open';
create index if not exists task_sketch_proposals_task_idx on public.task_sketch_proposals(task_id);

create table if not exists public.task_sketch_versions (
  id          uuid primary key default gen_random_uuid(),
  task_id     uuid not null references public.tasks(id) on delete cascade,
  tab_id      uuid not null,
  elements    jsonb not null,
  items       integer not null,
  why         text not null,
  proposal_id uuid references public.task_sketch_proposals(id),
  parts       jsonb,                      -- the proposal's parts at that moment, so going back opens them again
  created_at  timestamptz not null default clock_timestamp()
);
create index if not exists task_sketch_versions_tab_idx on public.task_sketch_versions(tab_id, created_at desc);

do $$
declare t text;
begin
  foreach t in array array['task_sketch_tabs', 'task_sketch_proposals', 'task_sketch_versions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to anon, authenticated', t);
    execute format('drop policy if exists "He and his agents read %s" on public.%I', t, t);
    execute format('create policy "He and his agents read %s" on public.%I for select using ((select public.board_access()) <> ''none'')', t, t);
  end loop;
end $$;

create or replace view public.sketch_tabs with (security_invoker = true) as
  select task_id as id, task_id, name, 0 as place, false as pending, hidden_at, elements, items, rev, png, png_rev, png_box, updated_by, updated_at from public.task_sketches
  union all
  select id, task_id, name, place, pending, hidden_at, elements, items, rev, png, png_rev, png_box, updated_by, updated_at from public.task_sketch_tabs;
revoke all on public.sketch_tabs from anon, authenticated;
grant select on public.sketch_tabs to anon, authenticated;

-- ── Inside only: the schema `private` is closed to the outside ────────────

create or replace function private.sketch_only_him() returns void
language plpgsql stable set search_path = '' as $$
begin
  if coalesce(public.board_access(), 'none') not in ('owner', 'open') then
    raise exception 'only Michael can do this' using errcode = 'insufficient_privilege';
  end if;
end; $$;

-- Locks a tab and hands it over. Makes the first tab's row when the card has none yet.
create or replace function private.sketch_lock(p_tab uuid) returns public.sketch_tabs
language plpgsql set search_path = '' as $$
declare v public.sketch_tabs;
begin
  perform 1 from public.task_sketch_tabs where id = p_tab for update;
  if not found then
    if not exists (select 1 from public.tasks where id = p_tab) then raise exception 'that tab or card is gone'; end if;
    insert into public.task_sketches (task_id) values (p_tab) on conflict (task_id) do nothing;
    perform 1 from public.task_sketches where task_id = p_tab for update;
  end if;
  select * into v from public.sketch_tabs where id = p_tab;
  return v;
end; $$;

create or replace function private.sketch_put(p_tab uuid, p_elements jsonb, p_by text) returns bigint
language plpgsql set search_path = '' as $$
declare v_items integer; v_rev bigint;
begin
  if length(p_elements::text) > 16000000 then raise exception 'this sketch is full, use another tab for the rest'; end if;
  select count(*) into v_items from jsonb_array_elements(p_elements) e where not coalesce((e ->> 'isDeleted')::boolean, false);
  update public.task_sketch_tabs set elements = p_elements, items = v_items, rev = rev + 1, updated_by = p_by, updated_at = now(),
    -- He drew on a tab an agent suggested. Then he wants it.
    pending = pending and p_by <> 'Michael'
  where id = p_tab returning rev into v_rev;
  if not found then
    update public.task_sketches set elements = p_elements, items = v_items, rev = rev + 1, updated_by = p_by, updated_at = now()
    where task_id = p_tab returning rev into v_rev;
  end if;
  return v_rev;
end; $$;

-- The merge of 20261227120000, for any tab. Same rules: the higher version
-- wins, a tie goes to the lower versionNonce, and an item that only one side
-- has always stays.
create or replace function private.sketch_merge(p_tab uuid, p_elements jsonb, p_agent text) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_agent boolean := public.board_access() = 'agent';
  v_row public.sketch_tabs;
  v_merged jsonb; v_lost jsonb; v_changed integer; v_rev bigint;
begin
  if jsonb_typeof(p_elements) is distinct from 'array' then raise exception 'elements must be a list'; end if;
  if exists (
    select 1 from jsonb_array_elements(p_elements) e
    where coalesce(e ->> 'id', '') = '' or coalesce(e ->> 'type', '') = ''
       or jsonb_typeof(e -> 'version') is distinct from 'number' or jsonb_typeof(e -> 'versionNonce') is distinct from 'number'
  ) then raise exception 'every element needs an id, type, version and versionNonce'; end if;

  if jsonb_array_length(p_elements) = 0 then
    select * into v_row from public.sketch_tabs where id = p_tab;
    return jsonb_build_object('rev', coalesce(v_row.rev, 0), 'was', coalesce(v_row.rev, 0), 'items', coalesce(v_row.items, 0), 'lost', '[]'::jsonb);
  end if;
  v_row := private.sketch_lock(p_tab);

  if v_agent and exists (
    select 1 from jsonb_array_elements(p_elements) n
    left join jsonb_array_elements(v_row.elements) o on o ->> 'id' = n ->> 'id'
    where coalesce(n #>> '{customData,agent}', '') = ''
       or coalesce((n ->> 'isDeleted')::boolean, false)
       or (o is not null and (coalesce(o #>> '{customData,agent}', '') = '' or coalesce((o ->> 'isDeleted')::boolean, false)))
  ) then
    raise exception 'agents can add items, and change what agents added. The rest is Michael''s, and what he removed stays removed';
  end if;

  with old as (
    select e, e ->> 'id' as id, (e ->> 'version')::numeric as v, (e ->> 'versionNonce')::numeric as n, at
    from jsonb_array_elements(v_row.elements) with ordinality x(e, at)
  ), new as (
    select distinct on (e ->> 'id') e, e ->> 'id' as id, (e ->> 'version')::numeric as v, (e ->> 'versionNonce')::numeric as n, at
    from jsonb_array_elements(p_elements) with ordinality x(e, at)
    order by e ->> 'id', (e ->> 'version')::numeric desc, (e ->> 'versionNonce')::numeric
  ), both_sides as (
    select id, old.e as was, new.e as now, old.at as old_at, new.at as new_at,
      old.id is null or coalesce(new.v > old.v or (new.v = old.v and new.n < old.n), false) as wins,
      new.id is not null and old.id is not null and (new.v < old.v or (new.v = old.v and new.n > old.n)) as loses
    from old full join new using (id)
  ), picked as (
    select id, wins, loses, old_at, new_at, case
      when not wins then was
      -- A copy he made of an agent's note, or one he wrote in, is his from then on.
      when not v_agent and now #>> '{customData,agent}' is not null and (
        was #>> '{customData,agent}' is null
        or coalesce(now ->> 'originalText', now ->> 'text') is distinct from coalesce(was ->> 'originalText', was ->> 'text')
      ) then jsonb_set(now #- '{customData,agent}', '{customData,was_agent}', now #> '{customData,agent}')
      else now end as e
    from both_sides
  )
  select coalesce(jsonb_agg(e order by old_at nulls last, new_at), '[]'),
         coalesce(jsonb_agg(id) filter (where loses), '[]'),
         count(*) filter (where wins)
    into v_merged, v_lost, v_changed from picked;

  v_rev := v_row.rev;
  if v_changed > 0 then
    v_rev := private.sketch_put(p_tab, v_merged, case when v_agent then coalesce(nullif(left(trim(p_agent), 60), ''), 'Claude') else 'Michael' end);
  end if;
  return jsonb_build_object('rev', v_rev, 'was', v_row.rev, 'items', (select items from public.sketch_tabs where id = p_tab), 'lost', v_lost);
end; $$;

create or replace function private.sketch_keep(p_tab public.sketch_tabs, p_why text, p_proposal uuid, p_parts jsonb) returns uuid
language sql set search_path = '' as $$
  insert into public.task_sketch_versions (task_id, tab_id, elements, items, why, proposal_id, parts)
  values (p_tab.task_id, p_tab.id, p_tab.elements, p_tab.items, p_why, p_proposal, p_parts) returning id;
$$;

create or replace function private.sketch_status(p_parts jsonb) returns text
language sql immutable set search_path = '' as $$
  select case when bool_or(e ->> 'state' = 'open') then 'open' when bool_or(e ->> 'state' = 'accepted') then 'accepted' else 'rejected' end
  from jsonb_array_elements(p_parts) e;
$$;

-- ── Drawing ───────────────────────────────────────────────────────────────

create or replace function public.sketch_tab_save(p_tab uuid, p_elements jsonb, p_agent text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(public.board_access(), 'none') = 'none' then
    raise exception 'this board is locked' using errcode = 'insufficient_privilege';
  end if;
  return private.sketch_merge(p_tab, p_elements, p_agent);
end; $$;

-- From before the tabs. Pages that were open then still call it.
create or replace function public.sketch_save(p_task_id uuid, p_elements jsonb, p_agent text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  return public.sketch_tab_save(p_task_id, p_elements, p_agent);
end; $$;

create or replace function public.sketch_picture(p_task_id uuid, p_rev bigint, p_png text, p_box jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(public.board_access(), 'none') not in ('owner', 'open') then
    raise exception 'the picture comes from his browser' using errcode = 'insufficient_privilege';
  end if;
  if p_png is null or p_png !~ '^iVBORw0KGgo[A-Za-z0-9+/=]+$' or length(p_png) > 6000000 then
    raise exception 'that is not a PNG, or it is over 4 MB';
  end if;
  update public.task_sketch_tabs set png = p_png, png_rev = p_rev, png_box = p_box where id = p_task_id and p_rev between png_rev and rev;
  if found then return true; end if;
  update public.task_sketches set png = p_png, png_rev = p_rev, png_box = p_box where task_id = p_task_id and p_rev between png_rev and rev;
  return found;
end; $$;

-- ── Tabs ──────────────────────────────────────────────────────────────────

create or replace function public.sketch_tab_add(p_task_id uuid, p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform private.sketch_only_him();
  perform private.sketch_lock(p_task_id); -- a card's first tab comes first
  insert into public.task_sketch_tabs (task_id, name, place)
  values (p_task_id, left(trim(p_name), 40), (select coalesce(max(place), 0) + 1 from public.task_sketch_tabs where task_id = p_task_id))
  returning id into v_id;
  return v_id;
end; $$;

-- A name, or hidden or not. Null leaves it as it is.
create or replace function public.sketch_tab_set(p_tab uuid, p_name text default null, p_hidden boolean default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.sketch_tabs;
begin
  perform private.sketch_only_him();
  v := private.sketch_lock(p_tab);
  if p_hidden and not exists (select 1 from public.sketch_tabs where task_id = v.task_id and id <> p_tab and hidden_at is null and not pending) then
    raise exception 'the last tab stays';
  end if;
  update public.task_sketch_tabs set name = coalesce(nullif(left(trim(p_name), 40), ''), name),
    hidden_at = case when p_hidden is null then hidden_at when p_hidden then now() end where id = p_tab;
  update public.task_sketches set name = coalesce(nullif(left(trim(p_name), 40), ''), name),
    hidden_at = case when p_hidden is null then hidden_at when p_hidden then now() end where task_id = p_tab;
end; $$;

-- What an open page asks every few seconds: did anything change?
create or replace function public.sketch_now(p_task_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'tabs', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'pending', pending, 'hidden', hidden_at is not null, 'items', items, 'rev', rev, 'png_rev', png_rev) order by place)
      from public.sketch_tabs where task_id = p_task_id), '[]'),
    'proposals', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'tab_id', tab_id, 'agent', agent, 'updated_at', updated_at))
      from public.task_sketch_proposals where task_id = p_task_id and status = 'open'), '[]'));
$$;

-- ── Proposals ─────────────────────────────────────────────────────────────

-- p_tab null and p_new_tab a name: the proposal suggests a tab of its own.
create or replace function public.sketch_propose(p_task_id uuid, p_tab uuid, p_new_tab text, p_agent text, p_say text, p_parts jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_tab public.sketch_tabs; v_old public.task_sketch_proposals; v_new public.task_sketch_proposals;
  v_agent text := coalesce(nullif(left(trim(p_agent), 60), ''), 'Claude');
  v_id uuid := p_tab;
begin
  if coalesce(public.board_access(), 'none') = 'none' then
    raise exception 'this board is locked' using errcode = 'insufficient_privilege';
  end if;
  if jsonb_typeof(p_parts) is distinct from 'array' or jsonb_array_length(p_parts) not between 1 and 80 then raise exception 'a proposal has 1 to 80 parts'; end if;
  if length(p_parts::text) > 2000000 then raise exception 'that proposal is too big'; end if;
  if exists (select 1 from jsonb_array_elements(p_parts) e where coalesce(e ->> 'key', '') = '' or coalesce(e ->> 'op', '') not in ('add', 'change', 'remove'))
    or (select count(distinct e ->> 'key') from jsonb_array_elements(p_parts) e) <> jsonb_array_length(p_parts)
  then raise exception 'every part needs its own key, and an op: add, change or remove'; end if;

  if v_id is null then
    if nullif(trim(p_new_tab), '') is null then raise exception 'say which tab'; end if;
    perform private.sketch_lock(p_task_id);
    select id into v_id from public.task_sketch_tabs where task_id = p_task_id and pending and hidden_at is null and lower(name) = lower(left(trim(p_new_tab), 40)) limit 1;
    if v_id is null then
      insert into public.task_sketch_tabs (task_id, name, place, pending, updated_by)
      values (p_task_id, left(trim(p_new_tab), 40), (select coalesce(max(place), 0) + 1 from public.task_sketch_tabs where task_id = p_task_id), true, v_agent)
      returning id into v_id;
    end if;
  end if;
  v_tab := private.sketch_lock(v_id);
  if v_tab.task_id <> p_task_id then raise exception 'that tab is on another card'; end if;
  if v_tab.hidden_at is not null then raise exception 'Michael hid that tab'; end if;
  if exists (
    select 1 from jsonb_array_elements(p_parts) e, jsonb_array_elements(coalesce(e -> 'elements', '[]')) n
    join jsonb_array_elements(v_tab.elements) o on o ->> 'id' = n ->> 'id'
  ) then raise exception 'a new item can''t have the id of one that is there'; end if;

  select * into v_old from public.task_sketch_proposals where tab_id = v_id and status = 'open' for update;
  if v_old.id is not null then
    if v_old.agent <> v_agent and v_old.asked_at is null then
      raise exception '% has a proposal on this tab that Michael hasn''t answered yet. Put yours on a new tab', v_old.agent;
    end if;
    update public.task_sketch_proposals set status = 'replaced', updated_at = now() where id = v_old.id;
  end if;
  insert into public.task_sketch_proposals (task_id, tab_id, agent, say, parts, round, replaces)
  values (p_task_id, v_id, v_agent, trim(p_say), (select jsonb_agg(e || '{"state":"open"}' order by at) from jsonb_array_elements(p_parts) with ordinality x(e, at)), coalesce(v_old.round, 0) + 1, v_old.id)
  returning * into v_new;
  return to_jsonb(v_new);
end; $$;

-- He accepts or rejects: some parts, or all that are left (p_keys null).
-- p_elements is what accepting them makes of the drawing, worked out on his
-- screen. It goes in together with the snapshot and the answer, or not at all.
create or replace function public.sketch_decide(p_id uuid, p_accept boolean, p_keys text[] default null, p_elements jsonb default '[]') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.task_sketch_proposals; v_tab public.sketch_tabs; v_keys text[] := p_keys; v_version uuid; v_saved jsonb; v_more text[];
begin
  perform private.sketch_only_him();
  select * into v from public.task_sketch_proposals where id = p_id;
  if not found then raise exception 'that suggestion is gone'; end if;
  v_tab := private.sketch_lock(v.tab_id); -- first the tab, then the proposal, as in sketch_propose
  select * into v from public.task_sketch_proposals where id = p_id for update;
  if v.status <> 'open' then raise exception 'that suggestion was answered or replaced already'; end if;
  v_keys := coalesce(v_keys, array(select e ->> 'key' from jsonb_array_elements(v.parts) e where e ->> 'state' = 'open'));

  if p_accept then
    if exists (select 1 from unnest(v_keys) k where not exists (select 1 from jsonb_array_elements(v.parts) e where e ->> 'key' = k and e ->> 'state' = 'open'))
    then raise exception 'part of that suggestion was answered already'; end if;
    -- An arrow never goes in without the box it points at.
    if exists (
      select 1 from jsonb_array_elements(v.parts) e, jsonb_array_elements_text(coalesce(e -> 'needs', '[]')) need
      where e ->> 'key' = any(v_keys) and need <> all(v_keys)
        and not exists (select 1 from jsonb_array_elements(v.parts) n where n ->> 'key' = need and n ->> 'state' = 'accepted')
    ) then raise exception 'that part belongs to one that isn''t accepted'; end if;
    v_version := private.sketch_keep(v_tab, 'Before "' || v.say || '"', v.id, v.parts);
    v_saved := private.sketch_merge(v.tab_id, p_elements, null);
    if v_saved -> 'lost' <> '[]' then raise exception 'the drawing changed meanwhile'; end if;
    update public.task_sketch_tabs set pending = false where id = v.tab_id;
  else
    -- What hangs on a rejected part goes with it.
    loop
      v_more := array(select e ->> 'key' from jsonb_array_elements(v.parts) e
        where e ->> 'state' = 'open' and e ->> 'key' <> all(v_keys)
          and exists (select 1 from jsonb_array_elements_text(coalesce(e -> 'needs', '[]')) need where need = any(v_keys)));
      exit when cardinality(v_more) = 0;
      v_keys := v_keys || v_more;
    end loop;
  end if;

  v.parts := (select jsonb_agg(case when e ->> 'state' = 'open' and e ->> 'key' = any(v_keys)
      then e || jsonb_build_object('state', case when p_accept then 'accepted' else 'rejected' end) else e end order by at)
    from jsonb_array_elements(v.parts) with ordinality x(e, at));
  update public.task_sketch_proposals set parts = v.parts, status = private.sketch_status(v.parts), updated_at = clock_timestamp() where id = p_id returning * into v;
  -- A suggested tab he turned down goes out of sight, unless something is on it.
  if v.status = 'rejected' then update public.task_sketch_tabs set hidden_at = now() where id = v.tab_id and pending and items = 0; end if;
  return jsonb_build_object('proposal', to_jsonb(v), 'version', v_version, 'keys', to_jsonb(v_keys));
end; $$;

-- Undo of a "no": those parts are open again.
create or replace function public.sketch_reopen(p_id uuid, p_keys text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.task_sketch_proposals;
begin
  perform private.sketch_only_him();
  select * into v from public.task_sketch_proposals where id = p_id;
  if not found then raise exception 'that suggestion is gone'; end if;
  perform private.sketch_lock(v.tab_id);
  select * into v from public.task_sketch_proposals where id = p_id for update;
  if v.status = 'replaced' or exists (select 1 from public.task_sketch_proposals where tab_id = v.tab_id and status = 'open' and id <> p_id) then
    raise exception 'there is a newer suggestion';
  end if;
  update public.task_sketch_proposals set status = 'open', updated_at = clock_timestamp(),
    parts = (select jsonb_agg(case when e ->> 'state' = 'rejected' and e ->> 'key' = any(p_keys) then e || '{"state":"open"}' else e end order by at) from jsonb_array_elements(v.parts) with ordinality x(e, at))
  where id = p_id;
  update public.task_sketch_tabs set hidden_at = null where id = v.tab_id and pending;
end; $$;

-- Back to an earlier version. The drawing as it is now becomes a version too, so
-- this can be undone the same way. What a device drew and hasn't saved stays.
create or replace function public.sketch_go_back(p_version uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v public.task_sketch_versions; v_tab public.sketch_tabs; v_p public.task_sketch_proposals; v_kept uuid; v_new jsonb;
begin
  perform private.sketch_only_him();
  select * into v from public.task_sketch_versions where id = p_version;
  if not found then raise exception 'that version is gone'; end if;
  v_tab := private.sketch_lock(v.tab_id);
  if v.proposal_id is not null then select * into v_p from public.task_sketch_proposals where id = v.proposal_id for update; end if;
  v_kept := private.sketch_keep(v_tab, 'Before going back', v_p.id, v_p.parts);

  with old as (select e, e ->> 'id' as id, at from jsonb_array_elements(v.elements) with ordinality x(e, at)),
  cur as (select e, e ->> 'id' as id, at from jsonb_array_elements(v_tab.elements) with ordinality x(e, at))
  select coalesce(jsonb_agg(
    case when old.id is not null and old.e - 'version' - 'versionNonce' = cur.e - 'version' - 'versionNonce' then cur.e
      when old.id is null and coalesce((cur.e ->> 'isDeleted')::boolean, false) then cur.e
      else coalesce(old.e, cur.e || '{"isDeleted":true}') || jsonb_build_object(
        'version', greatest((old.e ->> 'version')::numeric, (cur.e ->> 'version')::numeric) + 1, 'versionNonce', floor(random() * 2000000000)::bigint) end
    order by old.at nulls last, cur.at), '[]')
  into v_new from old full join cur using (id);
  perform private.sketch_put(v.tab_id, v_new, 'Michael');

  -- The suggestion is as open as it was then, unless a newer one is there.
  if v_p.id is not null and v.parts is not null and v_p.status <> 'replaced'
    and not exists (select 1 from public.task_sketch_proposals where tab_id = v.tab_id and status = 'open' and id <> v_p.id) then
    update public.task_sketch_proposals set parts = v.parts, status = private.sketch_status(v.parts), updated_at = clock_timestamp() where id = v_p.id;
  end if;
  return jsonb_build_object('undo', v_kept);
end; $$;

-- "Ask for changes" goes the way every job from a card goes: ask_pa(), which
-- only takes his own sign-in. The agent also gets a line on where to read which
-- parts he kept and which he didn't.
create or replace function public.sketch_ask(p_proposal uuid, p_id uuid, p_words text, p_channel text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v public.task_sketch_proposals; v_ask public.task_asks; v_tab text;
begin
  perform private.sketch_only_him();
  if length(trim(p_words)) > 1200 then raise exception 'that is too long, 1200 characters is the most'; end if; -- a Discord message holds 2,000
  select * into v from public.task_sketch_proposals where id = p_proposal for update;
  if not found or v.status <> 'open' then raise exception 'that suggestion was answered or replaced already'; end if;
  select name into v_tab from public.sketch_tabs where id = v.tab_id;
  perform public.ask_pa(p_id, v.task_id, p_words, p_channel, 'Sketch');
  update public.task_asks set message = replace(message, E'\n\nThread on the card: Sketch\n',
    E'\n\nThis is about your suggestion in the drawing on the card, tab "' || v_tab || '". Read what he kept and turned down: td sketch proposal ' || v.id
    || E'\nThen put the new round in the drawing: td sketch propose. No separate document.\nThread on the card: Sketch\n')
  where id = p_id and posted_at is null returning * into v_ask;
  update public.task_sketch_proposals set feedback = trim(p_words), asked_at = now(), updated_at = clock_timestamp() where id = p_proposal;
  return to_jsonb(v_ask);
end; $$;

do $$
declare f text;
begin
  foreach f in array array['sketch_tab_save(uuid, jsonb, text)', 'sketch_tab_add(uuid, text)', 'sketch_tab_set(uuid, text, boolean)', 'sketch_now(uuid)',
    'sketch_propose(uuid, uuid, text, text, text, jsonb)', 'sketch_decide(uuid, boolean, text[], jsonb)', 'sketch_reopen(uuid, text[])',
    'sketch_go_back(uuid)', 'sketch_ask(uuid, uuid, text, text)'] loop
    execute 'revoke all on function public.' || f || ' from public';
    execute 'grant execute on function public.' || f || ' to anon, authenticated';
  end loop;
end $$;

notify pgrst, 'reload schema';
