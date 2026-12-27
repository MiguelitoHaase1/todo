-- Tabs, proposals and earlier versions. Runs on the real database inside a
-- transaction that always rolls back: the last statement raises what failed,
-- or says that all of it passed.
--
--   npx supabase db query --remote --yes -f supabase/tests/sketch_proposals.sql
begin;
create or replace function public.board_access() returns text language sql stable set search_path = '' as $$ select current_setting('test.who', true) $$;
create temp table r(n serial, step text, want text, got text) on commit drop; grant all on r to anon; grant all on sequence r_n_seq to anon;
insert into public.tasks(id,title,priority) values ('00000000-0000-4000-8000-0000000000aa','A',2), ('00000000-0000-4000-8000-0000000000bb','B',2);
create function pg_temp.fails(q text) returns text language plpgsql as $$ begin execute q; return 'IT WORKED'; exception when others then return sqlerrm; end $$;
create function pg_temp.live(t uuid) returns text language sql as $$ select coalesce(string_agg(e->>'id' || coalesce('@' || (e->>'x'), ''), ' ' order by e->>'id'), '') from public.sketch_tabs s, jsonb_array_elements(s.elements) e where s.id = t and not coalesce((e->>'isDeleted')::boolean, false) $$;
set local role anon;
do $$
declare
  t uuid := '00000000-0000-4000-8000-0000000000aa'; b uuid := '00000000-0000-4000-8000-0000000000bb';
  mine jsonb := '[{"id":"m1","type":"rectangle","x":1,"version":3,"versionNonce":5},{"id":"m2","type":"freedraw","version":1,"versionNonce":5}]';
  box jsonb := '{"key":"box","op":"add","elements":[{"id":"n1","type":"rectangle","version":1,"versionNonce":1}]}';
  arrow jsonb := '{"key":"arrow","op":"add","needs":["box"],"elements":[{"id":"n2","type":"arrow","version":1,"versionNonce":1}]}';
  move jsonb := '{"key":"move","op":"change","ids":["m1"],"move":{"dx":9,"dy":0}}';
  j jsonb; p uuid; p2 uuid; tab uuid; nt uuid; v1 uuid; u uuid;
