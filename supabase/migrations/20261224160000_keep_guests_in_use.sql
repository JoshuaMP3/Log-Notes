-- Guest logs are deleted after 30 days without a visit. Before this, it was 30 days after the guest started,
-- even if the log was still in use.
-- Opening the site renews a guest's sign-in, which Supabase records on the user and the session. Changes to the log count too.
-- Profiles go first (their entries, replays and goals go with them), then the guest sign-ins.
-- The daily job from 20261220040000_guest_accounts.sql keeps calling this function.
create or replace function public.delete_old_guests()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  cutoff constant timestamptz := now() - interval '30 days';
  gone uuid[];
begin
  select array_agg(u.id) into gone
    from auth.users u
    where u.is_anonymous
      and greatest(u.created_at, u.updated_at, u.last_sign_in_at) < cutoff
      and not exists (select 1 from auth.sessions s
        where s.user_id = u.id and greatest(s.created_at, s.updated_at) >= cutoff)
      and not exists (select 1 from public.profiles p join public.entries e on e.profile_id = p.id
        where p.user_id = u.id and e.updated_at >= cutoff);
  delete from public.profiles where user_id = any(gone);
  delete from auth.users where id = any(gone);
end
$$;
