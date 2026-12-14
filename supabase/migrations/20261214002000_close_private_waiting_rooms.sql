-- Starting a new game ends the old invite link.
--
-- A private waiting room is a link for a friend, with no deadline of its own.
-- Once its host is in another game the link must stop seating people into an
-- empty room, but the row and its session are kept: the friend who opens the
-- link is told where the host went instead of being dropped on the home page.
-- The row is closed rather than deleted for exactly that reason, which is also
-- why this does not reuse abandonWaitingRoom.
--
-- Version is bumped like every other external close, so a page still holding
-- the room in memory adopts the closed row instead of writing over it.

create or replace function public.close_private_waiting_rooms(p_client_id text)
 returns integer
 language sql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
  with closed as (
    update public.games g
       set status = 'draw',
           winner = null,
           draw_reason = coalesce(g.draw_reason, 'aborted: host started another game'),
           active_since = null,
           version = g.version + 1,
           updated_at = now()
     where g.status = 'waiting'
       and not coalesce(g.matchmaking_open, false)
       and not coalesce(g.lobby_open, false)
       and exists (
         select 1
           from public.game_sessions s
          where s.room_id = g.room_id
            and s.client_id = p_client_id
       )
    returning g.room_id
  )
  select count(*)::integer from closed;
$function$;

revoke all on function public.close_private_waiting_rooms(text) from public, anon, authenticated;
grant execute on function public.close_private_waiting_rooms(text) to service_role;

-- The function shape changed; make PostgREST see it without a restart.
notify pgrst, 'reload schema';
