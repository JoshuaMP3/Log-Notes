-- Where movies and shows can be watched, and which services someone has.

-- 1. What the lookup function found for one title in one country. It asks again after a few days, because services change what they have.
create table public.title_watch (
  title_id text not null references public.titles(id) on delete cascade,
  country text not null check (country ~ '^[A-Z]{2}$'),
  stream text[] not null default '{}',
  rent text[] not null default '{}',
  link text,
  checked_at timestamptz not null default now(),
  primary key (title_id, country)
);
comment on table public.title_watch is 'From JustWatch, through TMDB. JustWatch has to be named wherever this shows.';
comment on column public.title_watch.stream is 'Services that have it, free ones too.';
comment on column public.title_watch.rent is 'Shops to rent or buy it from.';
comment on column public.title_watch.link is 'TMDB''s page with the links and prices.';
alter table public.title_watch enable row level security;
revoke all on public.title_watch from anon, authenticated;
grant select on public.title_watch to authenticated;
create policy "where to watch readable" on public.title_watch for select to authenticated using (true);

-- 2. The country someone watches in and the services they have. shared_log() leaves both out, so nobody else sees them.
alter table public.profiles
  add column country text constraint profiles_country_check check (country ~ '^[A-Z]{2}$'),
  add column services text[] not null default '{}'
    constraint profiles_services_check check (cardinality(services) <= 60 and array_position(services, null) is null and octet_length(services::text) <= 3000);
