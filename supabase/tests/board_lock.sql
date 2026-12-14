-- Who gets past the lock. Same trick: always rolls back, raises the results.
-- Deletes the real owner inside the transaction, so it works after he signed in.
--
--   npx supabase db query --remote --yes -f supabase/tests/board_lock.sql
begin;
delete from private.board_owner;
insert into private.board_owner values ('owner@test.dev');
insert into private.board_keys(name,key_sha256) values ('test', encode(sha256('k1'),'hex'));
create temp table r(step text, got text) on commit drop; grant all on r to anon, authenticated;
set local role anon;
insert into r select '1 before any sign-in: open', public.board_access()||' '||(select count(*)>0 from public.tasks);
reset role;
insert into auth.users(id,email,instance_id,aud,role) values ('00000000-0000-4000-8000-000000000001','owner@test.dev','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),('00000000-0000-4000-8000-000000000002','stranger@test.dev','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
insert into auth.identities(provider_id,user_id,identity_data,provider) values ('g2','00000000-0000-4000-8000-000000000002','{"sub":"g2","email":"stranger@test.dev","email_verified":true}','google');
set local role anon;
insert into r select '2 a stranger signing in does not close it', public.board_access();
reset role;
insert into auth.identities(provider_id,user_id,identity_data,provider) values ('g1','00000000-0000-4000-8000-000000000001','{"sub":"g1","email":"Owner@test.dev","email_verified":true}','google');
set local role anon;
insert into r select '3 anon after: none, 0 tasks', public.board_access()||' '||(select count(*) from public.tasks)||' '||(select count(*) from public.oauth_clients);
set local request.headers='{"x-board-key":"k1"}';
insert into r select '4 agent key: agent, true', public.board_access()||' '||(select count(*)>0 from public.tasks)||' '||(select count(*)>0 from public.oauth_clients);
set local request.headers='{"x-board-key":"wrong"}';
do $$ begin perform public.board_access(); insert into r values ('5 wrong key is refused out loud', 'let in'); exception when insufficient_privilege then insert into r values ('5 wrong key is refused out loud', sqlerrm); end $$;
set local request.headers='';
reset role; set local role authenticated;
set local request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated"}';
insert into r select '6 owner: owner, true, oauth 0', public.board_access()||' '||(select count(*)>0 from public.tasks)||' '||(select count(*) from public.oauth_clients);
set local request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000002","role":"authenticated"}';
insert into r select '7 stranger: none, 0', public.board_access()||' '||(select count(*) from public.tasks);
with u as (update public.tasks set priority=priority returning 1) insert into r select '8 stranger updates 0 rows', count(*)::text from u;
reset role;
do $$ declare x text; begin select string_agg(step||' => '||got, E'\n' order by step) into x from r; raise exception E'RESULTS (rolled back)\n%', x; end $$;
rollback;
