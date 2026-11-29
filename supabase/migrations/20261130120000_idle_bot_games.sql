-- Bot games have no clock, so they never time out and `close_stale_games`
-- deliberately skips them: a tab that was closed in the middle of one has lost
-- nothing, and the ladder offers the game back. The other side of that rule is that
-- nothing ever closes them, so every abandoned bot game stays `active` forever and
-- the ladder's read has to grow with the whole history.
--
-- This closes them after a stretch with no authenticated poll, and keeps the game
-- itself: reopening it later resumes the same room, same moves, same position. The
-- close is a bookkeeping step, not a result, so it is a `draw` with an `aborted:`
-- reason — the same shape `close_previous_bot_games` uses — which also keeps the
-- history and analysis from treating it as a real draw.

CREATE OR REPLACE FUNCTION public.close_idle_bot_games(
  p_idle_after interval DEFAULT '00:30:00'::interval,
  p_batch_limit integer DEFAULT 500
)
RETURNS integer
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  with idle as (
    select g.room_id
      from public.games g
     where coalesce(g.opponent_is_bot, false)
       and g.status = 'active'
       -- `game_sessions.last_seen_at` is rewritten by every authenticated poll, so a
       -- closed tab stops refreshing it and a page left open does not. The bot has no
       -- session of its own; the player's poll is the liveness signal.
       and not exists (
         select 1
           from public.game_sessions s
          where s.room_id = g.room_id
            and s.last_seen_at > now() - greatest(
                  coalesce(p_idle_after, interval '30 minutes'),
                  interval '1 minute'
                )
       )
     order by g.updated_at
     limit greatest(coalesce(p_batch_limit, 500), 1)
  ),
  closed as (
    update public.games g
       set status = 'draw',
           winner = null,
           draw_reason = 'aborted: idle bot game',
           updated_at = now()
      from idle
     where g.room_id = idle.room_id
    returning g.room_id
  )
  select count(*)::integer from closed;
$function$
;

-- Resume is the point of keeping the row: flip the idle close back to active, keep
-- the moves, and clear the bookkeeping the close left behind (`ended_at` is set by
-- `mark_game_ended` on the way into `draw`). Only the idle reason is reversible —
-- a replaced game and a real result are history.
CREATE OR REPLACE FUNCTION public.reopen_bot_game(p_room_id text, p_client_id text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if p_room_id is null or p_room_id = '' or p_client_id is null or p_client_id = '' then
    return false;
  end if;

  perform 1
     from public.games g
    where g.room_id = p_room_id
      and coalesce(g.opponent_is_bot, false)
      and g.status = 'draw'
      and g.draw_reason = 'aborted: idle bot game'
      and exists (
        select 1
          from public.game_sessions s
         where s.room_id = g.room_id
           and s.client_id = p_client_id
           and s.color = 'white'
      )
     for update;

  if not found then
    return false;
  end if;

  update public.games
     set status = 'active',
         winner = null,
         draw_reason = null,
         ended_at = null,
         updated_at = now()
   where room_id = p_room_id;

  -- Reopening is the first sign of life after the pause. Without this the sweep
  -- still sees the same stale session and can pause the game again before the
  -- room's first poll refreshes it.
  update public.game_sessions
     set last_seen_at = now()
   where room_id = p_room_id
     and client_id = p_client_id;

  -- One live bot game per browser, the same rule choosing a new opponent follows.
  -- Resuming an older game is still choosing which game to play, and leaving the
  -- other one active would put two tables in the ladder's list with no way to tell
  -- which one a "continue" meant.
  update public.games g
     set status = 'draw',
         winner = null,
         draw_reason = coalesce(g.draw_reason, 'aborted: replaced by a new bot game'),
         updated_at = now()
    from public.game_sessions s
   where s.room_id = g.room_id
     and s.client_id = p_client_id
     and coalesce(g.opponent_is_bot, false)
     and g.status = 'active'
     and g.room_id <> p_room_id;

  return true;
end;
$function$
;

-- The ladder reads what it can offer back: active games and the ones this sweep just
-- paused. A paused game is still the player's unfinished game, and hiding it would be
-- the same as losing their place.
CREATE OR REPLACE FUNCTION public.list_open_bot_games(p_client_id text, p_limit integer DEFAULT 5)
 RETURNS TABLE(room_id text, bot_rating integer, opponent_name text, ply integer, updated_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select
    g.room_id,
    g.bot_rating,
    g.black_player ->> 'name',
    (select count(*)::integer from public.game_moves m where m.room_id = g.room_id),
    g.updated_at
  from public.games g
  join public.game_sessions s
    on s.room_id = g.room_id
   and s.client_id = p_client_id
 where coalesce(g.opponent_is_bot, false)
   and (
     g.status = 'active'
     or (g.status = 'draw' and g.draw_reason = 'aborted: idle bot game')
   )
   and s.color = 'white'
 group by g.room_id, g.bot_rating, g.black_player, g.updated_at, g.status
 -- A live game is what the player is actually playing; a paused one is offered only
 -- when there is no live game to continue.
 order by (g.status = 'active') desc, g.updated_at desc
 limit greatest(coalesce(p_limit, 5), 1);
$function$
;

-- Supabase's default privileges grant EXECUTE to anon/authenticated explicitly, so
-- revoking from PUBLIC alone would leave them callable through PostgREST.
revoke all on function public.close_idle_bot_games(interval, integer) from public, anon, authenticated;
grant execute on function public.close_idle_bot_games(interval, integer) to service_role;

revoke all on function public.reopen_bot_game(text, text) from public, anon, authenticated;
grant execute on function public.reopen_bot_game(text, text) to service_role;

-- The ladder route reads this with the service-role client, so it does not need to
-- be callable by anon/authenticated through PostgREST.
revoke all on function public.list_open_bot_games(text, integer) from public, anon, authenticated;
grant execute on function public.list_open_bot_games(text, integer) to service_role;
