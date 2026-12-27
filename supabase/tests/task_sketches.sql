-- The drawing board on a card. Runs on the real database inside a transaction
-- that always rolls back: the last statement raises the results. Each line
-- reads "what should happen => what happened".
--
--   npx supabase db query --remote --yes -f supabase/tests/task_sketches.sql
begin;
-- Who is asking, set by the test. Rolled back with the rest.
create or replace function public.board_access() returns text language sql stable set search_path = '' as $$ select current_setting('test.who', true) $$;
create temp table r(n serial, step text, got text) on commit drop; grant all on r to anon; grant all on sequence r_n_seq to anon;
insert into public.tasks(id,title,priority) values ('00000000-0000-4000-8000-0000000000aa','A',2);
set local role anon;
do $$
declare
  t uuid := '00000000-0000-4000-8000-0000000000aa'; j jsonb; e jsonb;
  mine text := '{"id":"m1","type":"freedraw","version":3,"versionNonce":5}';
  note text := '{"id":"a1","type":"text","text":"Q","version":1,"versionNonce":9,"customData":{"agent":"PA"}}';
begin
  perform set_config('test.who', 'owner', true);
  j := public.sketch_save(t, '[]'); insert into r(step,got) values ('nothing drawn makes no row: 0 0', concat_ws(' ', j->>'rev', (select count(*) from public.task_sketches where task_id = t)));
  j := public.sketch_save(t, jsonb_build_array(mine::jsonb)); insert into r(step,got) values ('first stroke: rev 1 was 0', format('rev %s was %s', j->>'rev', j->>'was'));
  j := public.sketch_save(t, jsonb_build_array(mine::jsonb)); insert into r(step,got) values ('same again changes nothing: rev 1 was 1', format('rev %s was %s', j->>'rev', j->>'was'));

  perform set_config('test.who', 'agent', true);
  j := public.sketch_save(t, jsonb_build_array(note::jsonb), 'PA'); insert into r(step,got) select 'agent adds, his stroke stays: 2 items by PA', format('%s items by %s', items, updated_by) from public.task_sketches where task_id = t;
  begin perform public.sketch_save(t, jsonb_build_array(jsonb_set(mine::jsonb, '{version}', '9') || '{"customData":{"agent":"PA"}}')); insert into r(step,got) values ('agent can''t touch his stroke', 'IT COULD'); exception when others then insert into r(step,got) values ('agent can''t touch his stroke', sqlerrm); end;
  begin perform public.sketch_save(t, '[{"id":"x","type":"text","version":1,"versionNonce":1}]'); insert into r(step,got) values ('agent must sign', 'IT NEED NOT'); exception when others then insert into r(step,got) values ('agent must sign', sqlerrm); end;
  begin perform public.sketch_save(t, jsonb_build_array(note::jsonb || '{"version":2,"isDeleted":true}')); insert into r(step,got) values ('agent can''t remove', 'IT COULD'); exception when others then insert into r(step,got) values ('agent can''t remove', sqlerrm); end;
  begin perform public.sketch_picture(t, 2, 'iVBORw0KGgoAAAA', '{}'); insert into r(step,got) values ('agent can''t send a picture', 'IT COULD'); exception when others then insert into r(step,got) values ('agent can''t send a picture', sqlerrm); end;

  perform set_config('test.who', 'owner', true);
  j := public.sketch_save(t, '[{"id":"m2","type":"freedraw","version":1,"versionNonce":1}]'); insert into r(step,got) values ('he saves without having seen the note, it stays: rev 3 was 2 items 3', format('rev %s was %s items %s', j->>'rev', j->>'was', j->>'items'));
  j := public.sketch_save(t, jsonb_build_array(mine::jsonb || '{"version":2,"x":99}')); insert into r(step,got) values ('an older version loses: rev 3 ["m1"]', format('rev %s %s', j->>'rev', j->>'lost'));
  j := public.sketch_save(t, jsonb_build_array(mine::jsonb || '{"versionNonce":4,"x":7}')); insert into r(step,got) select 'a tie goes to the lower nonce: 7', x->>'x' from public.task_sketches s, jsonb_array_elements(s.elements) x where s.task_id = t and x->>'id' = 'm1';
  perform public.sketch_save(t, jsonb_build_array(note::jsonb || '{"version":2,"x":50}')); insert into r(step,got) select 'he moves a note, it stays the agent''s: PA', x #>> '{customData,agent}' from public.task_sketches s, jsonb_array_elements(s.elements) x where s.task_id = t and x->>'id' = 'a1';
  perform public.sketch_save(t, jsonb_build_array(note::jsonb || '{"version":3,"text":"Q? Yes!"}')); insert into r(step,got) select 'he writes in it, it is his: {"was_agent": "PA"}', x->>'customData' from public.task_sketches s, jsonb_array_elements(s.elements) x where s.task_id = t and x->>'id' = 'a1';
  perform public.sketch_save(t, jsonb_build_array(note::jsonb || '{"version":4,"text":"Q? Yes!"}')); insert into r(step,got) select 'and stays his at the next save: {"was_agent": "PA"}', x->>'customData' from public.task_sketches s, jsonb_array_elements(s.elements) x where s.task_id = t and x->>'id' = 'a1';
  perform public.sketch_save(t, jsonb_build_array(note::jsonb || '{"id":"a2"}')); insert into r(step,got) select 'his copy of a note is his: {"was_agent": "PA"}', x->>'customData' from public.task_sketches s, jsonb_array_elements(s.elements) x where s.task_id = t and x->>'id' = 'a2';
  j := public.sketch_save(t, '[{"id":"m2","type":"freedraw","version":2,"versionNonce":1,"isDeleted":true}]'); insert into r(step,got) select 'he removes one: 3 items of 4 kept', format('%s items of %s kept', items, jsonb_array_length(elements)) from public.task_sketches where task_id = t;
  insert into r(step,got) values ('a picture of now: true', public.sketch_picture(t, (j->>'rev')::bigint, 'iVBORw0KGgoAAAA', '{"x":0}')::text);
  insert into r(step,got) values ('an older picture is ignored: false', public.sketch_picture(t, 1, 'iVBORw0KGgoAAAA', '{}')::text);
  begin perform public.sketch_picture(t, 9, '<svg>', '{}'); insert into r(step,got) values ('only a PNG', 'IT TOOK IT'); exception when others then insert into r(step,got) values ('only a PNG', sqlerrm); end;

  perform set_config('test.who', 'none', true);
  insert into r(step,got) select 'a stranger sees: 0', count(*)::text from public.task_sketches;
  begin perform public.sketch_save(t, '[]'); insert into r(step,got) values ('a stranger can''t save', 'IT COULD'); exception when others then insert into r(step,got) values ('a stranger can''t save', sqlerrm); end;
  begin update public.task_sketches set items = 0; insert into r(step,got) values ('no direct writes', 'IT COULD'); exception when others then insert into r(step,got) values ('no direct writes', sqlerrm); end;
end $$;
reset role;
do $$ declare x text; begin select string_agg(step||' => '||coalesce(got,'NULL'), E'\n' order by n) into x from r; raise exception E'RESULTS\n%', x; end $$;
rollback;
