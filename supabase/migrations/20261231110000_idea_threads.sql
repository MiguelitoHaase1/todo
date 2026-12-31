-- Threads between ideas, and editing one from Claude, 2026-12-31.
--
-- Michael: "make threads in each idea so that you know that things are related and you know that this is a further
-- idea and an existing one", and "edit individual ideas, also within Claude AI".
--
-- A thread is flat: every further idea points at the first one. So there are no loops and no trees to draw.

alter table public.ideas add column parent_id uuid references public.ideas(id) on delete set null;
create index ideas_parent on public.ideas (parent_id) where parent_id is not null;

-- Pointing at a further idea means its thread, so it lands on the first one.
create or replace function public.ideas_thread() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_first uuid;
begin
  if new.parent_id is null then return new; end if;
  select coalesce(parent_id, id) into v_first from public.ideas where id = new.parent_id;
  if not found then raise exception 'the idea it should continue is not there'; end if;
  if v_first = new.id then raise exception 'that idea is already in this thread'; end if;
  new.parent_id := v_first;
  return new;
end $$;

-- The first idea of a thread now continues another one: its further ideas come along.
create or replace function public.ideas_thread_moves() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.ideas set parent_id = new.parent_id where parent_id = new.id;
  return null;
end $$;
revoke all on function public.ideas_thread(), public.ideas_thread_moves() from public, anon, authenticated;
create trigger ideas_thread before insert or update of parent_id on public.ideas for each row execute function public.ideas_thread();
create trigger ideas_thread_moves after update of parent_id on public.ideas for each row when (new.parent_id is not null) execute function public.ideas_thread_moves();

-- In the app only he does this. The daily job gets no grant.
grant insert (parent_id), update (parent_id) on public.ideas to authenticated;

-- Claude's own key to his words. Not the phone's token, which only adds, and not the board key, which the daily job
-- holds and which must never change his words. Only the todo connector has this one.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'ideas_edit_token') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'ideas_edit_token');
  end if;
end $$;

create or replace function private.ideas_edit_check() returns void
language plpgsql stable security definer set search_path = '' as $$
declare v_token text := nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-idea-edit-token';
begin
  if v_token is null or not exists (
    select 1 from vault.decrypted_secrets where name = 'ideas_edit_token' and decrypted_secret = v_token
  ) then raise exception 'wrong edit token' using errcode = 'insufficient_privilege'; end if;
end $$;

-- A whole id, or the first letters of one, as Claude tends to write it.
create or replace function private.idea_named(p_idea text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v_ids uuid[];
begin
  if coalesce(p_idea, '') !~* '^[0-9a-f-]{6,36}$' then raise exception 'that is not an idea id'; end if;
  select array_agg(id) into v_ids from public.ideas where status = 'active' and id::text like lower(p_idea) || '%';
  if v_ids is null then raise exception 'no idea on the list has that id'; end if;
  if cardinality(v_ids) > 1 then raise exception 'more than one idea starts with that id, use the whole id'; end if;
  return v_ids[1];
end $$;
revoke all on function private.ideas_edit_check(), private.idea_named(text) from public, anon, authenticated;

create or replace function private.idea_shown(p_idea uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', id, 'description', description, 'title', title, 'theme', theme, 'tags', tags, 'maturity', maturity, 'continues', parent_id)
  from public.ideas where id = p_idea;
$$;
revoke all on function private.idea_shown(uuid) from public, anon, authenticated;

-- Changes what p_change names, and nothing else. What he set through Claude is his, so the job leaves it alone (`fixed`).
create or replace function public.idea_edit(p_idea text, p_change jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_before jsonb; v public.ideas; v_key text;
begin
  perform private.ideas_edit_check();
  v_id := private.idea_named(p_idea);
  select * into v from public.ideas where id = v_id and status = 'active' for update;
  if not found then raise exception 'that idea is not on the list any more'; end if;
  v_before := private.idea_shown(v_id);

  for v_key in select jsonb_object_keys(p_change) loop
    if v_key not in ('description', 'add_text', 'title', 'theme', 'tags', 'maturity', 'continues') then raise exception 'an idea has no field %', v_key; end if;
  end loop;
  if p_change ? 'description' and p_change ? 'add_text' then raise exception 'send new words or words to add, not both'; end if;
  if p_change ? 'description' then v.description := btrim(p_change ->> 'description', E' \t\r\n'); end if;
  if p_change ? 'add_text' then
    if btrim(coalesce(p_change ->> 'add_text', ''), E' \t\r\n') = '' then raise exception 'there are no words to add'; end if;
    v.description := v.description || E'\n\n' || btrim(p_change ->> 'add_text', E' \t\r\n');
  end if;
  if coalesce(v.description, '') = '' then raise exception 'an idea needs words'; end if;
  if length(v.description) > 20000 then raise exception 'too long: an idea holds 20000 characters'; end if;
  if p_change ? 'title' then v.title := nullif(btrim(p_change ->> 'title'), ''); end if;
  if p_change ? 'theme' then v.theme := nullif(btrim(p_change ->> 'theme'), ''); end if;
  if p_change ? 'tags' then v.tags := array(select jsonb_array_elements_text(p_change -> 'tags')); end if;
  if p_change ? 'maturity' then v.maturity := p_change ->> 'maturity'; end if;
  if p_change ? 'continues' then
    v.parent_id := case when p_change ->> 'continues' is null then null else private.idea_named(p_change ->> 'continues') end;
  end if;

  update public.ideas set description = v.description, title = v.title, theme = v.theme, tags = v.tags, maturity = v.maturity, parent_id = v.parent_id,
    fixed = array(select distinct f from unnest(v.fixed || array(select k from jsonb_object_keys(p_change) k where k in ('title', 'theme', 'tags', 'maturity'))) f)
  where id = v_id;
  return jsonb_build_object('before', v_before, 'after', private.idea_shown(v_id));
exception when unique_violation then raise exception 'another idea has these exact words';
end $$;

-- A further idea on one he has.
create or replace function public.idea_continue(p_idea text, p_text text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_text text := btrim(coalesce(p_text, ''), E' \t\r\n');
begin
  perform private.ideas_edit_check();
  if v_text = '' then raise exception 'an idea needs words'; end if;
  if length(v_text) > 20000 then raise exception 'too long: an idea holds 20000 characters'; end if;
  insert into public.ideas (description, source, parent_id) values (v_text, 'claude', private.idea_named(p_idea)) returning id into v_id;
  return private.idea_shown(v_id);
exception when unique_violation then raise exception 'an idea with these exact words is already on the list';
end $$;
revoke all on function public.idea_edit(text, jsonb), public.idea_continue(text, text) from public, authenticated;
grant execute on function public.idea_edit(text, jsonb), public.idea_continue(text, text) to anon;

notify pgrst, 'reload schema';
