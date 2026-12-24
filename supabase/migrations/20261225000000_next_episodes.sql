-- When the next episode of a show is out, for "Coming soon" on Home. The daily job asks TMDB, and a show someone adds brings its own.
alter table public.titles add column next_episode jsonb
  constraint titles_next_episode_check check (next_episode is null or coalesce(
    jsonb_typeof(next_episode) = 'object' and jsonb_typeof(next_episode->'episode') = 'number' and next_episode->>'date' ~ '^\d{4}-\d\d-\d\d'
    and octet_length(next_episode::text) <= 150, false));
comment on column public.titles.next_episode is 'TV: {"season", "episode", "date"} of the next one to come out. Empty when no date is known.';

-- Saves what the daily job found: {"title id": {"season", "episode", "date"} or null}.
create function public.save_next_episodes(found jsonb) returns void
language sql set search_path = '' as $$
  update public.titles t set next_episode = nullif(f.value, 'null'::jsonb)
  from jsonb_each(found) f
  where t.id = f.key and t.next_episode is distinct from nullif(f.value, 'null'::jsonb);
$$;
revoke execute on function public.save_next_episodes(jsonb) from public, anon, authenticated;
grant execute on function public.save_next_episodes(jsonb) to service_role;
