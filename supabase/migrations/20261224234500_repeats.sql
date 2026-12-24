-- Rewatches, rereads and replays (the replays table).

-- 1. Someone may only remember the year, as with the first time: see entries.finished.
alter table public.replays alter column finished type text using to_char(finished, 'YYYY-MM-DD');
alter table public.replays add constraint replays_finished_check check (finished is null or finished ~ '^\d{4}(-\d{2}-\d{2})?$');
comment on column public.replays.finished is 'A full date (YYYY-MM-DD) or just a year (YYYY).';

-- 2. They count toward goals, unless someone turns that off for a goal.
alter table public.goals add column count_repeats boolean not null default true;
comment on column public.goals.count_repeats is 'Whether rewatches, rereads and replays count. Goals about the backlog never count them.';
