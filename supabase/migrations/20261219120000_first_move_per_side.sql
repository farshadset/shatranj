-- First-move timing belongs to each player, not to the game as a whole.
--
-- White gets the opening window until white's first move; black gets its own
-- window from the moment white's first move lands. If either side lets its
-- window run out, the game is a no-result draw (status draw, winner null) —
-- never a win for the side that happened to be sitting there.
--
-- The old single-timer columns stay in place so a client or RPC that has not
-- been upgraded yet still sees a sensible value through `ms_left`/`seconds`.

alter table public.game_first_move
  add column if not exists white_started_at timestamptz,
  add column if not exists white_seconds integer,
  add column if not exists white_cleared_at timestamptz,
  add column if not exists white_aborted_at timestamptz,
  add column if not exists black_started_at timestamptz,
  add column if not exists black_seconds integer,
  add column if not exists black_cleared_at timestamptz,
  add column if not exists black_aborted_at timestamptz;

create index if not exists game_first_move_white_pending_idx
  on public.game_first_move (white_started_at)
  where white_cleared_at is null and white_aborted_at is null;

create index if not exists game_first_move_black_pending_idx
  on public.game_first_move (black_started_at)
  where black_cleared_at is null and black_aborted_at is null;

-- Backfill rows written before the per-colour columns existed.
update public.game_first_move f
   set white_seconds = coalesce(f.white_seconds, f.seconds),
       black_seconds = coalesce(f.black_seconds, f.seconds),
       white_started_at = case
         when f.white_started_at is not null then f.white_started_at
         when g.status = 'active' and g.turn = 'white' and g.move_count = 0
           then f.started_at
         else f.white_started_at
       end,
       white_cleared_at = coalesce(
         f.white_cleared_at,
         case
           when g.status <> 'active' then coalesce(f.cleared_at, f.aborted_at, now())
           when g.move_count >= 1 then coalesce(f.cleared_at, f.started_at)
           else null
         end
       ),
       white_aborted_at = coalesce(
         f.white_aborted_at,
         case when g.status <> 'active' then f.aborted_at else null end
       ),
       black_started_at = case
         when f.black_started_at is not null then f.black_started_at
         when g.status = 'active' and g.turn = 'black' and g.move_count = 0
           then f.started_at
         when g.status = 'active' and g.turn = 'black' and g.move_count = 1
           then coalesce(f.cleared_at, f.started_at)
         else f.black_started_at
       end,
       black_cleared_at = coalesce(
         f.black_cleared_at,
         case
           when g.status <> 'active' then coalesce(f.cleared_at, f.aborted_at, now())
           when g.move_count >= 2 then coalesce(f.cleared_at, f.started_at)
           else null
         end
       ),
       black_aborted_at = coalesce(
         f.black_aborted_at,
         case when g.status <> 'active' then f.aborted_at else null end
       )
  from public.games g
 where g.room_id = f.room_id;

-- Every insert path (join_game, claim_waiting_room, start_first_move_timer)
-- only supplies the legacy `seconds` and `started_at`. Fill the side columns
-- from the side that is about to move so none of those paths can create a
-- timer row with no side timer at all.
create or replace function public.game_first_move_init_sides()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_turn text;
begin
  select g.turn into v_turn from public.games g where g.room_id = new.room_id;
  new.white_seconds := coalesce(new.white_seconds, new.seconds);
  new.black_seconds := coalesce(new.black_seconds, new.seconds);
  if new.white_started_at is null and new.black_started_at is null then
    if v_turn = 'black' then
      new.black_started_at := new.started_at;
    else
      new.white_started_at := new.started_at;
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists game_first_move_init_sides on public.game_first_move;
create trigger game_first_move_init_sides
  before insert on public.game_first_move
  for each row execute function public.game_first_move_init_sides();

revoke all on function public.game_first_move_init_sides() from public;

drop function if exists public.first_move_state(text);

