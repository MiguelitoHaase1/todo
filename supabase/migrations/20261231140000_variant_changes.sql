-- "Change this app": requests from a variant of Plant Jammer to the factory on the Mac mini, 2026-12-31.
--
-- Michael: "straight in the app, say what I want to have changed and then it actually goes to my Claude and changes it right
-- away", and "make sure it's safe so that no one else can go and actually do prompting from there".
--
-- Nobody reads or writes the table directly. Two secrets, both in Vault, for two sides that can't do each other's job:
--   variant_web_token      the variant's own server, after it checked the Google sign-in: ask and look
--   variant_factory_token  the Mac mini: take the next one and say how it went. It can't ask for anything

create table public.variant_changes (
  id          uuid primary key,                       -- made by the page, so the same request sent twice is one row
  variant     text not null check (variant ~ '^[a-z0-9-]{1,40}$'),
  kind        text not null default 'change' check (kind in ('change', 'undo')),
  text        text not null check (length(text) between 1 and 2000),
  about       jsonb not null default '{}' check (length(about::text) < 4000),
  undoes      uuid references public.variant_changes(id),
  status      text not null default 'queued' check (status in ('queued', 'working', 'testing', 'live', 'failed', 'undone')),
  note        text not null default '' check (length(note) <= 600),
  tries       int not null default 0,
  created_at  timestamptz not null default now(),
  beat_at     timestamptz,                            -- the factory's sign of life
  not_before  timestamptz,
  finished_at timestamptz
);
create index variant_changes_line on public.variant_changes (variant, created_at desc);
alter table public.variant_changes enable row level security;
revoke all on public.variant_changes from public, anon, authenticated;

do $$
declare n text;
begin
  foreach n in array array['variant_web_token', 'variant_factory_token'] loop
    if not exists (select 1 from vault.secrets where name = n) then perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), n); end if;
  end loop;
end $$;

create or replace function private.variant_check(p_secret text) returns void
language plpgsql stable security definer set search_path = '' as $$
declare v_token text := nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-variant-token';
begin
  if v_token is null or not exists (select 1 from vault.decrypted_secrets where name = p_secret and decrypted_secret = v_token) then
    raise exception 'wrong token' using errcode = 'insufficient_privilege';
  end if;
end $$;

-- The newest live change that isn't undone: the only one that can be.
create or replace function private.variant_last(p_variant text) returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.variant_changes where variant = p_variant and kind = 'change' and status = 'live' order by finished_at desc limit 1;
$$;
revoke all on function private.variant_check(text), private.variant_last(text) from public, anon, authenticated;

create or replace function public.variant_ask(p_variant text, p_id uuid, p_text text, p_about jsonb default '{}', p_undoes uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_text text := btrim(coalesce(p_text, ''), E' \t\r\n');
begin
  perform private.variant_check('variant_web_token');
  perform pg_advisory_xact_lock(hashtext('variant_ask ' || p_variant));
  if exists (select 1 from public.variant_changes where id = p_id and variant = p_variant) then return jsonb_build_object('id', p_id); end if;
  if (select count(*) from public.variant_changes where variant = p_variant and status in ('queued', 'working', 'testing')) >= 5 then raise exception 'Five changes are waiting already. Let those finish first.'; end if;
  if (select count(*) from public.variant_changes where variant = p_variant and created_at > now() - interval '24 hours') >= 40 then raise exception 'That is enough for one day. Try again tomorrow.'; end if;
  if p_undoes is not null then
    if p_undoes is distinct from private.variant_last(p_variant) then raise exception 'Only the newest change can be undone.'; end if;
    if exists (select 1 from public.variant_changes where variant = p_variant and status in ('queued', 'working', 'testing')) then raise exception 'Wait until the change on its way is done.'; end if;
    select text into v_text from public.variant_changes where id = p_undoes;
  end if;
  if v_text = '' then raise exception 'Say what should change.'; end if;
  if length(v_text) > 2000 then raise exception 'That is too long. 2000 characters is the most.'; end if;
  insert into public.variant_changes (id, variant, kind, text, about, undoes) values (p_id, p_variant, case when p_undoes is null then 'change' else 'undo' end, v_text, coalesce(p_about, '{}'), p_undoes);
  return jsonb_build_object('id', p_id);
end $$;

create or replace function public.variant_look(p_variant text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.variant_check('variant_web_token');
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'text', text, 'status', status, 'note', note, 'undoable', id is not distinct from private.variant_last(p_variant)) order by created_at desc)
    from (select * from public.variant_changes where variant = p_variant order by created_at desc limit 12) c), '[]');
end $$;

-- The oldest that waits. One at a time. One that lost its factory (no sign of life for ten minutes) is handed out again, three times at most.
create or replace function public.variant_next(p_variant text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v public.variant_changes;
begin
  perform private.variant_check('variant_factory_token');
  perform pg_advisory_xact_lock(hashtext('variant_next ' || p_variant));
  update public.variant_changes set status = 'failed', note = 'It stopped halfway three times. Say it in another way, or ask in #improve-plantjammer.', finished_at = now()
    where variant = p_variant and status in ('working', 'testing') and beat_at < now() - interval '10 minutes' and tries >= 3;
  if exists (select 1 from public.variant_changes where variant = p_variant and status in ('working', 'testing') and beat_at >= now() - interval '10 minutes') then return null; end if;
  select * into v from public.variant_changes where variant = p_variant and status in ('queued', 'working', 'testing') order by created_at limit 1 for update;
  if not found or v.not_before > now() then return null; end if;
  update public.variant_changes set status = 'working', tries = tries + 1, beat_at = now(), note = '' where id = v.id returning * into v;
  return jsonb_build_object('id', v.id, 'kind', v.kind, 'text', v.text, 'about', v.about, 'undoes', v.undoes, 'tries', v.tries, 'created_at', v.created_at);
end $$;

-- status null: only a sign of life. 'queued' with p_wait: back in line, and not a try.
create or replace function public.variant_tell(p_id uuid, p_status text default null, p_note text default null, p_wait int default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.variant_changes;
begin
  perform private.variant_check('variant_factory_token');
  update public.variant_changes set beat_at = now(), status = coalesce(p_status, status), note = coalesce(left(p_note, 600), note),
    tries = case when p_status = 'queued' then greatest(tries - 1, 0) else tries end,
    not_before = case when p_status = 'queued' then now() + make_interval(secs => coalesce(p_wait, 60)) else not_before end,
    finished_at = case when p_status in ('live', 'failed') then now() else finished_at end
  where id = p_id and status in ('working', 'testing') returning * into v;
  if not found then raise exception 'that change is not being worked on'; end if;
  if p_status = 'live' and v.kind = 'undo' then update public.variant_changes set status = 'undone' where id = v.undoes; end if;
end $$;

revoke all on function public.variant_ask(text, uuid, text, jsonb, uuid), public.variant_look(text), public.variant_next(text), public.variant_tell(uuid, text, text, int) from public, authenticated;
grant execute on function public.variant_ask(text, uuid, text, jsonb, uuid), public.variant_look(text), public.variant_next(text), public.variant_tell(uuid, text, text, int) to anon;

notify pgrst, 'reload schema';
