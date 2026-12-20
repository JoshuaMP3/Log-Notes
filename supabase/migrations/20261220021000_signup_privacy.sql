-- Sign-up now also carries the Public / Private choice from the website.
-- If the username is already taken, no profile is made; the website then asks for another name.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(new.raw_user_meta_data->>'username', '') <> '' then
    insert into public.profiles (user_id, username, is_public)
    values (
      new.id,
      left(new.raw_user_meta_data->>'username', 40),
      coalesce((new.raw_user_meta_data->>'is_public')::boolean, true)
    )
    on conflict (username) do nothing;
  end if;
  return new;
exception when others then
  -- never block a sign-up because of the profile; the website can create it later
  return new;
end
$$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
