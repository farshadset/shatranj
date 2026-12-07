-- Retention for the engine's answer cache.
--
-- Every reviewed position writes a row here (~1 KB with its move list), and a
-- position is rarely asked for twice after its game is old. Left alone, the
-- cache only grows: a busy day of reviews is tens of megabytes, against a
-- 500 MB free database. Deleting an answer costs nothing but a re-search if
-- somebody asks for the same position again, so old rows are simply dropped.
--
-- Batched, like the client-event retention, so one sweep cannot hold a long
-- transaction on the shared database.

create index if not exists engine_answers_computed_at_idx
  on public.engine_answers (computed_at);

create or replace function public.prune_engine_answers(
  p_retain_days integer default 30,
  p_batch_limit integer default 2000
)
returns integer
language plpgsql
security definer
set search_path = public
as $function$
declare
  removed integer;
  retain interval := make_interval(days => greatest(1, coalesce(p_retain_days, 30)));
  batch integer := greatest(1, least(coalesce(p_batch_limit, 2000), 10000));
begin
  delete from public.engine_answers a
   where a.ctid in (
     select b.ctid
       from public.engine_answers b
      where b.computed_at < now() - retain
      order by b.computed_at
      limit batch
   );

  get diagnostics removed = row_count;
  return removed;
end;
$function$;

revoke all on function public.prune_engine_answers(integer, integer) from public, anon, authenticated;
grant execute on function public.prune_engine_answers(integer, integer) to service_role;
