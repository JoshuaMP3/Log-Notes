-- Paperback (a manga reader for iPhone and iPad) can log the chapters someone reads. Its Log Notes extension sends a key made in Settings to the
-- `paperback` Edge Function, which uses the functions marked "server only" below. A key reaches the manga in one log and nothing else.

-- 1. One key for each log. Only a hash of it is kept, so nobody can read a key back from here.
create table public.paperback_keys (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  key_hash bytea not null unique,
  made_at timestamptz not null default now(),
  used_at timestamptz   -- empty until Paperback has used it
);
comment on table public.paperback_keys is 'The key someone gave Paperback, as a hash. Closed to the site: see make_paperback_key() and paperback_status().';
alter table public.paperback_keys enable row level security;   -- with no policies on purpose
revoke all on public.paperback_keys from public, anon, authenticated;

-- 2. What came in last for each manga, for "Latest from Paperback".
create table public.paperback_reads (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  title_id text not null references public.titles(id) on delete cascade,
  from_chapter numeric,
  to_chapter numeric,
  finished boolean not null default false,
  read_at timestamptz not null default now(),
  primary key (profile_id, title_id)
);
comment on table public.paperback_reads is 'The latest chapters Paperback sent for each manga. Closed to the site: see paperback_status().';
create index paperback_reads_title_id_idx on public.paperback_reads (title_id);
alter table public.paperback_reads enable row level security;   -- with no policies on purpose
revoke all on public.paperback_reads from public, anon, authenticated;

-- 3. For the Settings window. Guests can't connect: a guest log may be deleted, and guests can't add titles to the catalog.
create function public.make_paperback_key() returns text
language plpgsql security definer set search_path = '' as $$
declare
  mine uuid;
  letters constant text := 'ABCDEFGHJKMNPQRSTVWXYZ0123456789';   -- 32 of them, without I, L, O and U
  raw bytea := extensions.gen_random_bytes(16);
  code text := '';
begin
  select p.id into mine from public.profiles p join auth.users u on u.id = p.user_id
    where p.user_id = (select auth.uid()) and not u.is_anonymous;
  if mine is null then raise exception 'Sign up first.' using errcode = '42501'; end if;
  for i in 0..15 loop code := code || substr(letters, get_byte(raw, i) % 32 + 1, 1); end loop;
  insert into public.paperback_keys (profile_id, key_hash) values (mine, sha256(convert_to('LN' || code, 'UTF8')))
    on conflict (profile_id) do update set key_hash = excluded.key_hash, made_at = now(), used_at = null;
  return 'LN-' || substr(code, 1, 4) || '-' || substr(code, 5, 4) || '-' || substr(code, 9, 4) || '-' || substr(code, 13, 4);
end
$$;

create function public.paperback_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('made', k.made_at, 'used', k.used_at, 'latest', coalesce((
      select jsonb_agg(jsonb_build_object('title', x.title, 'from', x.from_chapter, 'to', x.to_chapter, 'finished', x.finished, 'at', x.read_at) order by x.read_at desc)
      from (select t.title, r.* from public.paperback_reads r join public.titles t on t.id = r.title_id
        where r.profile_id = k.profile_id order by r.read_at desc limit 5) x), '[]'::jsonb))
  from public.paperback_keys k join public.profiles p on p.id = k.profile_id
  where p.user_id = (select auth.uid())
$$;

create function public.drop_paperback_key() returns void
language sql security definer set search_path = '' as $$
  with gone as (delete from public.paperback_keys k using public.profiles p
    where p.id = k.profile_id and p.user_id = (select auth.uid()) returning k.profile_id)
  delete from public.paperback_reads r using gone where r.profile_id = gone.profile_id
$$;
revoke execute on function public.make_paperback_key(), public.paperback_status(), public.drop_paperback_key() from public, anon;
grant execute on function public.make_paperback_key(), public.paperback_status(), public.drop_paperback_key() to authenticated;

