-- Log Notes: media tracker schema

create table public.profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users(id) on delete set null,
  username text not null unique check (char_length(username) between 1 and 40),
  bio text check (char_length(bio) <= 240),
  is_public boolean not null default true,
  since date not null default current_date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on column public.profiles.user_id is 'The sign-in account that owns this notebook. Null for notebooks migrated from the old site until their owner signs up and claims them.';

create table public.titles (
  id text primary key default replace(gen_random_uuid()::text, '-', ''),
  title text not null,
  media_type text not null check (media_type in ('Video Game','Book','Manga','Anime','Movie')),
  creator text,
  year smallint,
  release_date text check (release_date is null or release_date = 'TBA' or release_date ~ '^\d{4}-\d{2}-\d{2}$'),
  genres text[] not null default '{}',
  series text,
  series_order numeric,
  part_type text,
  total numeric,
  unit text,
  length text check (length is null or length in ('Short','Medium','Long')),
  hours_main numeric,
  hours_full numeric,
  length_source text,
  source text,
  source_id text,
  cover_url text,
  cover_drive_file_id text,
  created_by uuid references auth.users(id) on delete set null,
  added_at timestamptz not null default now()
);
create index titles_title_search_idx on public.titles using gin (to_tsvector('simple', title));
create index titles_media_type_idx on public.titles (media_type);
create index titles_series_idx on public.titles (series) where series is not null;
create index titles_created_by_idx on public.titles (created_by);

create table public.entries (
  id text primary key default 'e-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  title_id text not null references public.titles(id) on delete restrict,
  status text not null default 'Planned' check (status in ('In Progress','Planned','Wishlist','Coming Soon','On Hold','Caught Up','Finished','Dropped')),
  priority text check (priority in ('High','Medium','Low')),
  progress numeric,
  up_next integer,
  started date,
  finished text check (finished is null or finished ~ '^\d{4}(-\d{2}-\d{2})?$'),
  format text,
  access text,
  copy text,
  store text,
  tags text[] not null default '{}',
  notes text,
  dlc_expansions text,
  rating numeric check (rating is null or rating between 1 and 10),
  recommended text check (recommended in ('Recommended','Not Recommended')),
  review text,
  review_date text check (review_date is null or review_date ~ '^\d{4}(-\d{2}-\d{2})?$'),
  added_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (profile_id, title_id)
);
comment on column public.entries.finished is 'A full date (YYYY-MM-DD), just a year (YYYY), or empty when the date is not known.';
create index entries_profile_idx on public.entries (profile_id);
create index entries_title_idx on public.entries (title_id);

-- Target prices are private, so they live apart from the publicly readable entries.
create table public.entry_private (
  entry_id text primary key references public.entries(id) on delete cascade,
  target_price numeric
);

create table public.replays (
  id text primary key default 'r-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
  entry_id text not null references public.entries(id) on delete cascade,
  run_no integer not null default 2,
  status text not null default 'In Progress' check (status in ('In Progress','Finished','Dropped')),
  format text,
  started date,
  finished date,
  how_its_going text,
  updated_rating numeric check (updated_rating is null or updated_rating between 1 and 10),
  added_at timestamptz not null default now(),
  unique (entry_id, run_no)
);
create index replays_entry_idx on public.replays (entry_id);

create table public.goals (
  id text primary key default 'g-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  year smallint not null,
  goal_type text not null check (goal_type in ('Finish Count','Backlog Cleanup','Challenge','Variety')),
  media_type text not null default 'All',
  target integer,
  details text,
  goal text,
  visibility text not null default 'Private' check (visibility in ('Public','Private')),
  added_at timestamptz not null default now()
);
create index goals_profile_idx on public.goals (profile_id);

-- Option lists the site uses (statuses, formats, tags, stores, labels...).
create table public.settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- updated_at upkeep
create function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end $$;
create trigger profiles_touch before update on public.profiles for each row execute function public.touch_updated_at();
create trigger entries_touch before update on public.entries for each row execute function public.touch_updated_at();