begin
  perform set_config('test.who', 'owner', true);
  perform public.sketch_save(t, mine); -- a page from before the tabs
  insert into r(step,want,got) values ('an old page''s drawing is the first tab', 'm1@1 m2', pg_temp.live(t));

  perform set_config('test.who', 'agent', true);
  j := public.sketch_propose(t, t, null, 'PA', 'Adds a box', jsonb_build_array(box, arrow, move)); p := (j->>'id')::uuid;
  insert into r(step,want,got) values ('a proposal changes nothing', 'm1@1 m2', pg_temp.live(t));
  insert into r(step,want,got) values ('an agent can''t accept', 'only Michael can do this', pg_temp.fails(format('select public.sketch_decide(%L, true)', p)));
  insert into r(step,want,got) values ('nor go back', 'only Michael can do this', pg_temp.fails(format('select public.sketch_go_back(%L)', p)));
  insert into r(step,want,got) values ('nor ask', 'only Michael can do this', pg_temp.fails(format('select public.sketch_ask(%L, %L, %L)', p, gen_random_uuid(), 'x')));
  insert into r(step,want,got) values ('another agent can''t push it aside', 'PA has a proposal on this tab that Michael hasn''t answered yet. Put yours on a new tab', pg_temp.fails(format('select public.sketch_propose(%L, %L, null, %L, %L, %L)', t, t, '#research', 'x', jsonb_build_array(box))));
  insert into r(step,want,got) values ('a new item can''t take the id of his', 'a new item can''t have the id of one that is there', pg_temp.fails(format('select public.sketch_propose(%L, %L, null, %L, %L, %L)', t, t, 'PA', 'x', '[{"key":"a","op":"add","elements":[{"id":"m1","version":99}]}]')));
  insert into r(step,want,got) values ('no direct writes', 'permission denied for table task_sketch_proposals', pg_temp.fails('update public.task_sketch_proposals set status = ''accepted'''));

  perform set_config('test.who', 'owner', true);
  insert into r(step,want,got) values ('no arrow without its box', 'that part belongs to one that isn''t accepted', pg_temp.fails(format('select public.sketch_decide(%L, true, ''{arrow}'', ''[]'')', p)));
  insert into r(step,want,got) values ('a drawing that moved on is not overwritten', 'the drawing changed meanwhile', pg_temp.fails(format('select public.sketch_decide(%L, true, ''{move}'', %L)', p, '[{"id":"m1","type":"rectangle","x":10,"version":2,"versionNonce":5}]')));
  j := public.sketch_decide(p, true, '{move}', '[{"id":"m1","type":"rectangle","x":10,"version":4,"versionNonce":5}]'); v1 := (j->>'version')::uuid;
  insert into r(step,want,got) values ('one part in, the rest open', 'm1@10 m2 open', pg_temp.live(t) || ' ' || (j #>> '{proposal,status}'));
  insert into r(step,want,got) values ('the same part twice', 'part of that suggestion was answered already', pg_temp.fails(format('select public.sketch_decide(%L, true, ''{move}'', ''[]'')', p)));
  j := public.sketch_decide(p, false, '{box}');
  insert into r(step,want,got) values ('no box, no arrow', 'accepted rejected rejected accepted', concat_ws(' ', j #>> '{proposal,status}', j #>> '{proposal,parts,0,state}', j #>> '{proposal,parts,1,state}', j #>> '{proposal,parts,2,state}'));
  perform public.sketch_reopen(p, '{box,arrow}');
  insert into r(step,want,got) select 'undo of the no', 'open open accepted', status || ' ' || (parts #>> '{0,state}') || ' ' || (parts #>> '{2,state}') from public.task_sketch_proposals where id = p;

  j := public.sketch_ask(p, gen_random_uuid(), 'Make it round', 'pa');
  insert into r(step,want,got) values ('his words go the way of every job', 'Make it round|pa|Sketch|t|t', concat_ws('|', j->>'words', j->>'channel', j->>'thread', (j->>'message') like 'Make it round%td sketch proposal ' || p || '%Card ' || t || '%', length(j->>'message') < 700));

  perform set_config('test.who', 'agent', true);
  j := public.sketch_propose(t, t, null, 'PA', 'Rounder', jsonb_build_array(box)); p2 := (j->>'id')::uuid;
  insert into r(step,want,got) select 'the next round takes its place, the old one is kept', 'replaced 2 open', o.status || ' ' || n.round || ' ' || n.status from public.task_sketch_proposals o, public.task_sketch_proposals n where o.id = p and n.id = p2;

  perform set_config('test.who', 'owner', true);
  perform public.sketch_tab_save(t, '[{"id":"m3","type":"freedraw","version":1,"versionNonce":1}]'); -- another device, at the same time
  perform public.sketch_decide(p2, true, null, '[{"id":"n1","type":"rectangle","version":1,"versionNonce":1}]');
  insert into r(step,want,got) values ('accepting keeps what was drawn meanwhile', 'm1@10 m2 m3 n1', pg_temp.live(t));
  u := (public.sketch_go_back(v1) ->> 'undo')::uuid;
  insert into r(step,want,got) values ('back to the start', 'm1@1 m2', pg_temp.live(t));
  j := public.sketch_tab_save(t, '[{"id":"n1","type":"rectangle","version":1,"versionNonce":1}]');
  insert into r(step,want,got) values ('a screen that is behind doesn''t bring it back', 'm1@1 m2', pg_temp.live(t));
  perform public.sketch_go_back(u);
  insert into r(step,want,got) values ('and forward again', 'm1@10 m2 m3 n1', pg_temp.live(t));

  perform set_config('test.who', 'agent', true);
  j := public.sketch_propose(t, null, 'Flow', 'PA', 'As a flow', jsonb_build_array(box)); nt := (j->>'tab_id')::uuid;
  perform public.sketch_propose(t, null, 'flow', 'PA', 'As a flow 2', jsonb_build_array(box));
  insert into r(step,want,got) select 'a suggested tab, once', '1 true', count(*) || ' ' || bool_and(pending) from public.sketch_tabs where task_id = t and lower(name) = 'flow';
  insert into r(step,want,got) values ('a tab of another card', 'that tab is on another card', pg_temp.fails(format('select public.sketch_propose(%L, %L, null, %L, %L, %L)', b, nt, 'PA', 'x', jsonb_build_array(box))));
  perform set_config('test.who', 'owner', true);
  select id into p from public.task_sketch_proposals where tab_id = nt and status = 'open';
  perform public.sketch_decide(p, false);
  insert into r(step,want,got) select 'turned down: out of sight, not gone', 'true', (hidden_at is not null)::text from public.sketch_tabs where id = nt;
  perform public.sketch_reopen(p, '{box}');
  perform public.sketch_decide(p, true, null, '[{"id":"n1","type":"rectangle","version":1,"versionNonce":1}]');
  insert into r(step,want,got) select 'accepted: a tab like the others', 'f t 1', concat_ws(' ', pending, hidden_at is null, items) from public.sketch_tabs where id = nt;
  j := public.sketch_go_back((select id from public.task_sketch_versions where tab_id = nt order by created_at limit 1));
  insert into r(step,want,got) select 'going back opens the suggestion again', 'open 0', p2.status || ' ' || s.items from public.task_sketch_proposals p2 join public.sketch_tabs s on s.id = nt where p2.id = p;
  perform public.sketch_decide(p, true, null, '[{"id":"n1","type":"rectangle","version":5,"versionNonce":1}]');

  tab := public.sketch_tab_add(t, 'Costs'); perform public.sketch_tab_set(tab, 'Money'); perform public.sketch_tab_set(t, 'Main');
  insert into r(step,want,got) select 'names, in order', 'Main Flow Money', string_agg(x->>'name', ' ') from jsonb_array_elements(public.sketch_now(t) -> 'tabs') x;
  perform public.sketch_tab_set(tab, null, true); perform public.sketch_tab_set(nt, null, true);
  insert into r(step,want,got) values ('the last tab stays', 'the last tab stays', pg_temp.fails(format('select public.sketch_tab_set(%L, null, true)', t)));
  perform public.sketch_tab_set(tab, null, false);
  insert into r(step,want,got) values ('a picture of a tab', 'true', public.sketch_picture(tab, 0, 'iVBORw0KGgoAAAA', '{}')::text);

  perform set_config('test.who', 'none', true);
  insert into r(step,want,got) select 'a stranger sees nothing', '0 0 0', concat_ws(' ', (select count(*) from public.sketch_tabs), (select count(*) from public.task_sketch_proposals), (select count(*) from public.task_sketch_versions));
  insert into r(step,want,got) values ('a stranger can''t propose', 'this board is locked', pg_temp.fails(format('select public.sketch_propose(%L, %L, null, %L, %L, %L)', t, t, 'PA', 'x', jsonb_build_array(box))));
end $$;
reset role;
do $$ declare x text; begin select format('RESULTS %s of %s passed', count(*) filter (where want = got), count(*)) || coalesce(string_agg(format(E'\nFAILED %s: want %s, got %s', step, want, coalesce(got, 'NULL')), '' order by n) filter (where want is distinct from got), '') into x from r; raise exception '%', x; end $$;
rollback;
