-- Checking and changing usernames.

-- 1. From here on a username is letters, numbers and underscores, the same rule the website uses, so it works for logging in and in links.
-- Not checked for names saved before this.
alter table public.profiles add constraint profiles_username_letters check (username ~ '^[A-Za-z0-9_]{1,40}$') not valid;

-- 2. Whether someone else already has this name, whatever the capitals. It used to look at public logs only, so the name of a private or
-- guest log seemed free and the new account ended up without one. It says nothing about whose it is.
create or replace function public.name_in_use(name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p
    where lower(p.username) = lower(btrim(name_in_use.name))
      and not coalesce(p.user_id = (select auth.uid()), false));   -- your own name is yours to respell
$$;

-- 3. A new account gets its name and log once its email is confirmed, not before. Otherwise a sign-up with a mistyped email would keep
-- the name forever, also from the person who tries again. If someone else took the name in between, the website asks for another.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email_confirmed_at is not null and coalesce(new.raw_user_meta_data->>'username', '') <> '' then
    insert into public.profiles (user_id, username, is_public)
    values (
      new.id,
      left(new.raw_user_meta_data->>'username', 40),
      coalesce((new.raw_user_meta_data->>'is_public')::boolean, true)
    )
    on conflict do nothing;
  end if;
  return new;
exception when others then
  -- never block a sign-up because of the profile; the website can create it later
  return new;
end
$$;
-- The trigger from the first migration covers accounts that need no confirming. This one covers the rest.
create trigger on_auth_user_confirmed after update of email_confirmed_at on auth.users
  for each row when (old.email_confirmed_at is null and new.email_confirmed_at is not null)
  execute function public.handle_new_user();

-- 4. Logging in with a username before confirming the email should still say "Confirm your email first", so it also looks at the name
-- an unconfirmed account asked for. Otherwise the same as in 20261224170000_username_login.sql.
create or replace function public.username_login(name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  who text := lower(btrim(username_login.name));
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('username_login'));   -- one at a time, so trying many at once can't get past the limits
  delete from public.login_tries t where t.tried_at < now() - interval '1 hour';
  if (select count(*) from public.login_tries t where t.name = who) >= 20
    or (select count(*) from public.login_tries) >= 1000 then
    return jsonb_build_object('wait', true);
  end if;
  insert into public.login_tries (name) values (who);
  return jsonb_build_object('email', coalesce(
    (select nullif(u.email, '') from public.profiles p join auth.users u on u.id = p.user_id
      where lower(p.username) = who and not u.is_anonymous),
    (select u.email from auth.users u
      where u.email_confirmed_at is null and not u.is_anonymous and nullif(u.email, '') is not null
        and lower(u.raw_user_meta_data->>'username') = who
      order by u.created_at desc limit 1)));
end
$$;
