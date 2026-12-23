-- Bringing in a log from another app or from a backup.
-- Everything one import adds carries the same import_id, so Undo removes exactly that and nothing else.
-- imported_at says when it came in. What happened before then isn't news on Home and doesn't count in backlog goals.
alter table public.entries add column import_id uuid, add column imported_at timestamptz;
alter table public.goals add column import_id uuid;