create function public.first_move_state(p_room_id text)
returns table(
  ms_left integer,
  seconds integer,
  aborted boolean,
  white_ms_left integer,
  white_seconds integer,
  white_aborted boolean,
  black_ms_left integer,
  black_seconds integer,
  black_aborted boolean
)
language sql
stable
security definer
set search_path to 'public'
as $function$
  with timer as (
    select
      f.room_id,
      f.white_started_at,
      f.white_seconds,
      f.white_cleared_at,
      f.white_aborted_at,
      f.black_started_at,
      f.black_seconds,
      f.black_cleared_at,
      f.black_aborted_at,
      g.turn as game_turn,
      g.status as game_status
    from (select 1) as _seed
    left join public.game_first_move f on f.room_id = p_room_id
    left join public.games g on g.room_id = p_room_id
  ),
  calculated as (
    select
      t.*,
      case
        when t.room_id is null or t.game_status <> 'active' then null
        when t.white_started_at is null
          or t.white_cleared_at is not null
          or t.white_aborted_at is not null then null
        else greatest(
          0,
          (extract(epoch from (
            (t.white_started_at + make_interval(secs => t.white_seconds)) - now()
          )) * 1000)::integer
        )
      end as white_ms,
      case
        when t.room_id is null or t.game_status <> 'active' then null
        when t.black_started_at is null
          or t.black_cleared_at is not null
          or t.black_aborted_at is not null then null
        else greatest(
          0,
          (extract(epoch from (
            (t.black_started_at + make_interval(secs => t.black_seconds)) - now()
          )) * 1000)::integer
        )
      end as black_ms
    from timer t
  )
  select
    coalesce(
      case when game_turn = 'white' then white_ms
           when game_turn = 'black' then black_ms
           else null end,
      white_ms,
      black_ms
    ),
    coalesce(
      case when game_turn = 'white' then white_seconds
           when game_turn = 'black' then black_seconds
           else null end,
      white_seconds,
      black_seconds
    ),
    coalesce(white_aborted_at is not null or black_aborted_at is not null, false),
    white_ms,
    white_seconds,
    coalesce(white_aborted_at is not null, false),
    black_ms,
    black_seconds,
    coalesce(black_aborted_at is not null, false)
  from calculated;
$function$;

revoke all on function public.first_move_state(text) from public;
grant execute on function public.first_move_state(text) to service_role;
grant execute on function public.first_move_state(text) to anon;
grant execute on function public.first_move_state(text) to authenticated;

create or replace function public.abort_expired_first_moves()
returns table(room_id text)
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_row record;
begin
  for v_row in
    update public.game_first_move f
       set black_aborted_at = case
             when f.black_aborted_at is null
              and f.black_cleared_at is null
              and f.black_started_at is not null
              and f.black_seconds is not null
              and now() >= f.black_started_at + make_interval(secs => f.black_seconds)
             then now()
             else f.black_aborted_at
           end,
           white_aborted_at = case
             when f.white_aborted_at is null
              and f.white_cleared_at is null
              and f.white_started_at is not null
              and f.white_seconds is not null
              and now() >= f.white_started_at + make_interval(secs => f.white_seconds)
             then now()
             else f.white_aborted_at
           end,
           aborted_at = coalesce(f.aborted_at, now())
      from public.games g
     where g.room_id = f.room_id
       and g.status = 'active'
       and g.rated_applied = false
       and not coalesce(g.opponent_is_bot, false)
       and (
         (g.turn = 'white'
          and f.white_started_at is not null
          and f.white_seconds is not null
          and f.white_cleared_at is null
          and f.white_aborted_at is null
          and now() >= f.white_started_at + make_interval(secs => f.white_seconds))
         or
         (g.turn = 'black'
          and f.black_started_at is not null
          and f.black_seconds is not null
          and f.black_cleared_at is null
          and f.black_aborted_at is null
          and now() >= f.black_started_at + make_interval(secs => f.black_seconds))
       )
    returning f.room_id, g.move_count
  loop
    update public.games g
       set status = 'draw',
           winner = null,
           draw_reason = case
                           when v_row.move_count = 0
                             then 'aborted: nobody made the first move'
                           else 'aborted: no contest'
                         end,
           active_since = null,
           version = g.version + 1,
           updated_at = now()
     where g.room_id = v_row.room_id
       and g.status = 'active';

    room_id := v_row.room_id;
    return next;
  end loop;
