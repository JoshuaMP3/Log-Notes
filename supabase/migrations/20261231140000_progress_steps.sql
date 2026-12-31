-- Every change of progress is kept with its date, whether it comes from the site or from Paperback. Until now only the latest number was saved.
-- Nothing shows these steps yet. Only their owner can read them: shared_log() leaves them out.

create table public.progress_steps (
  entry_id text not null references public.entries(id) on delete cascade,
  saved_at timestamptz not null default now(),
  before numeric,
  after numeric not null,
  unit text,
  status text,
  primary key (entry_id, saved_at)
);
comment on table public.progress_steps is 'Each change of progress. private.save_step() writes them, so nothing else has to.';
comment on column public.progress_steps.saved_at is 'When it was saved, which can be later than when it was read, watched or played.';
comment on column public.progress_steps.before is 'Empty for a starting place: the number a title came into the log with, or the first one after a switch between percent and hours. "after - before" then stays empty too, so it isn''t counted.';
comment on column public.progress_steps.after is 'Can be lower than before, when someone corrects their progress or starts over.';
comment on column public.progress_steps.unit is 'What the numbers count: %, hours, chapters, episodes, minutes or pages. TV counts every episode since the first one.';
comment on column public.progress_steps.status is 'The title''s status right after.';
alter table public.progress_steps enable row level security;
revoke all on public.progress_steps from anon, authenticated;
grant select, insert, update, delete on public.progress_steps to authenticated;
create policy "own progress steps" on public.progress_steps for all to authenticated
  using (exists (select 1 from public.entries e join public.profiles p on p.id = e.profile_id where e.id = progress_steps.entry_id and p.user_id = (select auth.uid())))
  with check (exists (select 1 from public.entries e join public.profiles p on p.id = e.profile_id where e.id = progress_steps.entry_id and p.user_id = (select auth.uid())));

-- Changes within ten minutes are one step, so a few quick taps don't make a row each, and Undo leaves nothing behind.
-- log_notes.quiet is on while a number changes without anyone moving on: a title that's put back, or a show whose seasons were corrected.
create function private.save_step() returns trigger
language plpgsql set search_path = '' as $$
declare
  usual text := (select t.unit from public.titles t where t.id = new.title_id);
  counted text := coalesce(new.progress_unit, usual);
  place numeric := coalesce(new.progress, 0);
  was numeric;   -- stays empty for a starting place
  last public.progress_steps;
begin
  if current_setting('log_notes.quiet', true) = 'on' then return null; end if;
  -- Paperback adds a title and sets its progress in one go, which is a starting place too.
  if tg_op = 'UPDATE' and old.added_at is distinct from now() and coalesce(old.progress_unit, usual) is not distinct from counted then
    was := coalesce(old.progress, 0);
  end if;
  select * into last from public.progress_steps s where s.entry_id = new.id order by s.saved_at desc limit 1;
  if last.saved_at > now() - interval '10 minutes' and last.after = was and last.unit is not distinct from counted then
    if place = coalesce(last.before, 0) then
      delete from public.progress_steps s where s.entry_id = new.id and s.saved_at = last.saved_at;
    else
      update public.progress_steps s set after = place, status = new.status where s.entry_id = new.id and s.saved_at = last.saved_at;
    end if;
  elsif place <> coalesce(was, 0) then
    insert into public.progress_steps (entry_id, before, after, unit, status) values (new.id, was, place, counted, new.status)
      on conflict (entry_id, saved_at) do update set before = excluded.before, after = excluded.after, unit = excluded.unit, status = excluded.status;
  end if;
  return null;
end
$$;
-- What an import brings in happened somewhere else, at another time.
create trigger entries_first_step after insert on public.entries
  for each row when (new.progress > 0 and new.imported_at is null) execute function private.save_step();
create trigger entries_step after update of progress, progress_unit on public.entries
  for each row when (old.progress is distinct from new.progress or old.progress_unit is distinct from new.progress_unit) execute function private.save_step();

-- Removing a title keeps a copy of its steps too, and putting it back returns them. Otherwise the same as in 20261225010000_margin_notes.sql.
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
        'margin_notes', (select jsonb_agg(to_jsonb(n) order by n.written_at nulls first) from public.margin_notes n where n.entry_id = e.id),
        'progress_steps', (select jsonb_agg(to_jsonb(s) order by s.saved_at) from public.progress_steps s where s.entry_id = e.id))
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
  perform set_config('log_notes.quiet', 'on', true);   -- it was here before, so this is no step: see private.save_step()
  foreach tab in array array['entries', 'entry_private', 'replays', 'margin_notes', 'progress_steps', 'goals', 'lists'] loop   -- entries first, because the next four belong to one
    for one in select * from jsonb_array_elements(coalesce(c.data->tab, '[]')) loop
      -- Only the columns that are in the copy, so a column added to the table since then gets its standard value.
      select string_agg(quote_ident(a.attname), ', ') into cols from pg_catalog.pg_attribute a
        where a.attrelid = ('public.' || tab)::regclass and a.attnum > 0 and not a.attisdropped and one ? a.attname::text;
      execute format('insert into public.%I (%s) select %2$s from jsonb_populate_record(null::public.%1$I, $1)', tab, cols) using one;
    end loop;
  end loop;
  perform set_config('log_notes.quiet', 'off', true);
  return 'done';
end
$$;

-- When TMDB corrects an old season, the steps move along with everyone's progress. Otherwise the same as in 20261223030000_tv_series.sql.
create or replace function public.save_show(show_id text, new_seasons integer[], new_aired integer, new_ended boolean, new_release text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  t public.titles;
begin
  select * into t from public.titles where id = show_id and media_type = 'TV Series' for update;
  if not found then return false; end if;
  new_seasons := coalesce(new_seasons, t.seasons);   -- an empty answer never wipes what's known
  if (new_seasons, new_aired, new_ended, new_release) is not distinct from (t.seasons, t.aired, t.ended, t.release_date) then return false; end if;
  if t.seasons is distinct from new_seasons and t.seasons is not null then
    perform set_config('log_notes.quiet', 'on', true);   -- nobody watched anything: see private.save_step()
    update public.entries e set progress = private.same_episode(e.progress, t.seasons, new_seasons)
    where e.title_id = show_id and e.progress > 0 and e.progress <> private.same_episode(e.progress, t.seasons, new_seasons);
    perform set_config('log_notes.quiet', 'off', true);
    update public.progress_steps s set
      before = case when s.before > 0 then private.same_episode(s.before, t.seasons, new_seasons) else s.before end,
      after = case when s.after > 0 then private.same_episode(s.after, t.seasons, new_seasons) else s.after end
    from public.entries e where e.id = s.entry_id and e.title_id = show_id;
  end if;
  update public.titles set seasons = new_seasons, aired = new_aired, ended = new_ended,
    total = coalesce((select sum(n) from unnest(new_seasons) n), total),
    length = coalesce((
      select case when n <= (value->'TV Series'->>'short_up_to')::numeric then 'Short' when n <= (value->'TV Series'->>'medium_up_to')::numeric then 'Medium' else 'Long' end
      from public.settings, (select sum(x) from unnest(new_seasons) x) s(n) where key = 'length_thresholds' and n is not null), length),
    release_date = new_release, year = case when new_release = 'TBA' then null else left(new_release, 4)::smallint end
  where id = show_id;
  return true;
end $$;
