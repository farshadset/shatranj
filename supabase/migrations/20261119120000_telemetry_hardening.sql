-- Retention used to be one DELETE in one transaction. A table that grew during
-- an incident could exceed the authenticator's 30s statement timeout and roll
-- the whole delete back, leaving the backlog in place. This function removes one
-- bounded page; the prune route calls it repeatedly so each page commits before
-- the next one starts.
create or replace function public.prune_client_events_batch(
  p_retain_days integer default 30,
  p_batch_size integer default 2000
)
returns integer
language plpgsql
security definer
set search_path = public
as $function$
declare
  removed integer;
  batch_size integer := greatest(1, least(coalesce(p_batch_size, 2000), 10000));
begin
  delete from public.client_events
   where id in (
     select id
       from public.client_events
      where created_at < now() - make_interval(days => greatest(1, coalesce(p_retain_days, 30)))
      order by created_at, id
      limit batch_size
   );
  get diagnostics removed = row_count;
  return removed;
end;
$function$;

revoke all on function public.prune_client_events_batch(integer, integer)
  from public, anon, authenticated;
grant execute on function public.prune_client_events_batch(integer, integer) to service_role;

-- The old one-argument entry point stays for callers that already know it, but
-- it now removes at most one bounded page instead of attempting the whole table
-- in a single transaction.
create or replace function public.prune_client_events(p_retain_days integer default 30)
returns integer
language sql
security definer
set search_path = public
as $function$
  select public.prune_client_events_batch(p_retain_days, 10000);
$function$;

revoke all on function public.prune_client_events(integer) from public, anon, authenticated;
grant execute on function public.prune_client_events(integer) to service_role;
