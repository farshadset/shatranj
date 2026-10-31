-- Bot games have no clock, so they must never be recorded as a timeout.
--
-- `close_previous_bot_games` used to close the previous bot game as `timeout` with
-- no winner, and `close_stale_games` swept abandoned bot games the same way. The
-- result card then showed a drawn title over "black won on time": a contradiction,
-- and a claim about a clock a bot game does not have.
--
-- A replaced bot game is now a cancelled game with a reason that says why. Bot games
-- are also kept out of the stale sweep entirely: they are meant to be resumed, and a
-- bot cannot walk away from a table.

create or replace function public.close_previous_bot_games(p_client_id text, p_except_room_id text default null::text)
 returns integer
 language sql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
  with closed as (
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
       and g.room_id is distinct from p_except_room_id
    returning g.room_id
  )
  select count(*)::integer from closed;
$function$;

create or replace function public.close_stale_games(p_abandoned_after interval default '24:00:00'::interval, p_batch_limit integer default 500)
 returns table(closed_waiting integer, closed_flag_fall integer, closed_abandoned integer)
 language sql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
  with candidates as (
    select
      g.room_id,
      case
        when g.status = 'waiting' then 'waiting'
        when not coalesce(g.opponent_is_bot, false)
          and g.turn is not null
          and coalesce(
                case when g.turn = 'white' then g.white_time_ms else g.black_time_ms end, 0
              ) - (
                extract(epoch from (now() - coalesce(g.active_since, g.updated_at))) * 1000
              )::bigint <= 0
          then 'flag'
        else 'abandoned'
      end as kind
    from public.games g
    where g.status in ('waiting', 'active')
      -- A bot game is never closed by this sweep: it has no clock to flag, and it is
      -- kept open so the ladder can offer it back after the tab was closed.
      and not coalesce(g.opponent_is_bot, false)
      and (
        (
          g.status = 'waiting'
          and coalesce(
                g.matchmaking_expires_at,
                g.updated_at + interval '10 minutes'
              ) < now()
        )
        or (
          g.status = 'active'
          and (
            (
              g.turn is not null
              and coalesce(
                    case when g.turn = 'white' then g.white_time_ms else g.black_time_ms end, 0
                  ) - (
                    extract(epoch from (now() - coalesce(g.active_since, g.updated_at))) * 1000
                  )::bigint <= 0
            )
            or g.updated_at < now() - p_abandoned_after
          )
        )
      )
    order by g.updated_at
    limit greatest(coalesce(p_batch_limit, 500), 1)
  ),
  closed as (
    update public.games g
       set status = 'timeout',
           winner = case
                      when c.kind = 'flag' and g.turn = 'white' then 'black'
                      when c.kind = 'flag' and g.turn = 'black' then 'white'
                      else null
                    end,
           draw_reason = coalesce(
             g.draw_reason,
             case c.kind
               when 'waiting' then 'aborted: no opponent joined'
               when 'flag' then 'flag fell'
               else 'abandoned'
             end
           ),
           updated_at = now()
      from candidates c
     where g.room_id = c.room_id
    returning c.kind
  )
  select
    count(*) filter (where kind = 'waiting')::integer,
    count(*) filter (where kind = 'flag')::integer,
    count(*) filter (where kind = 'abandoned')::integer
  from closed;
$function$;

-- Rows written before this change: a bot game closed as a timeout has no result, so
-- turn it into the cancelled game it actually was instead of leaving a contradiction
-- in the history for the result card to repeat.
update public.games
   set status = 'draw',
       winner = null,
       draw_reason = case
         when draw_reason = 'replaced by a new bot game' then 'aborted: replaced by a new bot game'
         when draw_reason is null or draw_reason = 'abandoned' then 'aborted: abandoned bot game'
         else draw_reason
       end,
       updated_at = now()
 where coalesce(opponent_is_bot, false)
   and status = 'timeout'
   and winner is null;