end;
$function$;

create or replace function public.abort_first_move_by_player(p_room_id text, p_player_id text)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_row public.games;
begin
  select g.* into v_row
    from public.games g
   where g.room_id = p_room_id
     and g.status = 'active'
     and g.rated_applied = false
     and (g.white_player_id = p_player_id or g.black_player_id = p_player_id);

  if not found then
    return false;
  end if;

  if exists (
    select 1 from public.game_moves m
     where m.room_id = p_room_id
       and m.ply >= 2
  ) then
    return false;
  end if;

  update public.game_first_move f
     set aborted_at = coalesce(f.aborted_at, now()),
         white_aborted_at = coalesce(f.white_aborted_at, now()),
         black_aborted_at = coalesce(f.black_aborted_at, now())
   where f.room_id = p_room_id
     and f.aborted_at is null;

  update public.games g
     set status = 'draw',
         winner = null,
         draw_reason = 'aborted: opening conceded',
         active_since = null,
         version = g.version + 1,
         updated_at = now()
   where g.room_id = p_room_id
     and g.status = 'active';

  return true;
end;
$function$;

create or replace function public.expire_first_move_timer(p_room_id text)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_game public.games;
  v_found boolean := false;
begin
  select g.* into v_game from public.games g where g.room_id = p_room_id;

  update public.game_first_move f
     set started_at = now() - make_interval(secs => f.seconds),
         white_started_at = case
           when v_game.turn = 'white' and f.white_cleared_at is null
             then now() - make_interval(secs => coalesce(f.white_seconds, f.seconds))
           else f.white_started_at
         end,
         black_started_at = case
           when v_game.turn = 'black' and f.black_cleared_at is null
             then now() - make_interval(secs => coalesce(f.black_seconds, f.seconds))
           else f.black_started_at
         end
   where f.room_id = p_room_id
     and f.aborted_at is null
     and (
       (v_game.turn = 'white' and f.white_cleared_at is null and f.white_aborted_at is null)
       or (v_game.turn = 'black' and f.black_cleared_at is null and f.black_aborted_at is null)
     );
  v_found := found;
  return v_found;
end;
$function$;

