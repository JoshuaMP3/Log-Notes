-- Guest accounts (Supabase anonymous sign-ins).
-- Guests use the "authenticated" role like everyone else; their sign-in token carries is_anonymous = true.
-- These "restrictive" rules are added on top of the existing ones, so guests get everything members get, minus:
--   1. adding titles to the shared catalog, or editing catalog titles
--   2. making their notebook public (guest notebooks stay private)
-- When a guest adds an email and confirms it, is_anonymous becomes false and these limits stop applying.

create policy "guests cannot add catalog titles" on public.titles
  as restrictive for insert to authenticated
  with check (coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false) = false);

create policy "guests cannot edit catalog titles" on public.titles
  as restrictive for update to authenticated
  using (coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false) = false);

create policy "guest notebooks stay private (new)" on public.profiles
  as restrictive for insert to authenticated
  with check (coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false) = false or is_public = false);

create policy "guest notebooks stay private (edit)" on public.profiles
  as restrictive for update to authenticated
  using (true)
  with check (coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false) = false or is_public = false);

-- Guest notebooks are deleted 30 days after the guest started, unless they added an email by then.
-- Profiles go first (their entries, replays and goals go with them), then the guest sign-ins.
create or replace function public.delete_old_guests()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.profiles p
    using auth.users u
    where p.user_id = u.id and u.is_anonymous and u.created_at < now() - interval '30 days';
  delete from auth.users
    where is_anonymous and created_at < now() - interval '30 days';
end
$$;
revoke execute on function public.delete_old_guests() from public, anon, authenticated;

select cron.schedule('delete-old-guests', '23 11 * * *', 'select public.delete_old_guests()');
