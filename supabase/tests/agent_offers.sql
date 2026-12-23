-- Offers, and a kind of job that earns the right to just happen (f82141de). Always rolls back, raises the results.
--
--   npx supabase db query --remote --yes -f supabase/tests/agent_offers.sql
begin;
delete from private.board_owner;
insert into private.board_owner values ('owner@test.dev');
insert into private.board_keys(name,key_sha256) values ('test', encode(sha256('k1'),'hex'));
insert into auth.users(id,email,instance_id,aud,role) values ('00000000-0000-4000-8000-000000000001','owner@test.dev','00000000-0000-0000-0000-000000000000','authenticated','authenticated');
insert into auth.identities(provider_id,user_id,identity_data,provider) values ('g1','00000000-0000-4000-8000-000000000001','{"sub":"g1","email":"owner@test.dev","email_verified":true}','google');
update public.agent_actions set job = null;
delete from public.agent_actions where action = 'offer';
insert into public.tasks(id,title,priority) select ('00000000-0000-4000-8000-0000000000'||n)::uuid, 'T'||n, 2 from generate_series(10,30) n;
create temp table r(n serial, step text, got text) on commit drop; grant all on r to anon, authenticated; grant all on sequence r_n_seq to anon, authenticated;
create function pg_temp.me(who text) returns void language plpgsql as $$ begin
  perform set_config('request.headers', case who when 'agent' then '{"x-board-key":"k1"}' else '' end, true);
  perform set_config('request.jwt.claims', case who when 'agent' then '' else '{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated"}' end, true); end $$;
create function pg_temp.offer(n int, job text, sched boolean default false) returns jsonb language plpgsql as $$ begin
  perform pg_temp.me('agent'); return public.agent_offer('#x','Offer '||n,'w',('00000000-0000-4000-8000-0000000000'||n)::uuid,job,sched);
