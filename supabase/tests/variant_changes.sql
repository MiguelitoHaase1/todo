-- The queue behind "Change this app". Always rolls back, raises the results.
--
--   npx supabase db query --remote --yes -f supabase/tests/variant_changes.sql
begin;
create temp table r(n serial, step text, got text) on commit drop; grant all on r to anon; grant all on sequence r_n_seq to anon;
create function pg_temp.say(q text) returns text language plpgsql as $$ declare x text; begin execute q into x; return coalesce(nullif(x, ''), 'null'); exception when others then return sqlerrm; end $$;
create function pg_temp.token(n text) returns void language plpgsql security definer as $$ begin
  perform set_config('request.headers', jsonb_build_object('x-variant-token', coalesce((select decrypted_secret from vault.decrypted_secrets where name = n), 'bad'))::text, true); end $$;
create function pg_temp.age(p uuid, m int) returns void language sql security definer as $$ update public.variant_changes set beat_at = now() - make_interval(mins => m) where id = p $$;
create function pg_temp.id(n int) returns uuid language sql as $$ select ('0000000' || n || '-0000-4000-8000-000000000000')::uuid $$;
set local role anon;
do $$ declare j jsonb; n int; begin
  insert into r(step, got) values ('no token: wrong token', pg_temp.say($q$select public.variant_ask('t', pg_temp.id(1), 'x')$q$));
  insert into r(step, got) values ('the table itself: denied', pg_temp.say('select count(*) from public.variant_changes'));
  perform pg_temp.token('variant_factory_token');
  insert into r(step, got) values ('the factory can not ask: wrong token', pg_temp.say($q$select public.variant_ask('t', pg_temp.id(1), 'x')$q$));
  perform pg_temp.token('variant_web_token');
  insert into r(step, got) values ('the site can not take work: wrong token', pg_temp.say($q$select public.variant_next('t')$q$));
  insert into r(step, got) values ('ask: an id', pg_temp.say($q$select public.variant_ask('t', pg_temp.id(1), '  a wine tip ')->>'id'$q$));
  insert into r(step, got) values ('the same request again: the same id', pg_temp.say($q$select public.variant_ask('t', pg_temp.id(1), 'a wine tip')->>'id'$q$));
  insert into r(step, got) values ('no words', pg_temp.say($q$select public.variant_ask('t', pg_temp.id(2), '  ')$q$));
  insert into r(step, got) values ('one in the list, queued, not undoable: 1 queued false', (select jsonb_array_length(l) || ' ' || (l #>> '{0,status}') || ' ' || (l #>> '{0,undoable}') from public.variant_look('t') l));
  perform pg_temp.token('variant_factory_token');
  insert into r(step, got) values ('next: a wine tip, try 1', (select (x ->> 'text') || ', try ' || (x ->> 'tries') from public.variant_next('t') x));
  insert into r(step, got) values ('one at a time: null', pg_temp.say($q$select public.variant_next('t')$q$));
  insert into r(step, got) values ('another variant sees nothing: null', pg_temp.say($q$select public.variant_next('u')$q$));
  perform pg_temp.age(pg_temp.id(1), 11);
  insert into r(step, got) values ('a lost factory: handed out again, try 2', (select 'try ' || (x ->> 'tries') from public.variant_next('t') x));
  perform public.variant_tell(pg_temp.id(1), 'queued', 'Claude is resting', 0);
  insert into r(step, got) values ('back in line is not a try: try 2', (select 'try ' || (x ->> 'tries') from public.variant_next('t') x));
  perform public.variant_tell(pg_temp.id(1), 'live', 'Added it');
  insert into r(step, got) values ('telling twice', pg_temp.say($q$select public.variant_tell(pg_temp.id(1), 'failed')::text$q$));
  perform pg_temp.token('variant_web_token');
  insert into r(step, got) values ('live and undoable: live true', (select (l #>> '{0,status}') || ' ' || (l #>> '{0,undoable}') from public.variant_look('t') l));
  insert into r(step, got) values ('undo of something else', pg_temp.say($q$select public.variant_ask('t', pg_temp.id(3), '', '{}', pg_temp.id(9))$q$));
  perform public.variant_ask('t', pg_temp.id(3), '', '{}', pg_temp.id(1));
  insert into r(step, got) values ('undo while one is on its way', pg_temp.say($q$select public.variant_ask('t', pg_temp.id(4), '', '{}', pg_temp.id(1))$q$));
  perform pg_temp.token('variant_factory_token');
  insert into r(step, got) values ('the undo comes through: undo 00000001', (select (x ->> 'kind') || ' ' || left(x ->> 'undoes', 8) from public.variant_next('t') x));
  perform public.variant_tell(pg_temp.id(3), 'live', 'Taken back');
  perform pg_temp.token('variant_web_token');
  insert into r(step, got) values ('the change is undone, nothing left to undo: undone 0', (select max(e ->> 'status') filter (where e ->> 'kind' = 'change') || ' ' || count(*) filter (where (e ->> 'undoable')::boolean) from public.variant_look('t') l, jsonb_array_elements(l) e));
  for n in 1..5 loop perform public.variant_ask('t', gen_random_uuid(), 'x'); end loop;
  insert into r(step, got) values ('a sixth in line', pg_temp.say($q$select public.variant_ask('t', gen_random_uuid(), 'x')$q$));
end $$;
do $$ declare v text; begin select string_agg(step || '  →  ' || got, E'\n' order by n) into v from r; raise exception E'\n%', v; end $$;
rollback;