create or replace function public.apply_game_move(
  p_room_id text,
  p_from text,
  p_to text,
  p_san text,
  p_piece text,
  p_fen text,
  p_pgn text,
  p_turn text,
  p_white_time_ms integer,
  p_black_time_ms integer,
  p_increment_ms integer,
  p_expected_version integer,
  p_winner text default null,
  p_draw_reason text default null,
  p_last_move jsonb default null,
  p_active_since timestamptz default null,
  p_status text default 'active',
  p_clear_draw_offer boolean default false,
  p_moved_color text default null,
  p_lag_refund_ms integer default 0,
  p_lag_claim_ms integer default 0
)
 returns games
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_game public.games;
  v_ply integer;
  v_is_move boolean;
  v_moved_color text;
  v_white_ms integer;
  v_black_ms integer;
  v_elapsed_ms double precision;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_room_id, 0));

  select * into v_game from public.games where room_id = p_room_id;
  if v_game.room_id is null then
    raise sqlstate 'PT409' using message = 'STALE_VERSION';
  end if;

  v_is_move := p_from <> '' or p_to <> '';
  v_moved_color := case
                     when p_moved_color in ('white', 'black') then p_moved_color
                     else v_game.turn
                   end;

  if v_is_move and p_moved_color is not null
     and not v_game.opponent_is_bot and v_game.active_since is not null then
    v_elapsed_ms := greatest(
      0,
      ceil(extract(epoch from (clock_timestamp() - v_game.active_since)) * 1000)
    );
    v_elapsed_ms := greatest(
      0,
      v_elapsed_ms - least(coalesce(p_lag_refund_ms, 0), v_elapsed_ms)
    );
    if v_game.turn = 'white' then
      v_white_ms := greatest(0, floor(v_game.white_time_ms - v_elapsed_ms))::int;
      v_black_ms := v_game.black_time_ms;
    else
      v_white_ms := v_game.white_time_ms;
      v_black_ms := greatest(0, floor(v_game.black_time_ms - v_elapsed_ms))::int;
    end if;

    if (case when v_game.turn = 'white' then v_white_ms else v_black_ms end) <= 0 then
      update public.games
         set white_time_ms  = case when v_game.turn = 'white' then 0 else white_time_ms end,
             black_time_ms  = case when v_game.turn = 'black' then 0 else black_time_ms end,
             status         = 'timeout',
             winner         = case when v_game.turn = 'white' then 'black' else 'white' end,
             draw_reason    = case when v_game.turn = 'white'
                                   then 'White ran out of time'
                                   else 'Black ran out of time' end,
             active_since   = null,
             version        = version + 1,
             updated_at     = clock_timestamp()
       where room_id = p_room_id
         and status = 'active'
         and version = p_expected_version
      returning * into v_game;

      if v_game.room_id is null then
        raise sqlstate 'PT409' using message = 'STALE_VERSION';
      end if;
      return v_game;
    end if;

    if v_game.turn = 'white' then
      v_white_ms := v_white_ms + p_increment_ms;
    else
      v_black_ms := v_black_ms + p_increment_ms;
    end if;
  else
    v_white_ms := coalesce(p_white_time_ms, v_game.white_time_ms);
    v_black_ms := coalesce(p_black_time_ms, v_game.black_time_ms);
  end if;

  update public.games
     set fen            = p_fen,
         pgn            = p_pgn,
         turn           = p_turn,
         winner         = p_winner,
         draw_reason    = p_draw_reason,
         last_move      = coalesce(p_last_move, last_move),
         draw_offer     = case when p_clear_draw_offer then null else draw_offer end,
         white_time_ms  = v_white_ms,
         black_time_ms  = v_black_ms,
         increment_ms   = p_increment_ms,
         active_since   = case
                           when p_status in ('checkmate', 'draw', 'timeout') then null
                           else coalesce(p_active_since, clock_timestamp())
                         end,
         status         = p_status,
         version        = version + 1,
         updated_at     = clock_timestamp()
   where room_id = p_room_id
     and version = p_expected_version
  returning * into v_game;

  if v_game.room_id is null then
    raise sqlstate 'PT409' using message = 'STALE_VERSION';
  end if;

  if v_is_move then
    select coalesce(max(ply), 0) + 1 into v_ply from public.game_moves where room_id = p_room_id;

    insert into public.game_moves (
      room_id, ply, from_square, to_square, san, piece,
      white_time_ms, black_time_ms, lag_claim_ms, lag_refund_ms
    )
    values (
      p_room_id, v_ply, p_from, p_to, p_san, p_piece,
      v_white_ms, v_black_ms,
      greatest(0, coalesce(p_lag_claim_ms, 0)),
      greatest(0, coalesce(p_lag_refund_ms, 0))
    )
    on conflict (room_id, ply) do nothing;

    -- The mover has used its opening window. The other side's window opens
    -- now, unless it has already moved or the game ended on this move.
    update public.game_first_move f
       set white_cleared_at = case
             when v_moved_color = 'white' or p_status <> 'active'
               then coalesce(f.white_cleared_at, clock_timestamp())
             else f.white_cleared_at
           end,
           black_cleared_at = case
             when v_moved_color = 'black' or p_status <> 'active'
               then coalesce(f.black_cleared_at, clock_timestamp())
             else f.black_cleared_at
           end,
           cleared_at = coalesce(f.cleared_at, clock_timestamp())
     where f.room_id = p_room_id
       and f.aborted_at is null;

    if p_status = 'active' then
      update public.game_first_move f
         set white_started_at = case
               when p_turn = 'white'
                and f.white_started_at is null
                and f.white_cleared_at is null
               then clock_timestamp()
               else f.white_started_at
             end,
             black_started_at = case
               when p_turn = 'black'
                and f.black_started_at is null
                and f.black_cleared_at is null
               then clock_timestamp()
               else f.black_started_at
             end
       where f.room_id = p_room_id
         and f.aborted_at is null;
    end if;
  end if;

  return v_game;