exception when others then return jsonb_build_object('outcome', sqlerrm); end $$;
create function pg_temp.say(j jsonb, yes boolean) returns text language plpgsql as $$ begin
  perform pg_temp.me('him'); perform public.agent_answer_offer((j#>>'{row,id}')::uuid, yes); return 'ok';
exception when others then return sqlerrm; end $$;
set local role authenticated;
do $$
declare j jsonb; k jsonb; i int; x text;
begin
  j := pg_temp.offer(10,'draft');
  insert into r(step,got) values ('first time: waiting for Michael', j->>'outcome');
  insert into r(step,got) values ('one per card', pg_temp.offer(10,'plan')->>'outcome');
  k := pg_temp.offer(11,'draft');
  insert into r(step,got) values ('its own offer waits, so the evening run waits too', pg_temp.offer(10,'draft',true)->>'outcome');
  perform pg_temp.me('him');
  begin perform public.agent_decide((j#>>'{row,id}')::uuid,'accept'); insert into r(step,got) values ('an old board can''t accept without sending','LET IN'); exception when others then insert into r(step,got) values ('an old board can''t accept without sending',sqlerrm); end;
  insert into r(step,got) values ('two at most', pg_temp.offer(12,'draft')->>'outcome');
  perform pg_temp.me('agent');
  begin perform public.agent_answer_offer((j#>>'{row,id}')::uuid, true); insert into r(step,got) values ('an agent answers: refused','LET IN'); exception when others then insert into r(step,got) values ('an agent answers: refused',sqlerrm); end;
  insert into r(step,got) values ('he says yes: ok', pg_temp.say(j,true));
  insert into r(step,got) select 'and it is sent to x, in the same thread', channel||' / '||words||' / '||(thread = (j#>>'{row,thread}')) from public.task_asks where task_id = (j#>>'{row,task_id}')::uuid;
  insert into r(step,got) values ('he says no: ok', pg_temp.say(k,false));
  insert into r(step,got) select 'a no sends nothing: 0', count(*)::text from public.task_asks where task_id = (k#>>'{row,task_id}')::uuid;
  insert into r(step,got) values ('not again on that card', pg_temp.offer(11,'draft',true)->>'outcome');
  for i in 13..15 loop perform pg_temp.say(pg_temp.offer(i,'draft'),true); end loop;
  insert into r(step,got) values ('four yeses is not enough: waiting', pg_temp.offer(16,'draft')->>'outcome');
  perform pg_temp.say(jsonb_build_object('row',jsonb_build_object('id',(select id from public.agent_actions where title='Offer 16'))),true);
  j := pg_temp.offer(17,'draft');
  insert into r(step,got) values ('after five it may: go ahead working draft', concat_ws(' ',j->>'outcome',j#>>'{row,status}',j#>>'{row,job}'));
  perform public.agent_act('#x','Added','w','{"description":"x"}',(j#>>'{row,task_id}')::uuid);
  perform public.agent_log_work('#x','Ready 17',(j#>>'{row,task_id}')::uuid,'[]',true);
  insert into r(step,got) select 'the label survives a change on the card: ready draft', status||' '||job from public.agent_actions where id=(j#>>'{row,id}')::uuid;
  perform public.agent_log_work('#x','He asked',('00000000-0000-4000-8000-000000000028')::uuid);
  insert into r(step,got) values ('not on top of what he asked for', pg_temp.offer(28,'draft')->>'outcome');
  insert into r(step,got) values ('another kind still asks: waiting', pg_temp.offer(18,'research')->>'outcome');
  insert into r(step,got) values ('the evening run may start without: go ahead', pg_temp.offer(19,'plan',true)->>'outcome');
  -- three results he didn't want
  for i in 20..22 loop
    j := pg_temp.offer(i,'draft'); perform public.agent_log_work('#x','Ready '||i,(j#>>'{row,task_id}')::uuid,'[]',true);
    perform pg_temp.me('him'); perform public.agent_not_quite((j#>>'{row,id}')::uuid, case i when 20 then 'too long' else 'wrong idea' end);
  end loop;
  insert into r(step,got) select 'too long is not a no: 5 2 true', concat_ws(' ',yeses,recent_noes,may_start) from public.agent_jobs() where job='draft';
  j := pg_temp.offer(23,'draft'); perform public.agent_log_work('#x','Ready 23',(j#>>'{row,task_id}')::uuid,'[]',true);
  perform pg_temp.me('him'); perform public.agent_not_quite((j#>>'{row,id}')::uuid,'should have asked me');
  insert into r(step,got) values ('three noes and it asks again: waiting', pg_temp.offer(24,'draft')->>'outcome');
  insert into r(step,got) values ('the evening run too: not go ahead', pg_temp.offer(25,'draft',true)->>'outcome');
  insert into r(step,got) values ('sending is no kind of job', pg_temp.offer(26,'send mail')->>'outcome');
  perform pg_temp.me('him'); update public.agent_actions set status='rejected', decided_at=now()-interval '99 days', job='check' where action='offer' and status='pending';
  j := pg_temp.offer(29,'comparison'); perform pg_temp.say(j,true);
  insert into r(step,got) select 'a yes: 1 0', yeses||' '||recent_noes from public.agent_jobs() where job='comparison';
  perform pg_temp.me('agent'); k := public.agent_log_work('#x','Compared',(j#>>'{row,task_id}')::uuid,'[]',true);
  perform pg_temp.me('him'); perform public.agent_not_quite((k->>'id')::uuid,'wrong idea');
  insert into r(step,got) select 'whose result was the wrong idea is a no: 0 1', yeses||' '||recent_noes from public.agent_jobs() where job='comparison';
  perform pg_temp.me('agent'); update public.tasks set status='done' where title='T27';
  insert into r(step,got) values ('a closed card', pg_temp.offer(27,'plan')->>'outcome');
end $$;
reset role;
do $$ declare x text; begin select string_agg(step||' => '||coalesce(got,'NULL'), E'\n' order by n desc) into x from r; raise exception E'RESULTS\n%', x; end $$;
rollback;
