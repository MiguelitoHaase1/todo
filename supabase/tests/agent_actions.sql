-- Behaviour of the inbox functions. Runs on the real database inside a
-- transaction that always rolls back: the last statement raises the results.
-- Each line reads "what should happen => what happened".
--
--   npx supabase db query --remote --yes -f supabase/tests/agent_actions.sql
begin;
delete from private.board_owner; -- as before his first sign-in, so this runs without a key
create temp table r(n serial, step text, got text) on commit drop; grant all on r to anon; grant all on sequence r_n_seq to anon;
insert into public.tasks(id,title,priority,due_date,sort_order) values ('00000000-0000-4000-8000-0000000000aa','T',2,'2030-01-01',5);
set local role anon;
do $$
declare t uuid := '00000000-0000-4000-8000-0000000000aa'; j jsonb; x text; i int; ids uuid[]:='{}';
begin
  j := public.agent_act('t','Move T','because','{"due_date":"2030-01-05"}',t);
  insert into r(step,got) select 'move applied: done move 2030-01-05 null', concat_ws(' ',j->>'outcome',j#>>'{row,action}',due_date,coalesce(sort_order::text,'null')) from public.tasks where id=t;
  insert into r(step,got) select 'event: deferred 2030-01-01>2030-01-05 agent', concat_ws(' ',event_type,previous_value||'>'||new_value,source) from public.task_events where task_id=t;
  j := public.agent_decide((j#>>'{row,id}')::uuid,'undo','too late');
  insert into r(step,got) select 'undo: 2030-01-01 undone', due_date||' '||(j#>>'{row,status}') from public.tasks where id=t;
  j := public.agent_act('t','P','w','{"priority":0,"title":"T2"}',t);
  update public.tasks set priority=4 where id=t;
  j := public.agent_decide((j#>>'{row,id}')::uuid,'undo');
  insert into r(step,got) select 'undo keeps his priority: T 4 ["priority"]', title||' '||priority||' '||(j->>'kept_his_change') from public.tasks where id=t;
  j := public.agent_act('t','New','w','{"title":"N","due_date":"2030-02-02","priority":1}');
  insert into r(step,got) values ('add is a suggestion', concat_ws(' ',j->>'outcome','/',j->>'asked_because'));
  j := public.agent_decide((j#>>'{row,id}')::uuid,'accept');
  insert into r(step,got) select 'accepted: N 1 open agent', concat_ws(' ',title,priority,status,created_by) from public.tasks where id=(j#>>'{row,task_id}')::uuid;
  j := public.agent_decide((j#>>'{row,id}')::uuid,'undo');
  insert into r(step,got) select 'undo add: dropped', status from public.tasks where id=(j#>>'{row,task_id}')::uuid;
  for i in 6..7 loop j := public.agent_act('t','m','w',jsonb_build_object('due_date','2030-01-0'||i),t); perform public.agent_decide((j#>>'{row,id}')::uuid,'undo'); end loop;
  j := public.agent_act('t','m','w','{"due_date":"2030-01-08"}',t);
  insert into r(step,got) values ('after 3 undos it asks', concat_ws(' ',j->>'outcome','/',j->>'asked_because','noes',jsonb_array_length(j->'noes'),j#>>'{noes,2,feedback}'));
  perform public.agent_decide((j#>>'{row,id}')::uuid,'accept');
  for i in 10..11 loop j := public.agent_act('t','m','w',jsonb_build_object('due_date','2030-01-'||i),t); perform public.agent_decide((j#>>'{row,id}')::uuid,'accept'); end loop;
  j := public.agent_act('t','m','w','{"due_date":"2030-01-12"}',t);
  insert into r(step,got) values ('after 3 accepts it acts again: done', j->>'outcome');
  insert into r(step,got) select 'status done stamps', (public.agent_act('t','d','w','{"status":"done"}',t)->>'outcome');
  insert into r(step,got) select 'completed_at set', (completed_at is not null)::text from public.tasks where id=t;
  perform public.agent_log_work('t','writing',t,'[{"label":"a","url":"u"}]'); j := public.agent_log_work('t','ready now',t,'[]',true);
  insert into r(step,got) select 'one work row, ready, keeps link', count(*)||' '||min(status)||' '||(min(links::text)) from public.agent_actions where kind='work' and task_id=t;
  begin perform public.agent_act('t','x','w','{"created_by":"michael"}',t); exception when others then insert into r(step,got) values('bad field refused',sqlerrm); end;
  begin perform public.agent_act('t','x','w','{"status":"done"}',t); exception when others then insert into r(step,got) values('no-op refused',sqlerrm); end;
  insert into r(step,got) values ('feedback', (public.agent_feedback()->>'ask_first')||' '||(public.agent_feedback()->>'record'));
  -- from the review: order, side effects, accepted tasks
  insert into public.tasks(id,title,priority,due_date) values ('00000000-0000-4000-8000-0000000000bb','B',2,'2030-03-01');
  t := '00000000-0000-4000-8000-0000000000bb';
  ids := array[(public.agent_act('t','to the 3rd','w','{"due_date":"2030-03-03"}',t)#>>'{row,id}')::uuid,
               (public.agent_act('t','to the 5th','w','{"due_date":"2030-03-05"}',t)#>>'{row,id}')::uuid];
  begin perform public.agent_decide(ids[1],'undo'); exception when others then insert into r(step,got) values('older undo first is refused',sqlerrm); end;
  perform public.agent_decide(ids[2],'undo'); perform public.agent_decide(ids[1],'undo');
  insert into r(step,got) select 'newest first gets back to 2030-03-01', due_date::text from public.tasks where id=t;

  insert into public.tasks(id,title,priority,due_date,sort_order) values ('00000000-0000-4000-8000-0000000000cc','C',2,'2030-03-01',7);
  t := '00000000-0000-4000-8000-0000000000cc';
  j := public.agent_act('t','P','w','{"priority":1}',t); perform public.agent_decide((j#>>'{row,id}')::uuid,'undo');
  insert into r(step,got) select 'undo gives back his order: 2 7', priority||' '||sort_order from public.tasks where id=t;
  perform public.set_next_task(t);
  j := public.agent_act('t','D','w','{"status":"done"}',t); perform public.agent_decide((j#>>'{row,id}')::uuid,'undo');
  insert into r(step,got) select 'undo gives back next: open true null', status||' '||is_next||' '||coalesce(completed_at::text,'null') from public.tasks where id=t;
  update public.tasks set status='done' where id=t; update public.tasks set completed_at='2026-12-05 10:00+00' where id=t;
  j := public.agent_act('t','R','w','{"status":"open"}',t); perform public.agent_decide((j#>>'{row,id}')::uuid,'undo');
  insert into r(step,got) select 'undo gives back when it was done: done 2026-12-05', status||' '||completed_at::date from public.tasks where id=t;

  j := public.agent_act('t','New','w','{"title":"N2"}'); j := public.agent_decide((j#>>'{row,id}')::uuid,'accept');
  update public.tasks set status='done' where id=(j#>>'{row,task_id}')::uuid;
  j := public.agent_decide((j#>>'{row,id}')::uuid,'undo');
  insert into r(step,got) select 'undo add leaves a finished task: done ["status"]', status||' '||(j->>'kept_his_change') from public.tasks where id=(j#>>'{row,task_id}')::uuid;
  begin perform public.set_next_task(gen_random_uuid()); exception when others then insert into r(step,got) values('next on a missing card is refused',sqlerrm); end;
  -- plain edits by an agent's tools (e1df4fa4)
  insert into public.tasks(id,title,priority,description) values ('00000000-0000-4000-8000-0000000000dd','D',2,'Mine.');
  t := '00000000-0000-4000-8000-0000000000dd';
  update public.tasks set description = E'Mine.\nOne' where id=t;
  insert into public.task_events(task_id,event_type,previous_value,new_value,source) values (t,'description_changed','Mine.',E'Mine.\nOne','cli');
  update public.tasks set description = E'Mine.\nOne\nTwo' where id=t;
  insert into public.task_events(task_id,event_type,previous_value,new_value,source) values (t,'description_changed',E'Mine.\nOne',E'Mine.\nOne\nTwo','cli');
  insert into public.task_events(task_id,event_type,previous_value,new_value,source) values (t,'description_changed','x','y','pwa');
  insert into r(step,got) select 'two edits, one row: 1 Added to the description', count(*)||' '||min(title) from public.agent_actions where task_id=t;
  select public.agent_decide(id,'undo') into j from public.agent_actions where task_id=t;
  insert into r(step,got) select 'undo gives back his text: Mine.', description from public.tasks where id=t;
  insert into public.task_events(task_id,event_type,previous_value,new_value,source) values (t,'description_changed','Mine.','Other','mcp');
  insert into r(step,got) select 'an edit after an undo is a new row: An agent, Changed the description', agent||', '||title from public.agent_actions where task_id=t and status='applied';
  update public.tasks set status='done' where id=t;
  insert into public.task_events(task_id,event_type,previous_value,new_value,source) values (t,'description_changed','Other','Z','cli');
  insert into r(step,got) select 'a closed task makes no news: 2', count(*)::text from public.agent_actions where task_id=t;
end $$;
reset role;
do $$ declare x text; begin select string_agg(step||' => '||coalesce(got,'NULL'), E'\n' order by n desc) into x from r; raise exception E'RESULTS\n%', x; end $$;
rollback;
