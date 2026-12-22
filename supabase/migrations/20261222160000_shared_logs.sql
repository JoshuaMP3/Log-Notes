-- A public log can be opened by anyone through its link, and only through this one function.
-- It returns the parts meant for sharing. Everything else in the tables is readable by its owner only.

-- Notes are shared only if the owner says so. Off for everyone to begin with, public logs included.
alter table public.profiles add column notes_public boolean not null default false;

-- "Josh" and "josh" are the same name, so a link can't lead to the wrong person.
create unique index profiles_username_lower_idx on public.profiles (lower(username));

-- Gives back nothing for a private log and for a name nobody uses, so a link never tells the two apart.
-- Left out on purpose: goals, target prices, stores, copies, tags, priorities, the queue, replay comments and account ids.
create function public.shared_log(name text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'username', p.username, 'bio', p.bio, 'since', p.since,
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
revoke execute on function public.shared_log(text) from public;
grant execute on function public.shared_log(text) to anon, authenticated;

-- The sign-up page says whether a name is free. It looks at public logs only, as before.
create function public.name_in_use(name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.is_public and lower(p.username) = lower(btrim(name_in_use.name)));
$$;
revoke execute on function public.name_in_use(text) from public;
grant execute on function public.name_in_use(text) to anon, authenticated;

-- From here on, people read their own rows and nobody else's.
drop policy "profiles readable" on public.profiles;
create policy "read own profile" on public.profiles for select to authenticated
  using (user_id = (select auth.uid()));

drop policy "entries readable" on public.entries;
create policy "read own entries" on public.entries for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = profile_id and p.user_id = (select auth.uid())));

drop policy "replays readable" on public.replays;
create policy "read own replays" on public.replays for select to authenticated
  using (exists (select 1 from public.entries e join public.profiles p on p.id = e.profile_id where e.id = entry_id and p.user_id = (select auth.uid())));

drop policy "goals readable" on public.goals;
create policy "read own goals" on public.goals for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = profile_id and p.user_id = (select auth.uid())));
