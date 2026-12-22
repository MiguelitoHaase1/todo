-- "Good" and "Do it now" (c939bd05, 108d608b): who may do what. Always rolls back, raises the results.
--
--   npx supabase db query --remote --yes -f supabase/tests/task_asks.sql
begin;
delete from private.board_owner;
insert into private.board_owner values ('owner@test.dev');
insert into private.board_keys(name,key_sha256) values ('test', encode(sha256('k1'),'hex'));
insert into auth.users(id,email,instance_id,aud,role) values ('00000000-0000-4000-8000-000000000001','owner@test.dev','00000000-0000-0000-0000-000000000000','authenticated','authenticated'),('00000000-0000-4000-8000-000000000002','stranger@test.dev','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
insert into auth.identities(provider_id,user_id,identity_data,provider) values ('g1','00000000-0000-4000-8000-000000000001','{"sub":"g1","email":"owner@test.dev","email_verified":true}','google'),('g2','00000000-0000-4000-8000-000000000002','{"sub":"g2","email":"stranger@test.dev","email_verified":true}','google');
insert into public.tasks(id,title,priority,due_date) values ('00000000-0000-4000-8000-0000000000aa',E'Call\nAnna',2,'2030-01-01');
create temp table r(n serial, step text, got text) on commit drop; grant all on r to anon, authenticated; grant all on sequence r_n_seq to anon, authenticated;
create function pg_temp.try(label text, q text) returns void language plpgsql as $$
declare n int; begin execute q; get diagnostics n = row_count; insert into r(step,got) values (label, 'went through, rows '||n);
exception when others then insert into r(step,got) values (label, translate(sqlerrm, '"', '')); end $$;

set local role authenticated;
set local request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated"}';
select pg_temp.try('he sends: through', $q$select public.ask_pa('00000000-0000-4000-8000-0000000000f1','00000000-0000-4000-8000-0000000000aa',' Find the number ')$q$);
select pg_temp.try('twice: through, still one row', $q$select public.ask_pa('00000000-0000-4000-8000-0000000000f1','00000000-0000-4000-8000-0000000000aa','Find the number')$q$);
insert into r(step,got) select 'one row, his words first, title on one line', count(*)||' '||min(message) from public.task_asks;
-- Continue in #todo (34eaae94): the button names the channel, the router is skipped
select pg_temp.try('he pins a channel: through', $q$select public.ask_pa('00000000-0000-4000-8000-0000000000e1','00000000-0000-4000-8000-0000000000aa','Continue','#todo')$q$);
insert into r(step,got) select 'the pin is kept: todo', coalesce(channel,'NULL') from public.task_asks where id='00000000-0000-4000-8000-0000000000e1';
insert into r(step,got) select 'no pin, no channel: NULL', coalesce(channel,'NULL') from public.task_asks where id='00000000-0000-4000-8000-0000000000f1';
select pg_temp.try('a channel that is not a name: refused', $q$select public.ask_pa('00000000-0000-4000-8000-0000000000e2','00000000-0000-4000-8000-0000000000aa','x','pa; drop')$q$);
select pg_temp.try('empty: refused', $q$select public.ask_pa('00000000-0000-4000-8000-0000000000f2','00000000-0000-4000-8000-0000000000aa','  ')$q$);
select pg_temp.try('no such card: refused', $q$select public.ask_pa('00000000-0000-4000-8000-0000000000f3','00000000-0000-4000-8000-0000000000ab','x')$q$);
select pg_temp.try('he writes the table directly: refused', $q$insert into public.task_asks(id,task_id,words,message) values (gen_random_uuid(),'00000000-0000-4000-8000-0000000000aa','x','x')$q$);

set local request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000002","role":"authenticated"}';
select pg_temp.try('a stranger sends: refused', $q$select public.ask_pa('00000000-0000-4000-8000-0000000000f4','00000000-0000-4000-8000-0000000000aa','x')$q$);
insert into r(step,got) select 'a stranger sees 0', count(*)::text from public.task_asks;
-- a signed-in stranger who also holds the agents' key is still not him
set local request.headers='{"x-board-key":"k1"}';
select pg_temp.try('an agent with a login sends: refused', $q$select public.ask_pa('00000000-0000-4000-8000-0000000000f5','00000000-0000-4000-8000-0000000000aa','x')$q$);

reset role; set local role anon; set local request.jwt.claims='';
select pg_temp.try('an agent sends: refused', $q$select public.ask_pa('00000000-0000-4000-8000-0000000000f6','00000000-0000-4000-8000-0000000000aa','x')$q$);
select pg_temp.try('an agent makes a row: refused', $q$insert into public.task_asks(id,task_id,words,message) values (gen_random_uuid(),'00000000-0000-4000-8000-0000000000aa','x','x')$q$);
select pg_temp.try('an agent changes the words: refused', $q$update public.task_asks set message='x'$q$);
select pg_temp.try('the poller claims: 1', $q$update public.task_asks set claimed_at=now() where claimed_at is null$q$);
select pg_temp.try('a second poller: 0', $q$update public.task_asks set claimed_at=now() where claimed_at is null$q$);
select pg_temp.try('a link that is not Discord: refused', $q$update public.task_asks set link='https://example.com'$q$);

-- the working row ends with the change
do $$ declare t uuid := '00000000-0000-4000-8000-0000000000aa'; j jsonb; begin
  perform public.agent_log_work('PA','Looking it up',t); perform public.agent_log_work('Other','Busy',t);
  j := public.agent_act('PA','Added the number','You asked','{"description":"123"}',t);
  insert into r(step,got) select 'only the other one is still working: Other', string_agg(agent,',') from public.agent_actions where task_id=t and status='working';
  begin perform public.agent_good((j#>>'{row,id}')::uuid); insert into r(step,got) values ('an agent says good: refused','let in'); exception when others then insert into r(step,got) values ('an agent says good: refused',sqlerrm); end;
end $$;
set local request.headers='';
select pg_temp.try('without a key or login, claim: 0', $q$update public.task_asks set claimed_at=now()$q$);
insert into r(step,got) select 'without a key or login, sees 0', count(*)::text from public.task_asks;

reset role; set local role authenticated;
set local request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated"}';
do $$ declare t uuid := '00000000-0000-4000-8000-0000000000aa'; a uuid; j jsonb; begin
  select id into a from public.agent_actions where task_id=t and action='edit';
  j := public.agent_good(a);
  insert into r(step,got) values ('he says good: applied, good, seen', concat_ws(' ',j->>'status',(j->>'good_at') is not null,(j->>'seen_at') is not null,(j->>'card_seen_at') is not null));
  j := public.agent_good(a,false);
  insert into r(step,got) values ('and takes it back: f', ((j->>'good_at') is not null)::text);
  perform public.agent_good(a);
  insert into r(step,got) values ('agents hear it: 1 or more', public.agent_feedback()#>>'{record,edit,good}');
  j := public.agent_decide(a,'undo');
  insert into r(step,got) values ('undo after good still works: undone', j#>>'{row,status}');
  begin perform public.agent_good(a); exception when others then insert into r(step,got) values ('good on an undone one: refused',sqlerrm); end;
end $$;
reset role;
do $$ declare x text; begin select string_agg(step||' => '||coalesce(got,'NULL'), E'\n' order by n) into x from r where n > 0; /* the CLI cuts long output, raise the 0 to see the rest */ raise exception E'RESULTS (rolled back)\n%', x; end $$;
rollback;
