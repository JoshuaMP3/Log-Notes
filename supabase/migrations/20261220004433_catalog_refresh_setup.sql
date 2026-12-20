create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- One catalog row per title at its source (TMDB id, IGDB id, Steam app id...).
create unique index titles_source_uidx on public.titles (media_type, source, source_id);

-- A log of each catalog refresh, readable in the dashboard (no API access).
create table public.catalog_sync_runs (
  id bigint generated always as identity primary key,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  movies_added integer not null default 0,
  games_added integer not null default 0,
  dates_updated integer not null default 0,
  skipped text[] not null default '{}',
  errors text[] not null default '{}'
);
alter table public.catalog_sync_runs enable row level security;

-- A random token, kept in Vault, that the scheduler sends so only it can start a refresh.
select vault.create_secret('https://gzoeoeforgbeglzhianu.supabase.co', 'project_url', 'Log Notes project URL for scheduled jobs');
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'catalog_cron_token', 'Lets the scheduler start the refresh-catalog function');

create function public.catalog_token_ok(token text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'catalog_cron_token' and decrypted_secret = token)
$$;
revoke execute on function public.catalog_token_ok(text) from public, anon, authenticated;
grant execute on function public.catalog_token_ok(text) to service_role;

-- Release rules, the same as the sheet's:
--  Planned or Wishlist titles with a future (or TBA) release date move to Coming Soon.
--  On release day, Coming Soon moves to Planned if Access is Owned (a preorder), otherwise Wishlist.
create schema if not exists private;
create function private.apply_release_rules() returns void
language plpgsql set search_path = '' as $$
begin
  update public.entries e set status = 'Coming Soon'
  from public.titles t
  where t.id = e.title_id and e.status in ('Planned','Wishlist')
    and (t.release_date = 'TBA' or (t.release_date ~ '^\d{4}-\d{2}-\d{2}$' and t.release_date::date > current_date));

  update public.entries e set status = case when e.access = 'Owned' then 'Planned' else 'Wishlist' end
  from public.titles t
  where t.id = e.title_id and e.status = 'Coming Soon'
    and t.release_date ~ '^\d{4}-\d{2}-\d{2}$' and t.release_date::date <= current_date;
end $$;

insert into public.settings (key, value) values ('catalog_sync', '{"tmdb_page": 1, "igdb_offset": 0}'::jsonb)
on conflict (key) do nothing;
