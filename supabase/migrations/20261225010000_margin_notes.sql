-- Margin notes: a running list of short, dated lines for each title, in place of the one box of notes. Each line remembers where the person was.

create table public.margin_notes (
  id text primary key default 'n-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
  entry_id text not null references public.entries(id) on delete cascade,
  place text check (char_length(place) <= 40),
  line text not null check (btrim(line) <> ''),
  spoilers boolean not null default false,
  written_at timestamptz
);
comment on column public.margin_notes.place is 'Where they were when they wrote it, as the page shows it: "41%", "S2 E5", "Start".';
comment on column public.margin_notes.written_at is 'Empty for a note from before there were lines, or from another app: nobody knows when it was written.';
create index margin_notes_entry_id_idx on public.margin_notes (entry_id);
alter table public.margin_notes enable row level security;
revoke all on public.margin_notes from anon, authenticated;
grant select, insert, update, delete on public.margin_notes to authenticated;
create policy "own margin notes" on public.margin_notes for all to authenticated
  using (exists (select 1 from public.entries e join public.profiles p on p.id = e.profile_id where e.id = margin_notes.entry_id and p.user_id = (select auth.uid())))
  with check (exists (select 1 from public.entries e join public.profiles p on p.id = e.profile_id where e.id = margin_notes.entry_id and p.user_id = (select auth.uid())));

-- Every note there is becomes its title's first line. Moving it doesn't count as working on the title, so its "last changed" date stays.
alter table public.entries disable trigger entries_touch;
with moved as (
  insert into public.margin_notes (entry_id, line, spoilers)
  select e.id, e.notes, e.notes_spoilers from public.entries e where btrim(e.notes) <> ''
  returning entry_id
)
update public.entries e set notes = null, notes_spoilers = false from moved m where e.id = m.entry_id;
alter table public.entries enable trigger entries_touch;

-- entries.notes stays as a way in. Imports from other apps, older backups, copies in the removed table and tabs that were open during this change
-- still write there, and what they write turns into a line.
comment on column public.entries.notes is 'Always empty. A note written here moves to margin_notes right away.';
create function private.note_to_line() returns trigger
language plpgsql set search_path = '' as $$
begin
  if btrim(new.notes) <> '' and not exists (select 1 from public.margin_notes n where n.entry_id = new.id and n.line = new.notes) then
    insert into public.margin_notes (entry_id, line, spoilers) values (new.id, new.notes, new.notes_spoilers);
  end if;
  update public.entries e set notes = null, notes_spoilers = false where e.id = new.id;
  return null;
end
$$;
create trigger entries_note_to_line after insert or update of notes on public.entries
  for each row when (new.notes is not null) execute function private.note_to_line();

-- Removing a title keeps a copy of its lines too. Otherwise the same as in 20261224210000_undo_spoilers_lists.sql.
create or replace function public.remove_from_log(what text, which text) returns uuid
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
        'replays', (select jsonb_agg(to_jsonb(r) order by r.run_no) from public.replays r where r.entry_id = e.id),
        'margin_notes', (select jsonb_agg(to_jsonb(n) order by n.written_at nulls first) from public.margin_notes n where n.entry_id = e.id))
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

create or replace function public.put_back(copy uuid) returns text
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
  foreach tab in array array['entries', 'entry_private', 'replays', 'margin_notes', 'goals', 'lists'] loop   -- entries first, because the next three belong to one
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

-- The public page gets the lines if someone shares their notes. Otherwise the same as in 20261224210000_undo_spoilers_lists.sql.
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
          'margin_notes', case when p.notes_public then coalesce((
            select jsonb_agg(jsonb_build_object('id', n.id, 'place', n.place, 'line', n.line, 'spoilers', n.spoilers, 'written_at', n.written_at) order by n.written_at desc nulls last)
            from public.margin_notes n where n.entry_id = e.id), '[]'::jsonb) else '[]'::jsonb end,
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
