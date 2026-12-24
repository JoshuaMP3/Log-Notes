-- Deleting an account from the site, and writing to whoever runs Log Notes from the Help page without logging in.

-- 1. The Help page's messages land in the same table as the notes and reports from inside the site.
alter table public.feedback add column reply_to text check (char_length(reply_to) <= 254);
comment on column public.feedback.reply_to is 'Where to write back. Only filled in for messages from the Help page.';
create index feedback_reply_to_idx on public.feedback (reply_to, sent_at) where reply_to is not null;
alter table public.feedback drop constraint feedback_kind_check;
alter table public.feedback add constraint feedback_kind_check check (kind in ('Bug','Idea','Just saying hi','Wrong or missing cover','Wrong details','Duplicate title','Something else',
  'I can’t log in or sign up','Something isn’t working','My data or privacy','Report a public log'));

-- Saves a message from the Help page. Anyone can send one. Gives back 'sent', or 'later' after 3 in an hour from one email, or 50 in a day from everyone.
create function public.send_message(email text, about text, message text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  back text := lower(btrim(send_message.email));
  words text := nullif(btrim(send_message.message, E' \t\r\n'), '');
begin
  if back is null or char_length(back) > 254 or back !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then raise exception 'That email doesn''t look right.' using errcode = '22023'; end if;
  if send_message.about is null or send_message.about <> all (array['I can’t log in or sign up','Something isn’t working','My data or privacy','Report a public log','Something else']) then
    raise exception 'Unknown kind of message.' using errcode = '22023';
  end if;
  if words is null then raise exception 'The message is empty.' using errcode = '22023'; end if;
  if char_length(words) > 2000 then raise exception 'The message is too long.' using errcode = '22023'; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('send_message'));   -- one at a time, so sending many at once can't get past the limits
  if (select count(*) from public.feedback f where f.reply_to = back and f.sent_at > now() - interval '1 hour') >= 3
    or (select count(*) from public.feedback f where f.reply_to is not null and f.sent_at > now() - interval '1 day') >= 50 then
    return 'later';
  end if;

  insert into public.feedback (kind, note, reply_to, sent_by, user_id)
  values (send_message.about, words, back, (select p.username from public.profiles p where p.user_id = me), me);
  return 'sent';
end
$$;
revoke execute on function public.send_message(text, text, text) from public;
grant execute on function public.send_message(text, text, text) to anon, authenticated;

-- 2. Deletes the account of whoever is logged in, guests too. The log goes with the profile: entries, replays, goals and private notes.
-- Titles they added to the catalog and notes they sent stay, without their name or email.
create function public.delete_my_account() returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  mail text;
begin
  if me is null then raise exception 'Log in first.' using errcode = '42501'; end if;
  select nullif(lower(u.email), '') into mail from auth.users u where u.id = me;
  update public.feedback f set sent_by = null, reply_to = null where f.user_id = me or f.reply_to = mail;
  delete from public.profiles p where p.user_id = me;
  delete from auth.users u where u.id = me;
end
$$;
revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- 3. The daily clean-up of guest logs takes the name off their notes too. Otherwise the same as in 20261224160000_keep_guests_in_use.sql.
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
  update public.feedback f set sent_by = null, reply_to = null where f.user_id = any(gone);
  delete from public.profiles where user_id = any(gone);
  delete from auth.users where id = any(gone);
end
$$;
