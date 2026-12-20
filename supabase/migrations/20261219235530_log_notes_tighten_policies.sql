-- The sign-up trigger should only ever run as a trigger, never be called through the API.
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- Split the "for all" write policies so reads are checked by one policy only.
drop policy "write own replays" on public.replays;
create policy "add own replays" on public.replays for insert to authenticated
  with check (exists (select 1 from public.entries e join public.profiles p on p.id = e.profile_id where e.id = entry_id and p.user_id = (select auth.uid())));
create policy "edit own replays" on public.replays for update to authenticated
  using (exists (select 1 from public.entries e join public.profiles p on p.id = e.profile_id where e.id = entry_id and p.user_id = (select auth.uid())))
  with check (exists (select 1 from public.entries e join public.profiles p on p.id = e.profile_id where e.id = entry_id and p.user_id = (select auth.uid())));
create policy "delete own replays" on public.replays for delete to authenticated
  using (exists (select 1 from public.entries e join public.profiles p on p.id = e.profile_id where e.id = entry_id and p.user_id = (select auth.uid())));

drop policy "write own goals" on public.goals;
create policy "add own goals" on public.goals for insert to authenticated
  with check (exists (select 1 from public.profiles p where p.id = profile_id and p.user_id = (select auth.uid())));
create policy "edit own goals" on public.goals for update to authenticated
  using (exists (select 1 from public.profiles p where p.id = profile_id and p.user_id = (select auth.uid())))
  with check (exists (select 1 from public.profiles p where p.id = profile_id and p.user_id = (select auth.uid())));
create policy "delete own goals" on public.goals for delete to authenticated
  using (exists (select 1 from public.profiles p where p.id = profile_id and p.user_id = (select auth.uid())));
