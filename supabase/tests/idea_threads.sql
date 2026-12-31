-- Threads between ideas, and Claude's edits. Always rolls back, raises the results.
--
--   npx supabase db query --remote --yes -f supabase/tests/idea_threads.sql
begin;
create temp table r(n serial, step text, got text) on commit drop; grant all on r to anon; grant all on sequence r_n_seq to anon;
insert into public.ideas(id, description) select ('0000000' || n || '-0000-4000-8000-000000000000')::uuid, 'thread test ' || n from generate_series(1, 6) n;
create function pg_temp.parent(n int) returns text language sql as $$ select coalesce(left(parent_id::text, 8), 'none') from public.ideas where id = ('0000000' || n || '-0000-4000-8000-000000000000')::uuid $$;
create function pg_temp.say(q text) returns text language plpgsql as $$ declare x text; begin execute q into x; return coalesce(x, 'ok'); exception when others then return sqlerrm; end $$;
create function pg_temp.token(good boolean) returns void language plpgsql security definer as $$ begin
  perform set_config('request.headers', jsonb_build_object('x-idea-edit-token', case when good then (select decrypted_secret from vault.decrypted_secrets where name = 'ideas_edit_token') else 'bad' end)::text, true); end $$;
do $$ begin
  update public.ideas set parent_id = '00000001-0000-4000-8000-000000000000' where description = 'thread test 2';
  update public.ideas set parent_id = '00000002-0000-4000-8000-000000000000' where description = 'thread test 3';
  insert into r(step, got) values ('a further idea on a further idea: 00000001', pg_temp.parent(3));
  insert into r(step, got) values ('no loop: already in this thread', pg_temp.say($q$update public.ideas set parent_id = '00000003-0000-4000-8000-000000000000' where description = 'thread test 1'$q$));
  update public.ideas set parent_id = '00000004-0000-4000-8000-000000000000' where description = 'thread test 1';
  insert into r(step, got) values ('the whole thread moves: 00000004 x3', concat_ws(' ', pg_temp.parent(1), pg_temp.parent(2), pg_temp.parent(3)));
end $$;
set local role anon;
do $$ declare j jsonb; begin
  insert into r(step, got) values ('no token: refused', pg_temp.say($q$select public.idea_edit('00000005', '{"title":"x"}')$q$));
  perform pg_temp.token(false);
  insert into r(step, got) values ('wrong token: refused', pg_temp.say($q$select public.idea_continue('00000005', 'x')$q$));
  insert into r(step, got) values ('the board key alone changes no words: denied', pg_temp.say($q$update public.ideas set description = 'x' where id = '00000005-0000-4000-8000-000000000000' returning id$q$));
  insert into r(step, got) values ('nor a thread: denied', pg_temp.say($q$update public.ideas set parent_id = null returning id$q$));
  perform pg_temp.token(true);
  j := public.idea_edit('00000005', '{"title":" Mine ","tags":["a"],"add_text":" more "}');
  insert into r(step, got) values ('edit: thread test 5 / Mine / both sides', j #>> '{before,description}' || ' / ' || (j #>> '{after,title}') || ' / ' || replace(j #>> '{after,description}', E'\n', '|'));
  j := public.idea_edit('00000005', '{"continues":"00000002"}');
  insert into r(step, got) values ('connect by short id lands on the first: 00000004', left(j #>> '{after,continues}', 8));
  j := public.idea_edit('00000005', '{"continues":null}');
  insert into r(step, got) values ('take out: null', coalesce(j #>> '{after,continues}', 'null'));
  j := public.idea_continue('00000006', ' a further one ');
  insert into r(step, got) values ('continue: 00000006 a further one', left(j ->> 'continues', 8) || ' ' || (j ->> 'description'));
  insert into r(step, got) values ('the same words again: already on the list', pg_temp.say($q$select public.idea_continue('00000006', 'a further one')$q$));
  insert into r(step, got) values ('edit to words that exist', pg_temp.say($q$select public.idea_edit('00000006', '{"description":"thread test 5\n\nmore"}')$q$));
  insert into r(step, got) values ('empty words', pg_temp.say($q$select public.idea_edit('00000006', '{"description":" "}')$q$));
  insert into r(step, got) values ('unknown id', pg_temp.say($q$select public.idea_edit('ffffffff', '{"title":"x"}')$q$));
  insert into r(step, got) values ('odd id', pg_temp.say($q$select public.idea_edit('%', '{"title":"x"}')$q$));
  insert into r(step, got) values ('status is not a field', pg_temp.say($q$select public.idea_edit('00000006', '{"status":"deleted"}')$q$));
end $$;
reset role;
insert into r(step, got) select 'his fields are fixed, and new words wait for the job: tags,title / t', array_to_string(array(select unnest(fixed) order by 1), ',') || ' / ' || (sorted_at is null) from public.ideas where title = 'Mine';
do $$ declare t text; begin select string_agg(step || '  →  ' || got, E'\n' order by n) into t from r; raise exception E'\n%', t; end $$;
rollback;
