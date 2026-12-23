-- TV shows. One title is the whole show, and a person's progress counts every episode they've watched since the first one.
-- The list of seasons turns that number into "Season 2, Ep. 5" and back.
alter table public.titles drop constraint titles_media_type_check;
alter table public.titles add constraint titles_media_type_check check (media_type in ('Video Game','Book','Manga','Anime','Movie','TV Series'));

alter table public.titles
  add column seasons integer[] check (cardinality(seasons) between 1 and 200 and 0 < all (seasons)),
  add column aired integer check (aired >= 0),
  add column ended boolean,
  add column checked_at timestamptz;
comment on column public.titles.seasons is 'TV: how many episodes each season has, first season first. Only seasons that have started, without specials.';
comment on column public.titles.aired is 'TV: how many episodes are out so far.';
comment on column public.titles.ended is 'TV: true once no more episodes are coming. Empty when that isn''t known.';
comment on column public.titles.checked_at is 'TV: when the daily job last asked TMDB for new episodes.';

-- What the forms offer for TV.
update public.settings set value = value || '[{"media_type": "TV Series", "unit": "episodes"}]' where key = 'media_types';
update public.settings set value = value || jsonb_build_object('TV Series', value->'Anime') where key = 'status_labels';
update public.settings set value = value || '{"TV Series": ["Netflix", "HBO Max", "Hulu", "Disney+", "Prime Video", "Apple TV", "Paramount+", "Peacock", "Live TV", "Blu-ray", "DVD"]}' where key = 'formats';
update public.settings set value = value || '{"TV Series": {"measured_in": "episodes", "short_up_to": 10, "medium_up_to": 30}}' where key = 'length_thresholds';
update public.settings set value = (
    select jsonb_agg(case when t->>'tag' in ('Award winner', 'Based on a book', 'Subtitled', 'Classic', 'Rewatch', 'Ongoing', 'Completed series', 'Watching weekly')
      then jsonb_set(t, '{for}', (t->'for') || '["TV Series"]') else t end order by n)
    from jsonb_array_elements(value) with ordinality as x(t, n))
  where key = 'tags';

-- The daily job keeps shows up to date.
alter table public.catalog_sync_runs add column shows_added integer not null default 0, add column shows_updated integer not null default 0;

-- The same place in a show after its list of seasons changed. TMDB sometimes corrects how many episodes an old season has,
-- and that would otherwise move everyone who is past it to another episode.
create function private.same_episode(progress numeric, was integer[], now integer[]) returns numeric
language plpgsql immutable set search_path = '' as $$
declare
  season integer := 1;
  episode numeric := progress;
begin
  while season < cardinality(was) and episode > was[season] loop
    episode := episode - was[season];
    season := season + 1;
  end loop;
  if season > cardinality(now) then return (select sum(n) from unnest(now) n); end if;
  if season < cardinality(was) and episode = was[season] then episode := now[season]; end if;   -- a season seen to the end stays that way
  return coalesce((select sum(n) from unnest(now[1:season - 1]) n), 0) + least(episode, now[season]);
end $$;

-- Which shows to ask TMDB about today: first the ones in someone's log that are still running, then whichever were checked longest ago.
create function public.shows_to_check(most integer) returns table (id text, source_id text)
language sql set search_path = '' as $$
  update public.titles t set checked_at = now()
  where t.id in (
    select s.id from public.titles s
    where s.media_type = 'TV Series' and s.source = 'TMDB' and s.source_id is not null
    order by (s.ended is not true and exists (select 1 from public.entries e where e.title_id = s.id)) desc, s.checked_at nulls first
    limit most)
  returning t.id, t.source_id;
$$;

-- Saves what TMDB says about a show now, and keeps everyone at the episode they were on. Gives back whether anything changed.
create function public.save_show(show_id text, new_seasons integer[], new_aired integer, new_ended boolean, new_release text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  t public.titles;
begin
  select * into t from public.titles where id = show_id and media_type = 'TV Series' for update;
  if not found then return false; end if;
  new_seasons := coalesce(new_seasons, t.seasons);   -- an empty answer never wipes what's known
  if (new_seasons, new_aired, new_ended, new_release) is not distinct from (t.seasons, t.aired, t.ended, t.release_date) then return false; end if;
  if t.seasons is distinct from new_seasons and t.seasons is not null then
    update public.entries e set progress = private.same_episode(e.progress, t.seasons, new_seasons)
    where e.title_id = show_id and e.progress > 0 and e.progress <> private.same_episode(e.progress, t.seasons, new_seasons);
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

revoke execute on function public.shows_to_check(integer), public.save_show(text, integer[], integer, boolean, text) from public, anon, authenticated;
grant execute on function public.shows_to_check(integer), public.save_show(text, integer[], integer, boolean, text) to service_role;
