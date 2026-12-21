-- rls_auto_enable() is the helper behind the "ensure_rls" event trigger, which turns on
-- row-level security for every new table. The database runs it by itself; nobody needs to
-- call it from the website, so visitors and signed-in users lose the right to call it.
revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
