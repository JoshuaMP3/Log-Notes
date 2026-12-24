-- Putting back what was removed, a cover over spoilers, and lists of your own.

-- 1. Spoiler marks. The website covers a marked review or note for visitors until they choose to read it.
alter table public.entries
  add column review_spoilers boolean not null default false,
  add column notes_spoilers boolean not null default false;

-- 2. Lists of titles from someone's own log. The titles are kept in order as title ids, like the favorites on a profile, so a title that
-- leaves the log and comes back is still in its place. The website shows only the ones that are in the log.
create table public.lists (
  id text primary key default 'l-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  about text check (char_length(about) <= 200),
  titles text[] not null default '{}' check (cardinality(titles) <= 1000 and array_position(titles, null) is null),
  numbered boolean not null default false,
  is_public boolean not null default false,
  added_at timestamptz not null default now(),
  import_id uuid   -- which import brought it in, so undoing that import removes it
);
comment on column public.lists.is_public is 'Shown on the public log, if that log is public. Lists are private to begin with.';
create index lists_profile_id_idx on public.lists (profile_id);
alter table public.lists enable row level security;
revoke all on public.lists from anon, authenticated;
grant select, insert, update, delete on public.lists to authenticated;
create policy "own lists" on public.lists for all to authenticated
  using (exists (select 1 from public.profiles p where p.id = lists.profile_id and p.user_id = (select auth.uid())))
  with check (exists (select 1 from public.profiles p where p.id = lists.profile_id and p.user_id = (select auth.uid())));

-- 3. A saved copy of everything someone removes, so they can put it back. Nothing else reads it, and it goes when the account goes.
create table public.removed (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('title', 'review', 'goal', 'list')),
  data jsonb not null,
  removed_at timestamptz not null default now()
);
comment on column public.removed.data is 'The rows as they were, by table: {"name": "Heat", "entries": [...], "replays": [...]}. For a review: title_id, the review''s columns, and the score of each replay.';
create index removed_profile_id_idx on public.removed (profile_id, removed_at desc);
create index removed_removed_at_idx on public.removed (removed_at);
alter table public.removed enable row level security;
revoke all on public.removed from anon, authenticated;
grant select, insert, delete on public.removed to authenticated;
create policy "own removed things" on public.removed for all to authenticated
  using (exists (select 1 from public.profiles p where p.id = removed.profile_id and p.user_id = (select auth.uid())))
  with check (exists (select 1 from public.profiles p where p.id = removed.profile_id and p.user_id = (select auth.uid())));

-- Both functions run as the person calling them, so the rules above and the ones on every other table still decide what they can touch.

-- Removes a title, a review, a goal or a list, and keeps a copy. Gives back the copy's id.
create function public.remove_from_log(what text, which text) returns uuid
language plpgsql set search_path = '' as $$
declare
  owner uuid;
  copy jsonb;
  copy_id uuid;
begin
  if what = 'title' then
    select e.profile_id, jsonb_build_object(
        'name', (select t.title from public.titles t where t.id = e.title_id),
        'entries', jsonb_build_array(to_jsonb(e)),
        'entry_private', (select jsonb_agg(to_jsonb(x)) from public.entry_private x where x.entry_id = e.id),
        'replays', (select jsonb_agg(to_jsonb(r) order by r.run_no) from public.replays r where r.entry_id = e.id))
      into owner, copy from public.entries e where e.id = which;
    delete from public.entries e where e.id = which;
  elsif what = 'review' then
    select e.profile_id, jsonb_build_object(
        'name', (select t.title from public.titles t where t.id = e.title_id),
        'title_id', e.title_id,
        'review', jsonb_build_object('rating', e.rating, 'recommended', e.recommended, 'review', e.review, 'review_date', e.review_date, 'review_spoilers', e.review_spoilers),
        'replay_scores', (select jsonb_object_agg(r.id, r.updated_rating) from public.replays r where r.entry_id = e.id and r.updated_rating is not null))
      into owner, copy from public.entries e where e.id = which;
    update public.replays r set updated_rating = null where r.entry_id = which and r.updated_rating is not null;
    update public.entries e set rating = null, recommended = null, review = null, review_date = null, review_spoilers = false where e.id = which;
  elsif what = 'goal' then
    select g.profile_id, jsonb_build_object('goals', jsonb_build_array(to_jsonb(g))) into owner, copy from public.goals g where g.id = which;
    delete from public.goals g where g.id = which;
  elsif what = 'list' then
    select l.profile_id, jsonb_build_object('name', l.name, 'lists', jsonb_build_array(to_jsonb(l))) into owner, copy from public.lists l where l.id = which;
    delete from public.lists l where l.id = which;
  end if;
  if not found then raise exception 'It isn''t in your log anymore.' using errcode = 'P0002'; end if;
  insert into public.removed (profile_id, kind, data) values (owner, what, jsonb_strip_nulls(copy)) returning id into copy_id;
  return copy_id;
end
$$;

