-- Up to four titles someone picks for the top of their profile, kept in order as title ids.
alter table public.profiles add column favorites text[] not null default '{}'
  constraint profiles_favorites_check check (cardinality(favorites) <= 4 and array_position(favorites, null) is null);

-- How someone's profile and public page look: {"tape", "paper", "ink", "shape", "initials"}. A choice that's missing is the standard one.
-- The site knows which choices there are, and shows the standard one for anything it doesn't know.
alter table public.profiles add column page_style jsonb not null default '{}'
  constraint profiles_page_style_check check (jsonb_typeof(page_style) = 'object' and octet_length(page_style::text) <= 200);

-- As in 20261222160000_shared_logs.sql, plus the page's look and the favorites that are still in the log.
create or replace function public.shared_log(name text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'username', p.username, 'bio', p.bio, 'since', p.since, 'page_style', p.page_style,
    'favorites', coalesce((
      select jsonb_agg(f.id order by f.n) from unnest(p.favorites) with ordinality f(id, n)
      where exists (select 1 from public.entries e where e.profile_id = p.id and e.title_id = f.id)), '[]'::jsonb),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', e.title_id, 'title_id', e.title_id, 'status', e.status, 'progress', e.progress, 'progress_unit', e.progress_unit,
          'started', e.started, 'finished', e.finished, 'rating', e.rating, 'recommended', e.recommended,
          'review', e.review, 'review_date', e.review_date, 'added_at', e.added_at,
          'notes', case when p.notes_public then e.notes end,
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
