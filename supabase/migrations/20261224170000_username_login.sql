-- Logging in with a username. The `login` Edge Function turns the username into the account's email and checks the password with it.
-- The email never leaves the server, and nobody but that function can call username_login().

-- Recent tries, so passwords can't be guessed one after another. Tries are dropped after an hour, or when the log-in works.
create table public.login_tries (
  id bigint generated always as identity primary key,
  name text not null check (char_length(name) <= 40),
  tried_at timestamptz not null default now()
);
comment on table public.login_tries is 'Usernames people tried to log in with in the last hour. Only the login Edge Function uses this.';
create index login_tries_name_idx on public.login_tries (name, tried_at);
create index login_tries_tried_at_idx on public.login_tries (tried_at);
alter table public.login_tries enable row level security;   -- with no policies on purpose: closed to everyone but the server
revoke all on public.login_tries from public, anon, authenticated;

-- Notes the try, then gives back {email}, which is null when no account with an email has that name.
-- Gives back {wait: true} after 20 tries for one name in an hour, or 1,000 for the whole site.
create function public.username_login(name text) returns jsonb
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
  return jsonb_build_object('email', (select nullif(u.email, '')
    from public.profiles p join auth.users u on u.id = p.user_id
    where lower(p.username) = who and not u.is_anonymous));
end
$$;
revoke execute on function public.username_login(text) from public, anon, authenticated;
grant execute on function public.username_login(text) to service_role;
