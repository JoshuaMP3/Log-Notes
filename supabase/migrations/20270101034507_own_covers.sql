-- A cover someone picked for a title in their own log: another poster from TMDB, or a link to a picture. The catalog's cover stays the same for everyone else.
-- No spaces, quotes or angle brackets, so the link can't end early where a page puts it in its code. The website writes those as %20, %27 and so on.
alter table public.entries add column own_cover text check (own_cover ~ '^https://[^[:space:]"''<>\\]+$' and length(own_cover) <= 2000);
comment on column public.entries.own_cover is 'The cover this person picked for the title. Empty means the one in titles.cover_url.';

-- The public page shows the covers its owner picked. Otherwise the same as in 20261231143533_next_additions.sql.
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
          'titles', to_jsonb(t) - 'created_by' - 'cover_drive_file_id' || case when e.own_cover is null then '{}'::jsonb else jsonb_build_object('cover_url', e.own_cover) end,
          'replays', coalesce((
            select jsonb_agg(jsonb_build_object('entry_id', e.title_id, 'run_no', r.run_no, 'status', r.status, 'finished', r.finished, 'updated_rating', r.updated_rating) order by r.run_no)
            from public.replays r where r.entry_id = e.id), '[]'::jsonb)
        ) order by e.added_at desc)
      from public.entries e join public.titles t on t.id = e.title_id
      where e.profile_id = p.id), '[]'::jsonb))
  from public.profiles p
  where p.is_public and lower(p.username) = lower(btrim(shared_log.name));
$$;