-- A new sign-up gets a notebook automatically when they pick a username at sign-up.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(new.raw_user_meta_data->>'username', '') <> '' then
    insert into public.profiles (user_id, username)
    values (new.id, new.raw_user_meta_data->>'username')
    on conflict (username) do nothing;
  end if;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- Row-level security
alter table public.profiles enable row level security;
alter table public.titles enable row level security;
alter table public.entries enable row level security;
alter table public.entry_private enable row level security;
alter table public.replays enable row level security;
alter table public.goals enable row level security;
alter table public.settings enable row level security;

-- profiles: public ones for everyone, private ones only for their owner
create policy "profiles readable" on public.profiles for select to anon, authenticated
  using (is_public or user_id = (select auth.uid()));
create policy "create own profile" on public.profiles for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "edit own profile" on public.profiles for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- titles: a shared catalog everyone can read; signed-in users add, and fix the ones they added
create policy "titles readable" on public.titles for select to anon, authenticated using (true);
create policy "signed-in users add titles" on public.titles for insert to authenticated
  with check (created_by = (select auth.uid()));
create policy "edit titles you added" on public.titles for update to authenticated
  using (created_by = (select auth.uid())) with check (created_by = (select auth.uid()));

-- entries: visible when the notebook is visible; written only by its owner
create policy "entries readable" on public.entries for select to anon, authenticated
  using (exists (select 1 from public.profiles p where p.id = profile_id and (p.is_public or p.user_id = (select auth.uid()))));
create policy "add own entries" on public.entries for insert to authenticated
  with check (exists (select 1 from public.profiles p where p.id = profile_id and p.user_id = (select auth.uid())));
create policy "edit own entries" on public.entries for update to authenticated
  using (exists (select 1 from public.profiles p where p.id = profile_id and p.user_id = (select auth.uid())))
  with check (exists (select 1 from public.profiles p where p.id = profile_id and p.user_id = (select auth.uid())));
create policy "delete own entries" on public.entries for delete to authenticated
  using (exists (select 1 from public.profiles p where p.id = profile_id and p.user_id = (select auth.uid())));

-- entry_private: owner only
create policy "own private fields" on public.entry_private for all to authenticated
  using (exists (select 1 from public.entries e join public.profiles p on p.id = e.profile_id where e.id = entry_id and p.user_id = (select auth.uid())))
  with check (exists (select 1 from public.entries e join public.profiles p on p.id = e.profile_id where e.id = entry_id and p.user_id = (select auth.uid())));

-- replays: follow their entry
create policy "replays readable" on public.replays for select to anon, authenticated
  using (exists (select 1 from public.entries e join public.profiles p on p.id = e.profile_id where e.id = entry_id and (p.is_public or p.user_id = (select auth.uid()))));
create policy "write own replays" on public.replays for all to authenticated
  using (exists (select 1 from public.entries e join public.profiles p on p.id = e.profile_id where e.id = entry_id and p.user_id = (select auth.uid())))
  with check (exists (select 1 from public.entries e join public.profiles p on p.id = e.profile_id where e.id = entry_id and p.user_id = (select auth.uid())));

-- goals: public goals on public profiles, plus your own
create policy "goals readable" on public.goals for select to anon, authenticated
  using (exists (select 1 from public.profiles p where p.id = profile_id and (p.user_id = (select auth.uid()) or (p.is_public and visibility = 'Public'))));
create policy "write own goals" on public.goals for all to authenticated
  using (exists (select 1 from public.profiles p where p.id = profile_id and p.user_id = (select auth.uid())))
  with check (exists (select 1 from public.profiles p where p.id = profile_id and p.user_id = (select auth.uid())));

-- settings: read-only for the site
create policy "settings readable" on public.settings for select to anon, authenticated using (true);
