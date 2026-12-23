-- Saves the order of someone's Up next queue in one go: the first id becomes number 1, the next number 2, and so on.
-- It runs as the person who calls it, so the usual rules apply and nobody can reorder another person's queue.
create function public.save_queue(ids text[]) returns void
language sql security invoker set search_path = '' as $$
  update public.entries e set up_next = q.n
  from unnest(save_queue.ids) with ordinality as q(id, n)
  where e.id = q.id and e.up_next is distinct from q.n;
$$;
revoke execute on function public.save_queue(text[]) from public, anon;
grant execute on function public.save_queue(text[]) to authenticated;
