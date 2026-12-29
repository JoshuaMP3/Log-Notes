-- Paperback now hears how far the log is, and may send those same chapters back. A chapter that's already counted no longer restarts a title
-- that's On Hold or Planned. Everything else in paperback_read() is as it was.
create or replace function public.paperback_read(log uuid, title text, chapter numeric, day date, may_finish boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  e public.entries;
  total numeric;
  reached numeric;
  done boolean;
begin
  select case when coalesce(t.unit, 'chapters') = 'chapters' and t.total > 0 then t.total end into total
    from public.titles t where t.id = paperback_read.title and t.media_type = 'Manga';
  if not found then raise exception 'No such manga.' using errcode = 'P0002'; end if;
  if chapter is null or not chapter between 0 and 9999 then return; end if;   -- some sources number chapters by date
  insert into public.entries (profile_id, title_id, status) values (log, paperback_read.title, 'Planned') on conflict (profile_id, title_id) do nothing;
  select * into e from public.entries x where x.profile_id = log and x.title_id = paperback_read.title for update;
  if e.status in ('Finished', 'Dropped') then return; end if;
  reached := least(greatest(chapter, coalesce(e.progress, 0)), coalesce(total, 9999));
  if reached < e.progress then reached := e.progress; end if;   -- an old total that's too low never takes chapters away
  done := may_finish and total is not null and chapter >= total;
  if not done and reached = e.progress and e.status in ('In Progress', 'Caught Up') then return; end if;
  if chapter <= e.progress and not (done and e.status in ('In Progress', 'Caught Up')) then return; end if;   -- already counted: On Hold stays On Hold
  update public.entries x set progress = reached, up_next = null, started = coalesce(x.started, day),
      status = case when done then 'Finished' when x.status = 'Caught Up' then x.status else 'In Progress' end,
      finished = case when done then to_char(day, 'YYYY-MM-DD') else x.finished end
    where x.id = e.id;
  insert into public.paperback_reads as r (profile_id, title_id, from_chapter, to_chapter, finished)
    values (log, paperback_read.title, e.progress, reached, done)
    on conflict (profile_id, title_id) do update set to_chapter = excluded.to_chapter, finished = excluded.finished, read_at = now(),
      from_chapter = case when r.read_at > now() - interval '12 hours' and r.to_chapter = excluded.from_chapter then r.from_chapter else excluded.from_chapter end;
end
$$;