-- 4. Server only: whose key is it? Gives back nothing for a key that isn't in use.
create function public.paperback_who(key text) returns jsonb
language sql security definer set search_path = '' as $$
  update public.paperback_keys k set used_at = now() from public.profiles p
    where p.id = k.profile_id and k.key_hash = sha256(convert_to(regexp_replace(upper(paperback_who.key), '[^A-Z0-9]', '', 'g'), 'UTF8'))
    returning jsonb_build_object('log', p.id, 'user', p.user_id, 'name', p.username)
$$;

-- 5. Server only: a chapter was read. The rules, in one place:
--    progress only goes up; a finished or dropped title stays as it is; anything else that isn't caught up becomes In Progress;
--    the last chapter finishes the title, if its total is known and the person wants that; a title that isn't in the log is added.
create function public.paperback_read(log uuid, title text, chapter numeric, day date, may_finish boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  e public.entries;
  total numeric;
  reached numeric;
  done boolean;
begin
  select case when coalesce(t.unit, 'chapters') = 'chapters' and t.total > 0 then t.total end into total
    from public.titles t where t.id = paperback_read.title and t.media_type = 'Manga';
  if not found then raise exception 'No such manga.' using errcode = 'P0002'; end if;
  if chapter is null or not chapter between 0 and 9999 then return; end if;   -- some sources number chapters by date
  insert into public.entries (profile_id, title_id, status) values (log, paperback_read.title, 'Planned') on conflict (profile_id, title_id) do nothing;
  select * into e from public.entries x where x.profile_id = log and x.title_id = paperback_read.title for update;
  if e.status in ('Finished', 'Dropped') then return; end if;
  reached := least(greatest(chapter, coalesce(e.progress, 0)), coalesce(total, 9999));
  if reached < e.progress then reached := e.progress; end if;   -- an old total that's too low never takes chapters away
  done := may_finish and total is not null and chapter >= total;
  if not done and reached = e.progress and e.status in ('In Progress', 'Caught Up') then return; end if;
  update public.entries x set progress = reached, up_next = null, started = coalesce(x.started, day),
      status = case when done then 'Finished' when x.status = 'Caught Up' then x.status else 'In Progress' end,
      finished = case when done then to_char(day, 'YYYY-MM-DD') else x.finished end
    where x.id = e.id;
  insert into public.paperback_reads as r (profile_id, title_id, from_chapter, to_chapter, finished)
    values (log, paperback_read.title, e.progress, reached, done)
    on conflict (profile_id, title_id) do update set to_chapter = excluded.to_chapter, finished = excluded.finished, read_at = now(),
      from_chapter = case when r.read_at > now() - interval '12 hours' and r.to_chapter = excluded.from_chapter then r.from_chapter else excluded.from_chapter end;
end
$$;

-- 6. Server only: what someone set by hand in Paperback. Here the number may go down. Empty means "leave it".
create function public.paperback_save(log uuid, title text, new_status text, new_progress numeric, new_rating numeric, day date) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.titles t where t.id = paperback_save.title and t.media_type = 'Manga') then
    raise exception 'No such manga.' using errcode = 'P0002'; end if;
  insert into public.entries (profile_id, title_id, status) values (log, paperback_save.title, 'Planned') on conflict (profile_id, title_id) do nothing;
  update public.entries x set
      status = coalesce(new_status, x.status), progress = coalesce(new_progress, x.progress), rating = coalesce(new_rating, x.rating),
      up_next = case when coalesce(new_status, x.status) = 'Planned' then x.up_next end,
      started = case when new_status = 'In Progress' then coalesce(x.started, day) else x.started end,
      finished = case when new_status = 'Finished' and x.status <> 'Finished' then to_char(day, 'YYYY-MM-DD') else x.finished end
    where x.profile_id = log and x.title_id = paperback_save.title;
end
$$;
revoke execute on function public.paperback_who(text), public.paperback_read(uuid, text, numeric, date, boolean),
  public.paperback_save(uuid, text, text, numeric, numeric, date) from public, anon, authenticated;
grant execute on function public.paperback_who(text), public.paperback_read(uuid, text, numeric, date, boolean),
  public.paperback_save(uuid, text, text, numeric, numeric, date) to service_role;
