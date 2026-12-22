-- Games can be tracked by hours played instead of a percentage. Empty means the medium's usual unit.
alter table public.entries add column progress_unit text check (progress_unit in ('%', 'hours'));
