-- Notes and title reports people send from the site: "Leave a note" and "Something wrong?".
-- Nobody can read or change this table through the site. The person who runs Log Notes reads it in Supabase, under Table Editor > feedback.
create table public.feedback (
  id bigint generated always as identity primary key,
  sent_at timestamptz not null default now(),
  done boolean not null default false,
  kind text not null check (kind in ('Bug','Idea','Just saying hi','Wrong or missing cover','Wrong details','Duplicate title','Something else')),
  note text check (char_length(note) between 1 and 2000),
  about text,
  sent_by text,
  title_id text references public.titles(id) on delete set null,
  user_id uuid references auth.users(id) on delete set null
);
comment on table public.feedback is 'Notes and title reports sent from the site. Only send_feedback() writes here.';
comment on column public.feedback.done is 'For whoever reads these: tick it once it has been dealt with.';
comment on column public.feedback.about is 'The title a report is about, as it was named when the report was sent.';
comment on column public.feedback.sent_by is 'The name of the sender''s log when it was sent. Empty if they had none yet.';
create index feedback_user_id_idx on public.feedback (user_id, sent_at);
create index feedback_title_id_idx on public.feedback (title_id);
create index feedback_sent_at_idx on public.feedback (sent_at);

alter table public.feedback enable row level security;   -- with no policies on purpose: closed to everyone but the owner of the project
revoke all on public.feedback from public, anon, authenticated;

-- Saves a note, or a report about a title. Guests can send too. Gives back 'sent', or 'later' when someone has sent 5 in the last hour
-- or 20 in the last day, or when the whole site has sent 300 in the last day.
create function public.send_feedback(kind text, note text default null, title_id text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  words text := nullif(btrim(send_feedback.note, E' \t\r\n'), '');
  report boolean := send_feedback.title_id is not null;
  named text;
begin
  if me is null then raise exception 'Log in to send this.' using errcode = '42501'; end if;
  if send_feedback.kind is null or send_feedback.kind <> all (case when report
      then array['Wrong or missing cover','Wrong details','Duplicate title','Something else']
      else array['Bug','Idea','Just saying hi'] end) then
    raise exception 'Unknown kind of note.' using errcode = '22023';
  end if;
  if words is null and (not report or send_feedback.kind = 'Something else') then raise exception 'The note is empty.' using errcode = '22023'; end if;
  if char_length(words) > 2000 then raise exception 'The note is too long.' using errcode = '22023'; end if;
  if report then
    select t.title || ' (' || t.media_type || ')' into named from public.titles t where t.id = send_feedback.title_id;
    if named is null then raise exception 'That title isn''t in the catalog.' using errcode = '22023'; end if;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('send_feedback'));   -- one at a time, so sending many at once can't get past the limits
  if (select count(*) from public.feedback f where f.user_id = me and f.sent_at > now() - interval '1 hour') >= 5
    or (select count(*) from public.feedback f where f.user_id = me and f.sent_at > now() - interval '1 day') >= 20
    or (select count(*) from public.feedback f where f.sent_at > now() - interval '1 day') >= 300 then
    return 'later';
  end if;

  insert into public.feedback (kind, note, about, sent_by, title_id, user_id)
  values (send_feedback.kind, words, named, (select p.username from public.profiles p where p.user_id = me), send_feedback.title_id, me);
  return 'sent';
end
$$;
revoke execute on function public.send_feedback(text, text, text) from public, anon;
grant execute on function public.send_feedback(text, text, text) to authenticated;