-- Puts a removed thing back as it was. Gives back 'done', or why it can't: 'gone' if the copy isn't there anymore, 'taken' if the title
-- was logged again or has a new review, and 'no title' if a review's title isn't in the log.
create function public.put_back(copy uuid) returns text
language plpgsql set search_path = '' as $$
declare
  c public.removed;
  home public.entries;   -- where a review goes
  tab text;
  one jsonb;
  cols text;
begin
  select * into c from public.removed r where r.id = put_back.copy;
  if not found then return 'gone'; end if;
  if c.kind = 'title' and exists (select 1 from public.entries e where e.profile_id = c.profile_id and e.title_id = c.data->'entries'->0->>'title_id') then return 'taken'; end if;
  if c.kind = 'review' then
    select * into home from public.entries e where e.profile_id = c.profile_id and e.title_id = c.data->>'title_id';
    if not found then return 'no title'; end if;
    if home.rating is not null or home.recommended is not null or home.review is not null then return 'taken'; end if;
  end if;
  delete from public.removed r where r.id = c.id;
  if not found then return 'gone'; end if;   -- another tab was faster

  if c.kind = 'review' then
    one := c.data->'review';
    update public.entries e set rating = (one->>'rating')::numeric, recommended = one->>'recommended', review = one->>'review',
      review_date = one->>'review_date', review_spoilers = coalesce((one->>'review_spoilers')::boolean, false) where e.id = home.id;
    update public.replays r set updated_rating = (c.data->'replay_scores'->>r.id)::numeric
      where r.entry_id = home.id and r.updated_rating is null and c.data->'replay_scores' ? r.id;
    return 'done';
  end if;
  foreach tab in array array['entries', 'entry_private', 'replays', 'goals', 'lists'] loop   -- entries first, because the next two belong to one
    for one in select * from jsonb_array_elements(coalesce(c.data->tab, '[]')) loop
      -- Only the columns that are in the copy, so a column added to the table since then gets its standard value.
      select string_agg(quote_ident(a.attname), ', ') into cols from pg_catalog.pg_attribute a
        where a.attrelid = ('public.' || tab)::regclass and a.attnum > 0 and not a.attisdropped and one ? a.attname::text;
      execute format('insert into public.%I (%s) select %2$s from jsonb_populate_record(null::public.%1$I, $1)', tab, cols) using one;
    end loop;
  end loop;
  return 'done';
end
$$;
revoke execute on function public.remove_from_log(text, text), public.put_back(uuid) from public, anon;
grant execute on function public.remove_from_log(text, text), public.put_back(uuid) to authenticated;

-- The copies are deleted for good after 30 days.
select cron.schedule('delete-old-removed', '33 11 * * *', $$ delete from public.removed where removed_at < now() - interval '30 days' $$);

-- 4. The public page gets the spoiler marks, and the lists someone chose to share. Otherwise the same as in 20261223050000_profile_page.sql.
create or replace function public.shared_log(name text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'username', p.username, 'bio', p.bio, 'since', p.since, 'page_style', p.page_style,
    'favorites', coalesce((
      select jsonb_agg(f.id order by f.n) from unnest(p.favorites) with ordinality f(id, n)
      where exists (select 1 from public.entries e where e.profile_id = p.id and e.title_id = f.id)), '[]'::jsonb),
    'lists', coalesce((
      select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'about', l.about, 'numbered', l.numbered, 'added_at', l.added_at,
          'titles', coalesce((
            select jsonb_agg(x.id order by x.n) from unnest(l.titles) with ordinality x(id, n)
            where exists (select 1 from public.entries e where e.profile_id = p.id and e.title_id = x.id)), '[]'::jsonb)
        ) order by l.added_at)
      from public.lists l where l.profile_id = p.id and l.is_public), '[]'::jsonb),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', e.title_id, 'title_id', e.title_id, 'status', e.status, 'progress', e.progress, 'progress_unit', e.progress_unit,
          'started', e.started, 'finished', e.finished, 'rating', e.rating, 'recommended', e.recommended,
          'review', e.review, 'review_date', e.review_date, 'review_spoilers', e.review_spoilers, 'added_at', e.added_at,
          'notes', case when p.notes_public then e.notes end,
          'notes_spoilers', p.notes_public and e.notes_spoilers,
          'titles', to_jsonb(t) - 'created_by' - 'cover_drive_file_id',
          'replays', coalesce((
            select jsonb_agg(jsonb_build_object('entry_id', e.title_id, 'run_no', r.run_no, 'status', r.status, 'finished', r.finished, 'updated_rating', r.updated_rating) order by r.run_no)
            from public.replays r where r.entry_id = e.id), '[]'::jsonb)
        ) order by e.added_at desc)
      from public.entries e join public.titles t on t.id = e.title_id
      where e.profile_id = p.id), '[]'::jsonb))
  from public.profiles p
  where p.is_public and lower(p.username) = lower(btrim(shared_log.name));
$$;
