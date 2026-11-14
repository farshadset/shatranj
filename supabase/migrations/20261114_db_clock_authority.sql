-- The clock becomes the database's own.
--
-- Every verdict that ends a game on time and every charge of a mover's clock was
-- computed in the Node process against `Date.now()` and then written down, so the
-- judgment rested on a wristwatch bolted to a different wall than the clock that
-- stamped `active_since` in the first place. When the two walls disagree, a player
-- loses or keeps seconds they never had, and the row records the result as if it
-- were measured. This migration moves the measuring into Postgres, next to the
-- anchor: charging a mover, granting the Fischer increment and declaring a flag
-- fall now happen inside the same function that writes the move, using the
-- database's own clock — the way `close_stale_games` already judged waiting rooms
-- and `join_game` already stamped the anchor.
--
-- The zeroing of a drained clock keeps the stored draw reason's shape
-- ("<Color> ran out of time"): `site-games` classifies history by that substring,
-- and changing what the database holds would mean rewriting history.

-- The function's argument list grows, which Postgres treats as a new function
-- rather than a replacement; the old overload is dropped explicitly so exactly
-- one signature remains.
drop function if exists public.apply_game_move(
  p_room_id text, p_from text, p_to text, p_san text, p_piece text,
  p_fen text, p_pgn text, p_turn text,
  p_white_time_ms integer, p_black_time_ms integer, p_increment_ms integer,
  p_expected_version integer, p_winner text, p_draw_reason text,
  p_last_move jsonb, p_active_since timestamptz, p_status text,
  p_clear_draw_offer boolean
);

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
  -- The colour that made the move, sent only by the move path. A write that
  -- carries it is a real move, and the clock below is judged against the
  -- database's own timestamp rather than any value the caller computed.
  p_moved_color text default null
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
  v_white_ms integer;
  v_black_ms integer;
  v_elapsed_ms double precision;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_room_id, 0));

  select * into v_game from public.games where room_id = p_room_id;
  if v_game.room_id is null then
    raise exception 'STALE_VERSION' using errcode = '40001';
  end if;

  v_is_move := p_from <> '' or p_to <> '';

  -- The clock is charged here, on the database's clock, for every real move in
  -- a game that has one. A bot game has none — the stored numbers pass through
  -- untouched, the same contract `clocksAfterMove` used to keep.
  --
  -- The verdict comes before the move: a player whose time was gone when the
  -- write ran has not completed a move, so the position, the move record and
  -- the opening window are left exactly as they were and the flag is what the
  -- row says. Whoever moves first against an expired clock — the mover trying
  -- again, a poll noticing — records the same loss either way.
  if v_is_move and not v_game.opponent_is_bot and v_game.active_since is not null then
    v_elapsed_ms := greatest(
      0,
      ceil(extract(epoch from (clock_timestamp() - v_game.active_since)) * 1000)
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
        raise exception 'STALE_VERSION' using errcode = '40001';
      end if;
      return v_game;
    end if;

    -- The Fischer increment belongs to the mover who finished in time.
    if v_game.turn = 'white' then
      v_white_ms := v_white_ms + p_increment_ms;
    else
      v_black_ms := v_black_ms + p_increment_ms;
    end if;
  else
    -- No clock to judge: the caller's numbers stand when it sent any, and the
    -- stored ones do when it did not.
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
    raise exception 'STALE_VERSION' using errcode = '40001';
  end if;

  if v_is_move then
    select coalesce(max(ply), 0) + 1 into v_ply from public.game_moves where room_id = p_room_id;

    insert into public.game_moves (
      room_id, ply, from_square, to_square, san, piece,
      white_time_ms, black_time_ms
    )
    values (
      p_room_id, v_ply, p_from, p_to, p_san, p_piece,
      v_white_ms, v_black_ms
    )
    on conflict (room_id, ply) do nothing;

    -- Somebody played. The opening window has served its purpose.
    update public.game_first_move
       set cleared_at = clock_timestamp()
     where room_id = p_room_id
       and cleared_at is null
       and aborted_at is null;
  end if;

  return v_game;
end;
$function$
;

-- Reads the game's clock as the database sees it, and settles the flag when it
-- has already fallen.
--
-- Two jobs in one call, both on Postgres's clock:
--
-- The drain: how much the side to move has left *right now*, at `now()`. The
-- stored value is what the seat had when their turn began, and `active_since`
-- is when that was; computing the difference anywhere else means comparing a
-- clock against a wall it never met. The returned numbers are what every
-- snapshot the server assembles is built from, so the display can only ever be
-- as wrong as the distance between the reader and the database — never the
-- distance between two arbitrary walls.
--
-- The verdict: if that remaining time is gone, the loss is written here — once,
-- under the room's advisory lock, with `status = 'active'` as the guard, so
-- however many tabs and polls notice together, the row is finished exactly
-- once. The settled row comes back in `settled` and the caller records the
-- rating against it; `apply_rated_result` is a no-op once `rated_applied` is
-- set, so the double-polled tab costs nothing.
--
-- `null` clocks mean there was nothing to read — a waiting room, a bot game
-- with no clock, a game already finished — and the caller keeps what it has.
create or replace function public.read_game_clock(p_room_id text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_row public.games;
  v_white_ms integer;
  v_black_ms integer;
  v_elapsed_ms double precision;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_room_id, 0));

  select * into v_row from public.games where room_id = p_room_id;
  if v_row.room_id is null
     or v_row.status <> 'active'
     or v_row.opponent_is_bot
     or v_row.active_since is null then
    return jsonb_build_object(
      'white_ms', null::int, 'black_ms', null::int, 'settled', null::jsonb
    );
  end if;

  v_elapsed_ms := greatest(
    0,
    ceil(extract(epoch from (now() - v_row.active_since)) * 1000)
  );
  if v_row.turn = 'white' then
    v_white_ms := greatest(0, floor(v_row.white_time_ms - v_elapsed_ms))::int;
    v_black_ms := v_row.black_time_ms;
  else
    v_white_ms := v_row.white_time_ms;
    v_black_ms := greatest(0, floor(v_row.black_time_ms - v_elapsed_ms))::int;
  end if;

  if (case when v_row.turn = 'white' then v_white_ms else v_black_ms end) > 0 then
    return jsonb_build_object(
      'white_ms', v_white_ms, 'black_ms', v_black_ms, 'settled', null::jsonb
    );
  end if;

  update public.games
     set white_time_ms  = case when v_row.turn = 'white' then 0 else white_time_ms end,
         black_time_ms  = case when v_row.turn = 'black' then 0 else black_time_ms end,
         status         = 'timeout',
         winner         = case when v_row.turn = 'white' then 'black' else 'white' end,
         draw_reason    = case when v_row.turn = 'white'
                               then 'White ran out of time'
                               else 'Black ran out of time' end,
         active_since   = null,
         version        = version + 1,
         updated_at     = clock_timestamp()
   where room_id = p_room_id
     and status = 'active'
  returning * into v_row;

  return jsonb_build_object(
    'white_ms',
      case when v_row.turn = 'white' then 0 else v_row.white_time_ms end,
    'black_ms',
      case when v_row.turn = 'black' then 0 else v_row.black_time_ms end,
    'settled', to_jsonb(v_row)
  );
end;
$function$
;

revoke all on function public.apply_game_move(
  p_room_id text, p_from text, p_to text, p_san text, p_piece text,
  p_fen text, p_pgn text, p_turn text,
  p_white_time_ms integer, p_black_time_ms integer, p_increment_ms integer,
  p_expected_version integer, p_winner text, p_draw_reason text,
  p_last_move jsonb, p_active_since timestamptz, p_status text,
  p_clear_draw_offer boolean, p_moved_color text
) from public;
grant execute on function public.apply_game_move(
  p_room_id text, p_from text, p_to text, p_san text, p_piece text,
  p_fen text, p_pgn text, p_turn text,
  p_white_time_ms integer, p_black_time_ms integer, p_increment_ms integer,
  p_expected_version integer, p_winner text, p_draw_reason text,
  p_last_move jsonb, p_active_since timestamptz, p_status text,
  p_clear_draw_offer boolean, p_moved_color text
) to service_role;

revoke all on function public.read_game_clock(p_room_id text) from public;
grant execute on function public.read_game_clock(p_room_id text) to service_role;
