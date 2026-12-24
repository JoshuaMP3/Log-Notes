-- What each title is about, and which titles are popular right now.

-- 1. A few sentences about a title, with the main cast or what a game plays on. The lookup function fills a row in when someone opens the
-- title's page and asks again after 30 days. TMDB lets its data be kept for six months at most, so the daily job deletes older rows.
create table public.title_details (
  title_id text primary key references public.titles(id) on delete cascade,
  about text check (char_length(about) <= 4000),
  people text[] not null default '{}',
  plays_on text[] not null default '{}',
  checked_at timestamptz not null default now()
);
comment on column public.title_details.people is 'Movies and TV: up to five of the main cast.';
comment on column public.title_details.plays_on is 'Games: the platforms, such as PC or Nintendo Switch.';
alter table public.title_details enable row level security;
revoke all on public.title_details from anon, authenticated;
grant select on public.title_details to authenticated;
create policy "title details readable" on public.title_details for select to authenticated using (true);

-- 2. Popularity, as the title's own source counts it. Those numbers can't be compared between sources, so the website sorts by the place
-- each title has within its medium, and a page of everything takes turns between the media.
alter table public.titles
  add column popularity real check (popularity >= 0),
  add column popular_rank integer check (popular_rank > 0);
comment on column public.titles.popularity is 'How popular the title is right now, by TMDB''s or IGDB''s own count. Saved by the daily job.';
comment on column public.titles.popular_rank is 'Its place within its medium, 1 for the most popular. Empty until its popularity is known.';
create index titles_popular_rank_idx on public.titles (popular_rank);

-- Someone who adds a title to the catalog can edit it, but not how popular it is.
create function private.keep_popularity() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user in ('anon', 'authenticated') then
    new.popularity := case when tg_op = 'UPDATE' then old.popularity end;
    new.popular_rank := case when tg_op = 'UPDATE' then old.popular_rank end;
  end if;
  return new;
end $$;
create trigger titles_keep_popularity before insert or update on public.titles for each row execute function private.keep_popularity();

-- Saves today's numbers for one source, {"source id": popularity}, and gives back how many titles changed.
create function public.save_popularity(medium text, from_source text, scores jsonb) returns integer
language sql set search_path = '' as $$
  with changed as (
    update public.titles t set popularity = s.value::real
    from jsonb_each_text(scores) s
    where t.media_type = medium and t.source = from_source and t.source_id = s.key and t.popularity is distinct from s.value::real
    returning 1)
  select count(*)::integer from changed;
$$;
create function public.rank_popular() returns void
language sql set search_path = '' as $$
  update public.titles t set popular_rank = r.place
  from (select id, row_number() over (partition by media_type order by popularity desc, id) as place from public.titles where popularity is not null) r
  where t.id = r.id and t.popular_rank is distinct from r.place;
$$;
revoke execute on function public.save_popularity(text, text, jsonb), public.rank_popular() from public, anon, authenticated;
grant execute on function public.save_popularity(text, text, jsonb), public.rank_popular() to service_role;

-- 3. What the drop-downs on the Browse page offer: every medium, genre and decade in the catalog, and how many titles each one has.
create function public.catalog_choices() returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'media', coalesce((
      select jsonb_agg(jsonb_build_array(m.media_type, m.n)) from (select t.media_type, count(*) as n from public.titles t group by 1) m), '[]'::jsonb),
    'genres', coalesce((
      select jsonb_agg(jsonb_build_array(g.media_type, g.genre, g.n))
      from (select t.media_type, x.genre, count(*) as n from public.titles t, unnest(t.genres) as x(genre) group by 1, 2) g), '[]'::jsonb),
    'decades', coalesce((
      select jsonb_agg(jsonb_build_array(d.media_type, d.decade, d.n))
      from (select t.media_type, t.year / 10 * 10 as decade, count(*) as n from public.titles t where t.year is not null group by 1, 2) d), '[]'::jsonb));
$$;
revoke execute on function public.catalog_choices() from public, anon;
grant execute on function public.catalog_choices() to authenticated;
