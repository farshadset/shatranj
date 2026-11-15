-- A row closed outside the app process must move its version with it.
--
-- The room process holds an active game in memory and writes its moves to the
-- row behind a version check. When the hourly clock closer (or any other
-- external writer) closes the row, that check must fail for the process's next
-- write, or the mirror would replay `status = 'active'` over the finished row
-- and resurrect a game that is over. Bumping the version here is what makes
-- the process see the close and adopt the finished row instead.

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
           version = version + 1,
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
           version = version + 1,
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
