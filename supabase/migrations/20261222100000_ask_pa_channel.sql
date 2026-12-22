-- "Continue in #todo" on a card (34eaae94), 2026-12-22.
--
-- Michael: "with a click of a button … go to the right Discord session. With that
-- context let's get to work." The board already sends a card's job to Discord and
-- a router picks the channel. A Continue button knows the channel already: the
-- one whose agent worked on the card. ask_pa() now takes it, and the poller on
-- the Mac mini posts there without asking the router.
--
-- The old three-argument ask_pa() goes, so a call with three named arguments has
-- one function to land on. The new one does the same when p_channel is left out.

drop function if exists public.ask_pa(uuid, uuid, text);

create or replace function public.ask_pa(p_id uuid, p_task_id uuid, p_words text, p_channel text default null) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_words text := trim(coalesce(p_words, ''));
  v_channel text := nullif(lower(trim(both '# ' from coalesce(p_channel, ''))), '');
  v_title text;
  v_ask public.task_asks;
begin
  if public.board_access() is distinct from 'owner' then
    raise exception 'only Michael can send this' using errcode = 'insufficient_privilege';
  end if;
  if v_words = '' then raise exception 'write what should be done'; end if;
  if length(v_words) > 1500 then raise exception 'that is too long, 1500 characters is the most'; end if;
  if v_channel is not null and v_channel !~ '^[a-z0-9-]{1,40}$' then raise exception 'that is not a channel name'; end if;
  select left(regexp_replace(title, '\s+', ' ', 'g'), 160) into v_title from public.tasks where id = p_task_id;
  if not found then raise exception 'that card is gone'; end if;

  -- His words first. The PA's instructions look for this last line.
  insert into public.task_asks (id, task_id, words, message, channel)
  values (p_id, p_task_id, v_words,
          v_words || E'\n\n(Do it now, from the to-do board. Card ' || p_task_id || ': ' || v_title || ')',
          v_channel)
  on conflict (id) do nothing;
  select * into v_ask from public.task_asks where id = p_id;
  return to_jsonb(v_ask);
end;
$$;
revoke all on function public.ask_pa(uuid, uuid, text, text) from public, anon;
grant execute on function public.ask_pa(uuid, uuid, text, text) to authenticated;

notify pgrst, 'reload schema';