end;
$function$;

revoke all on function public.apply_game_move(
  p_room_id text, p_from text, p_to text, p_san text, p_piece text,
  p_fen text, p_pgn text, p_turn text,
  p_white_time_ms integer, p_black_time_ms integer, p_increment_ms integer,
  p_expected_version integer, p_winner text, p_draw_reason text,
  p_last_move jsonb, p_active_since timestamptz, p_status text,
  p_clear_draw_offer boolean, p_moved_color text, p_lag_refund_ms integer,
  p_lag_claim_ms integer
) from public;

grant execute on function public.apply_game_move(
  p_room_id text, p_from text, p_to text, p_san text, p_piece text,
  p_fen text, p_pgn text, p_turn text,
  p_white_time_ms integer, p_black_time_ms integer, p_increment_ms integer,
  p_expected_version integer, p_winner text, p_draw_reason text,
  p_last_move jsonb, p_active_since timestamptz, p_status text,
  p_clear_draw_offer boolean, p_moved_color text, p_lag_refund_ms integer,
  p_lag_claim_ms integer
) to service_role;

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
        when not coalesce(g.opponent_is_bot, false)
          and not coalesce(g.rated_applied, false)
          and exists (
            select 1
              from public.game_first_move f
             where f.room_id = g.room_id
               and f.aborted_at is null
               and (
                 (g.turn = 'white'
                  and f.white_started_at is not null
                  and f.white_seconds is not null
                  and f.white_cleared_at is null
                  and f.white_aborted_at is null
                  and now() >= f.white_started_at + make_interval(secs => f.white_seconds))
                 or
                 (g.turn = 'black'
                  and f.black_started_at is not null
                  and f.black_seconds is not null
                  and f.black_cleared_at is null
                  and f.black_aborted_at is null
                  and now() >= f.black_started_at + make_interval(secs => f.black_seconds))
               )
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
          and not coalesce(g.rated_applied, false)
          and exists (
            select 1
              from public.game_first_move f
             where f.room_id = g.room_id
               and f.aborted_at is null
               and (
                 (g.turn = 'white'
                  and f.white_started_at is not null
                  and f.white_seconds is not null
                  and f.white_cleared_at is null
                  and f.white_aborted_at is null
                  and now() >= f.white_started_at + make_interval(secs => f.white_seconds))
                 or
                 (g.turn = 'black'
                  and f.black_started_at is not null
                  and f.black_seconds is not null
                  and f.black_cleared_at is null
                  and f.black_aborted_at is null
                  and now() >= f.black_started_at + make_interval(secs => f.black_seconds))
               )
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
                           when c.kind = 'opening' then
                             case when g.move_count = 0
                               then 'aborted: nobody made the first move'
                               else 'aborted: no contest'
                             end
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
  aborted_first_moves as (
    update public.game_first_move f
       set aborted_at = coalesce(f.aborted_at, now()),
           white_aborted_at = coalesce(f.white_aborted_at, now()),
           black_aborted_at = coalesce(f.black_aborted_at, now())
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

notify pgrst, 'reload schema';
