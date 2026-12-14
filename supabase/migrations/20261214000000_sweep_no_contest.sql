-- A flag fall is not a result when the flagged side never moved.
--
-- The hourly sweep recorded every expired clock as a timeout with a winner,
-- including games where one side had never touched the board. Production still
-- carries 107 such rows - 34 with no half-move at all and 73 with one - each
-- reading as a win for the side that happened to be sitting there. One player
-- having played and the other never having appeared is not a contest, so the
-- sweep now writes the same no-result shape the opening-window abort writes
-- (status draw, winner null), which every reader already treats as unplayed.
--
-- The sweep also settles the opening window itself. abort_expired_first_moves
-- only runs when somebody polls the room, so a room nobody looked at again
-- stayed active until its clock expired and was closed as a flag fall. A window
-- that ran out with no move played is now aborted here with the same reason the
-- poll path uses, and its game_first_move row is marked aborted in the same
-- statement.
--
-- The return type gains closed_no_contest so the maintenance page can tell a
-- real flag fall from a game that never was one; the function is recreated
-- because its OUT columns changed.

drop function if exists public.close_stale_games(interval, integer);

create function public.close_stale_games(
  p_abandoned_after interval default '24:00:00'::interval,
  p_batch_limit integer default 500
)
 returns table(
   closed_waiting integer,
   closed_flag_fall integer,
   closed_abandoned integer,
   closed_no_contest integer
 )
 language sql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
  with candidates as (
    select
      g.room_id,
      case
        when g.status = 'waiting' then 'waiting'
        -- The opening window is a deadline of its own: nobody made the first
        -- move in time, so the game is aborted whatever the clocks say.
        when not coalesce(g.opponent_is_bot, false)
          and g.move_count = 0
          and not coalesce(g.rated_applied, false)
          and exists (
            select 1
              from public.game_first_move f
             where f.room_id = g.room_id
               and f.aborted_at is null
               and f.cleared_at is null
               and now() >= f.started_at + make_interval(secs => f.seconds)
          )
          then 'opening'
        when not coalesce(g.opponent_is_bot, false)
          and g.turn is not null
          and coalesce(
                case when g.turn = 'white' then g.white_time_ms else g.black_time_ms end, 0
              ) - (
                extract(epoch from (now() - coalesce(g.active_since, g.updated_at))) * 1000
              )::bigint <= 0
          and g.move_count is not null
          -- The side to move has made no move of its own yet: 0 after white's
          -- first move for black, 0 before it for white.
          and (
            case when g.turn = 'white'
                 then ceil(g.move_count / 2.0)
                 else floor(g.move_count / 2.0)
            end
          ) = 0
          then 'no_contest'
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
        or (
          g.status = 'active'
          and g.move_count = 0
          and not coalesce(g.rated_applied, false)
          and exists (
            select 1
              from public.game_first_move f
             where f.room_id = g.room_id
               and f.aborted_at is null
               and f.cleared_at is null
               and now() >= f.started_at + make_interval(secs => f.seconds)
          )
        )
      )
    order by g.updated_at
    limit greatest(coalesce(p_batch_limit, 500), 1)
  ),
  closed as (
    update public.games g
       set status = case
                      when c.kind in ('no_contest', 'opening') then 'draw'
                      else 'timeout'
                    end,
           winner = case
                      when c.kind = 'flag' and g.turn = 'white' then 'black'
                      when c.kind = 'flag' and g.turn = 'black' then 'white'
                      else null
                    end,
           draw_reason = case
                           when c.kind = 'no_contest' then 'aborted: no contest'
                           when c.kind = 'opening' then 'aborted: nobody made the first move'
                           else coalesce(
                             g.draw_reason,
                             case c.kind
                               when 'waiting' then 'aborted: no opponent joined'
                               when 'flag' then 'flag fell'
                               else 'abandoned'
                             end
                           )
                         end,
           active_since = case
                            when c.kind in ('no_contest', 'opening') then null
                            else g.active_since
                          end,
           version = version + 1,
           updated_at = now()
      from candidates c
     where g.room_id = c.room_id
    returning c.kind
  ),
  -- Data-modifying CTEs always run, referenced or not; this closes the
  -- game_first_move rows of the opening-window aborts above so the poll path
  -- does not treat them as still pending.
  aborted_first_moves as (
    update public.game_first_move f
       set aborted_at = now()
      from candidates c
     where f.room_id = c.room_id
       and c.kind = 'opening'
       and f.aborted_at is null
    returning f.room_id
  )
  select
    count(*) filter (where kind = 'waiting')::integer,
    count(*) filter (where kind = 'flag')::integer,
    count(*) filter (where kind = 'abandoned')::integer,
    count(*) filter (where kind in ('no_contest', 'opening'))::integer
  from closed;
$function$;

revoke all on function public.close_stale_games(interval, integer) from public, anon, authenticated;
grant execute on function public.close_stale_games(interval, integer) to service_role;

-- The function shape changed; make PostgREST see it without a restart.
notify pgrst, 'reload schema';
