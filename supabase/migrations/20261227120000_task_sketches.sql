-- A drawing board inside each card, 2026-12-27.
--
-- Michael (#pa): "it's easy to go from within a to-do to make a little sketchy
-- draw to share my context … Agents could even go in there themselves and write
-- comments, questions, or changes to that drawing".
--
-- One row per card: the Excalidraw elements, and a PNG the browser makes, so an
-- agent can look at handwriting.
--
-- Nobody writes to the table itself. sketch_save() merges element by element
-- under a row lock, so two devices, or he and an agent, can save at the same
-- moment and both sets of items stay. What an agent may touch is decided here
-- too, not in the CLI: only what agents drew. Reading follows board_access(),
-- like every table next to it.

create table if not exists public.task_sketches (
  task_id    uuid primary key references public.tasks(id) on delete cascade,
  elements   jsonb not null default '[]' check (jsonb_typeof(elements) = 'array'),
  items      integer not null default 0,   -- what is on it now; removed elements stay in `elements`, marked
  rev        bigint not null default 0,    -- goes up with every change
  png        text,                         -- base64
  png_rev    bigint not null default 0,    -- the rev the picture shows. Lower than rev = the picture is behind
  png_box    jsonb,                        -- {x, y, scale}: which point of the drawing pixel 0,0 is
  updated_by text not null default 'Michael',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.task_sketches enable row level security;
revoke all on public.task_sketches from anon, authenticated;
grant select on public.task_sketches to anon, authenticated;
drop policy if exists "He and his agents read sketches" on public.task_sketches;
create policy "He and his agents read sketches" on public.task_sketches
  for select using ((select public.board_access()) <> 'none');

-- Takes only the elements that changed. The higher version wins, and on a tie
-- the lower versionNonce: Excalidraw's own rule, so browser and database agree.
-- `was` is the rev before this save. If it isn't the one the caller knew,
-- someone else drew meanwhile. `lost` are elements a newer version beat.
create or replace function public.sketch_save(p_task_id uuid, p_elements jsonb, p_agent text default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_access text := public.board_access();
  v_agent boolean := v_access = 'agent';
  v_row public.task_sketches;
  v_merged jsonb;
  v_lost jsonb;
  v_changed integer;
begin
  if v_access is null or v_access = 'none' then
    raise exception 'this board is locked' using errcode = 'insufficient_privilege';
  end if;
  if jsonb_typeof(p_elements) is distinct from 'array' then raise exception 'elements must be a list'; end if;
  if exists (
    select 1 from jsonb_array_elements(p_elements) e
    where coalesce(e ->> 'id', '') = '' or coalesce(e ->> 'type', '') = ''
       or jsonb_typeof(e -> 'version') is distinct from 'number' or jsonb_typeof(e -> 'versionNonce') is distinct from 'number'
  ) then raise exception 'every element needs an id, type, version and versionNonce'; end if;
  if not exists (select 1 from public.tasks where id = p_task_id) then raise exception 'that card is gone'; end if;

  if jsonb_array_length(p_elements) > 0 then
    insert into public.task_sketches (task_id) values (p_task_id) on conflict (task_id) do nothing;
  end if;
  select * into v_row from public.task_sketches where task_id = p_task_id for update;
  if not found then return jsonb_build_object('rev', 0, 'was', 0, 'items', 0, 'lost', '[]'::jsonb); end if;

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

  if v_changed > 0 then
    if length(v_merged::text) > 16000000 then raise exception 'this sketch is full, start another card for the rest'; end if;
    update public.task_sketches set
      elements = v_merged,
      items = (select count(*) from jsonb_array_elements(v_merged) e where not coalesce((e ->> 'isDeleted')::boolean, false)),
      rev = v_row.rev + 1,
      updated_by = case when v_agent then coalesce(nullif(left(trim(p_agent), 60), ''), 'Claude') else 'Michael' end,
      updated_at = now()
    where task_id = p_task_id returning * into v_row;
  end if;
  return jsonb_build_object('rev', v_row.rev, 'was', v_row.rev - (v_changed > 0)::int, 'items', v_row.items, 'lost', v_lost);
end;
$$;

-- The browser's picture of the drawing at p_rev. An older one never replaces a newer one.
create or replace function public.sketch_picture(p_task_id uuid, p_rev bigint, p_png text, p_box jsonb)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(public.board_access(), 'none') not in ('owner', 'open') then
    raise exception 'the picture comes from his browser' using errcode = 'insufficient_privilege';
  end if;
  if p_png is null or p_png !~ '^iVBORw0KGgo[A-Za-z0-9+/=]+$' or length(p_png) > 6000000 then
    raise exception 'that is not a PNG, or it is over 4 MB';
  end if;
  update public.task_sketches set png = p_png, png_rev = p_rev, png_box = p_box
  where task_id = p_task_id and p_rev between png_rev and rev;
  return found;
end;
$$;

revoke all on function public.sketch_save(uuid, jsonb, text) from public;
revoke all on function public.sketch_picture(uuid, bigint, text, jsonb) from public;
grant execute on function public.sketch_save(uuid, jsonb, text) to anon, authenticated;
grant execute on function public.sketch_picture(uuid, bigint, text, jsonb) to anon, authenticated;

notify pgrst, 'reload schema';
