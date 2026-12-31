-- Quotes among the margin notes, titles that tell the same story, a best of the year, rough finish dates, a page count of someone's own copy,
-- the series a book is in, and fixing or removing a day of progress. Everything here is only for its owner, except where shared_log() says so.

-- 1. A quote is a margin note with someone else's words in it.
alter table public.margin_notes
  add column quote boolean not null default false,
  add column said_by text check (char_length(said_by) <= 80);
comment on column public.margin_notes.said_by is 'Quotes only: who says the line, if they wrote it down.';

-- 2. The same story as a book, a show and a game. Each person links their own; a title can be in one group.
create table public.stories (
  id text primary key default 's-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  titles text[] not null check (cardinality(titles) between 2 and 20 and array_position(titles, null) is null),
  added_at timestamptz not null default now()
);
comment on column public.stories.titles is 'Title ids. They don''t have to be in the person''s log.';
create index stories_profile_id_idx on public.stories (profile_id);
alter table public.stories enable row level security;
revoke all on public.stories from anon, authenticated;
grant select, insert, update, delete on public.stories to authenticated;
create policy "own stories" on public.stories for all to authenticated
  using (exists (select 1 from public.profiles p where p.id = stories.profile_id and p.user_id = (select auth.uid())))
  with check (exists (select 1 from public.profiles p where p.id = stories.profile_id and p.user_id = (select auth.uid())));

-- 3. Up to ten titles of one year, in the person's own order.
create table public.best_of (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  year smallint not null check (year between 1900 and 2200),
  picks jsonb not null default '[]' check (jsonb_typeof(picks) = 'array' and jsonb_array_length(picks) <= 10 and pg_column_size(picks) <= 16000),
  saved_at timestamptz not null default now(),
  primary key (profile_id, year)
);
comment on column public.best_of.picks is '[{"id": title id, "why": a line on why it''s there, or left out}], number 1 first.';
alter table public.best_of enable row level security;
revoke all on public.best_of from anon, authenticated;
grant select, insert, update, delete on public.best_of to authenticated;
create policy "own best of" on public.best_of for all to authenticated
  using (exists (select 1 from public.profiles p where p.id = best_of.profile_id and p.user_id = (select auth.uid())))
  with check (exists (select 1 from public.profiles p where p.id = best_of.profile_id and p.user_id = (select auth.uid())));

-- 4. A finish date can be a month: "2026-11", next to a day and a year.
alter table public.entries drop constraint entries_finished_check;
alter table public.entries add constraint entries_finished_check check (finished is null or finished ~ '^\d{4}(-\d{2}(-\d{2})?)?$');

-- 5. Books count pages now. Nobody had made progress in a book when this ran, so there are no chapter numbers to turn into pages.
alter table public.entries add column own_total numeric check (own_total > 0 and own_total <= 100000);
comment on column public.entries.own_total is 'Books: how many pages this person''s copy has, when that isn''t what the catalog says.';
update public.titles t set unit = 'pages' where t.media_type = 'Book' and t.unit = 'chapters' and t.total is null
  and not exists (select 1 from public.entries e where e.title_id = t.id and e.progress > 0);
update public.settings set value = (select jsonb_agg(case when m->>'media_type' = 'Book' then m || '{"unit": "pages"}' else m end order by n) from jsonb_array_elements(value) with ordinality x(m, n))
  where key = 'media_types';
update public.settings set value = value || '{"Book": {"measured_in": "pages", "short_up_to": 250, "medium_up_to": 450}}' where key = 'length_thresholds';

-- The rest of a book's series, as Open Library has it. The lookup function saves it along with what the book is about.
alter table public.title_details add column series jsonb;
comment on column public.title_details.series is 'Books: {"name", "books": [{"sourceId", "n", "title", "creator", "year", "coverUrl", "pages"}]}. {} when a book isn''t in one, empty when nobody has asked yet.';

-- 6. Fixes or removes a day of progress. "gone" are the steps to take away and "steps" the ones that come instead, so Undo is the same call the
-- other way round. "place" also moves the title itself, for its newest day. It all runs as the person calling it, so only on their own titles.
create function public.set_steps(which text, gone timestamptz[], steps jsonb, place numeric default null) returns boolean
language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from public.entries e join public.profiles p on p.id = e.profile_id where e.id = which and p.user_id = (select auth.uid())) then return false; end if;
  delete from public.progress_steps s where s.entry_id = which and s.saved_at = any (gone);
  insert into public.progress_steps (entry_id, saved_at, before, after, unit, status)
    select which, x.saved_at, x.before, x.after, x.unit, x.status
    from jsonb_to_recordset(coalesce(steps, '[]')) x(saved_at timestamptz, before numeric, after numeric, unit text, status text)
    on conflict (entry_id, saved_at) do update set before = excluded.before, after = excluded.after, unit = excluded.unit, status = excluded.status;
  if place is not null then
    perform set_config('log_notes.quiet', 'on', true);   -- a fix is no step: see private.save_step()
    update public.entries e set progress = place where e.id = which and e.status <> 'Finished';
    perform set_config('log_notes.quiet', 'off', true);
  end if;
  return true;
end
$$;
revoke execute on function public.set_steps(text, timestamptz[], jsonb, numeric) from public, anon;
grant execute on function public.set_steps(text, timestamptz[], jsonb, numeric) to authenticated;

-- 7. The public page shows a quote as one, and how far along someone's own copy is. Otherwise the same as in 20261225010000_margin_notes.sql.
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
          'id', e.title_id, 'title_id', e.title_id, 'status', e.status, 'progress', e.progress, 'progress_unit', e.progress_unit, 'own_total', e.own_total,
          'started', e.started, 'finished', e.finished, 'rating', e.rating, 'recommended', e.recommended,
          'review', e.review, 'review_date', e.review_date, 'review_spoilers', e.review_spoilers, 'added_at', e.added_at,
          'margin_notes', case when p.notes_public then coalesce((
            select jsonb_agg(jsonb_build_object('id', n.id, 'place', n.place, 'line', n.line, 'spoilers', n.spoilers, 'quote', n.quote, 'said_by', n.said_by, 'written_at', n.written_at) order by n.written_at desc nulls last)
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
