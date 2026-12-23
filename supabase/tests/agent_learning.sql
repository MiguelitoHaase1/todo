-- "Not quite" and what agents get handed (c3e49aae). Runs on the real database
-- inside a transaction that always rolls back: the last statement raises the
-- results. Each line reads "what should happen => what happened".
--
--   npx supabase db query --remote --yes -f supabase/tests/agent_learning.sql
begin;
delete from private.board_owner; -- as before his first sign-in, so this runs without a key
update public.agent_actions set feedback = null, not_quite_at = null, good_at = null, status = case when status in ('undone', 'rejected') then 'applied' else status end;
delete from public.agent_lessons;
create temp table r(n serial, step text, got text) on commit drop; grant all on r to anon; grant all on sequence r_n_seq to anon;
insert into public.tasks(id,title,priority) values ('00000000-0000-4000-8000-0000000000aa','A',2), ('00000000-0000-4000-8000-0000000000bb','B',2);
set local role anon;
do $$
declare
  t uuid := '00000000-0000-4000-8000-0000000000aa'; o uuid := '00000000-0000-4000-8000-0000000000bb';
  j jsonb; w uuid; e uuid; d uuid;
begin
  w := (public.agent_log_work('#x','Draft',t,'[]',true) ->> 'id')::uuid;
  j := public.agent_not_quite(w);
  insert into r(step,got) values ('one tap is enough: true null null', concat_ws(' ', (j->>'not_quite_at') is not null, coalesce(j->>'not_quite','null'), coalesce(j->>'feedback','null')));
  j := public.agent_not_quite(w, 'too long');
  j := public.agent_not_quite(w, null, 'One page is plenty');
  insert into r(step,got) values ('the words keep the reason: too long / One page is plenty', concat_ws(' / ', j->>'not_quite', j->>'feedback'));
  insert into r(step,got) values ('and count as seen: true true', concat_ws(' ', (j->>'seen_at') is not null, (j->>'card_seen_at') is not null));
  begin perform public.agent_not_quite(w, 'ugly'); exception when others then insert into r(step,got) values ('an unknown reason is refused', sqlerrm); end;
  j := public.agent_good(w);
  insert into r(step,got) values ('Used it takes Not quite away: true null null', concat_ws(' ', (j->>'good_at') is not null, coalesce(j->>'not_quite_at','null'), coalesce(j->>'not_quite','null')));
  j := public.agent_not_quite(w, 'too long');
  insert into r(step,got) values ('and the other way round: null true', concat_ws(' ', coalesce(j->>'good_at','null'), (j->>'not_quite_at') is not null));

  e := (public.agent_act('#y','Edit B','w','{"description":"x"}',o) #>> '{row,id}')::uuid;
  perform public.agent_not_quite(e, 'wrong idea');
  insert into r(step,got) select 'a card gets its own answers first: Draft, Edit B', string_agg(x->>'result', ', ') from jsonb_array_elements(public.agent_learned(t) -> 'his_answers') x;
  insert into r(step,got) select 'else the same agent first: Edit B, Draft', string_agg(x->>'result', ', ') from jsonb_array_elements(public.agent_learned(null, '#y') -> 'his_answers') x;
  insert into r(step,got) select 'says what he answered: not quite: too long true', concat_ws(' ', x->>'he_said', x->>'on_this_card') from jsonb_array_elements(public.agent_learned(t) -> 'his_answers') x limit 1;
  insert into r(step,got) select 'the inbox has it among the noes: 2', jsonb_array_length(public.agent_feedback() -> 'noes')::text;
  insert into r(step,got) select 'the record counts work: 1 not quite', (public.agent_feedback() #>> '{record,work,not_quite}') || ' not quite';

  j := public.agent_not_quite(w, null, null, false);
  insert into r(step,got) values ('put it back: null null', concat_ws(' ', coalesce(j->>'not_quite_at','null'), coalesce(j->>'not_quite','null')));
  perform public.agent_good(w);
  insert into r(step,got) select 'Used it with words still counts, his words are in it: Draft, Edit B', string_agg(x->>'result', ', ') from jsonb_array_elements(public.agent_learned(t) -> 'his_answers') x;

  update public.agent_actions set feedback = null where id = w;
  insert into r(step,got) select 'a plain Used it is not in the way: Edit B', string_agg(x->>'result', ', ') from jsonb_array_elements(public.agent_learned(t) -> 'his_answers') x;

  insert into public.agent_lessons(scope,lesson,evidence,status) values ('board','Short','e','new'),('brew','Brew only','e','new'),('board','Gone','e','dropped');
  insert into r(step,got) select 'lessons: only the board''s, never a dropped one: ["Short"]', (public.agent_learned(t) -> 'lessons')::text;

  d := (public.agent_log_work('#x','Busy',o) ->> 'id')::uuid;
  begin perform public.agent_not_quite(d); exception when others then insert into r(step,got) values ('not on work in progress', sqlerrm); end;
end $$;
reset role;
insert into private.board_keys(name, key_sha256) values ('test', encode(sha256('k'), 'hex'));
select set_config('request.headers', '{"x-board-key":"k"}', true);
set local role anon;
do $$ begin
  perform public.agent_not_quite((select id from public.agent_actions where title = 'Draft' and agent = '#x'));
exception when others then insert into r(step,got) values ('an agent can''t judge', sqlerrm); end $$;
reset role;
do $$ declare x text; begin select string_agg(step||' => '||coalesce(got,'NULL'), E'\n' order by n desc) into x from r; raise exception E'RESULTS\n%', x; end $$;
rollback;
