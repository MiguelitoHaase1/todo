-- A numbered change log for each variant of Plant Jammer, 2026-12-31. Michael: "have a proper change log for each variant, so it knows which
-- number of changes has been made".
--
-- n: the change's number, in the order they went live. Only what is in the app now counts. Only the newest can be undone, so an undo never
-- moves the number of another change. made: how many there are, the same on each row. at: when it went live.

create or replace function private.variant_rows(p_variant text, p_limit int) returns jsonb
language sql stable security definer set search_path = '' as $$
  with numbered as (
    select id, row_number() over (order by finished_at, created_at) as n from public.variant_changes where variant = p_variant and kind = 'change' and status = 'live'
  ), newest as (select * from public.variant_changes where variant = p_variant order by created_at desc limit p_limit)
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'text', c.text, 'status', c.status, 'note', c.note, 'undoable', c.id is not distinct from private.variant_last(p_variant),
    'n', numbered.n, 'made', (select count(*) from numbered), 'at', coalesce(c.finished_at, c.created_at)) order by c.created_at desc), '[]')
  from newest c left join numbered on numbered.id = c.id;
$$;
revoke all on function private.variant_rows(text, int) from public, anon, authenticated;

create or replace function public.variant_look(p_variant text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin perform private.variant_check('variant_web_token'); return private.variant_rows(p_variant, 12); end $$;

-- The whole log, for when someone asks to see it.
create or replace function public.variant_log(p_variant text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin perform private.variant_check('variant_web_token'); return private.variant_rows(p_variant, 1000); end $$;
revoke all on function public.variant_log(text) from public, authenticated;
grant execute on function public.variant_log(text) to anon;

notify pgrst, 'reload schema';
