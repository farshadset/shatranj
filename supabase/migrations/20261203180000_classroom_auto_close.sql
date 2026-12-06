-- An open classroom costs a held long-poll per participant, so a class whose coach
-- has gone away is not idle in the way a finished game is: it keeps connections and
-- wake-ups flowing for a board nobody is teaching. The host participant row is the
-- liveness signal; every authenticated snapshot or heartbeat rewrites its
-- `last_seen_at`. A host who chooses "خروج از کلاس" is marked offline immediately and
-- the class stays open for the remaining students until this sweep reaches it.
--
-- The sweep deletes the room, and the existing foreign keys cascade participants and
-- events. Bounded batches keep a backlog from holding one transaction open; the
-- classroom prune route calls it repeatedly until a page comes back short.

create or replace function public.close_abandoned_classrooms(
  p_idle_after interval default '00:30:00'::interval,
  p_batch_limit integer default 200
)
returns integer
language plpgsql
security definer
set search_path = public
as $function$
declare
  removed integer;
  idle_after interval := greatest(
    coalesce(p_idle_after, interval '30 minutes'),
    interval '5 minutes'
  );
  page_size integer := greatest(1, least(coalesce(p_batch_limit, 200), 1000));
begin
  with abandoned as (
    select r.room_id
      from public.classroom_rooms r
     -- Creation inserts the room and the host row in two statements. The grace
     -- window keeps a sweep that lands between them from deleting the room out
     -- from under its own creator.
     where r.created_at < now() - interval '5 minutes'
       and not exists (
       select 1
         from public.classroom_participants p
        where p.room_id = r.room_id
          and p.role = 'host'
          and p.last_seen_at > now() - idle_after
     )
     order by r.updated_at, r.room_id
     limit page_size
  )
  delete from public.classroom_rooms r
   using abandoned a
   where r.room_id = a.room_id;

  get diagnostics removed = row_count;
  return removed;
end;
$function$;

revoke all on function public.close_abandoned_classrooms(interval, integer)
  from public, anon, authenticated;
grant execute on function public.close_abandoned_classrooms(interval, integer)
  to service_role;
