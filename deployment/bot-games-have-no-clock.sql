-- ---------------------------------------------------------------------------
-- Bot games have no clock and no opening countdown.
--
-- The board already refuses to draw a clock or a countdown for a game against the
-- bot, and the room service refuses to charge one, time one out or abandon one. This
-- closes the last gap: the opening window was opened in the database, at the moment
-- the bot took the second seat, and it was opened the same way it is for two people.
--
-- It should not have been. The window exists so that two people who both walk away
-- from a table do not sit in it forever, and a bot cannot walk away from anything.
-- Left in place, a bot game was abandoned about fifteen seconds in for doing nothing
-- wrong.
--
-- Applied by hand in the Supabase SQL editor. Re-running it is safe.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- join_game
--
-- The same function lobby-request-expiry.sql defines, with one condition added: a
-- room whose opponent is the bot never opens an opening window. Everything else,
-- including the lobby window check, is unchanged, so this replaces the function
-- rather than overloading it.
-- ---------------------------------------------------------------------------
create or replace function public.join_game(
  p_room_id text,
  p_player jsonb,
  p_player_id text,
  p_expected_version integer
)
returns public.games
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_game public.games;
  v_white_id text;
  v_black_id text;
  v_white jsonb;
  v_black jsonb;
  v_seated boolean := false;
  v_now_active boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_room_id, 0));

  select * into v_game
    from public.games
   where room_id = p_room_id
     and version = p_expected_version
   for update;

  if v_game.room_id is null then
    raise exception 'STALE_VERSION' using errcode = '40001';
  end if;

  if v_game.lobby_open
     and v_game.status = 'waiting'
     and v_game.matchmaking_expires_at is not null
     and v_game.matchmaking_expires_at <= now() then
    raise exception 'LOBBY_REQUEST_EXPIRED' using errcode = 'P0001';
  end if;

  v_white_id := v_game.white_player_id;
  v_black_id := v_game.black_player_id;
  v_white    := v_game.white_player;
  v_black    := v_game.black_player;

  if v_white_id = p_player_id then
    -- Rejoining as white: refresh the name, keep the seat.
    v_white := p_player;
    v_seated := true;
  elsif v_black_id = p_player_id then
    v_black := p_player;
    v_seated := true;
  elsif v_white_id is null then
    v_white_id := p_player_id;
    v_white    := p_player;
    v_seated := true;
  elsif v_black_id is null then
    v_black_id := p_player_id;
    v_black    := p_player;
    v_seated := true;
  end if;

  if not v_seated then
    raise exception 'ROOM_FULL' using errcode = 'P0001';
  end if;

  v_now_active := v_white_id is not null and v_black_id is not null;

  update public.games
     set white_player    = v_white,
         black_player    = v_black,
         white_player_id = v_white_id,
         black_player_id = v_black_id,
         status = case when v_now_active then 'active' else 'waiting' end,
         active_since = case
                          when v_now_active and active_since is null then now()
                          when v_white_id is null or v_black_id is null then null
                          else active_since
                        end,
         matchmaking_expires_at = case when v_now_active then null else matchmaking_expires_at end,
         version    = version + 1,
         updated_at = now()
   where room_id = p_room_id
  returning * into v_game;

  -- No opening window for a game against the bot. Everything else about going
  -- active is unchanged: the game still starts, the board still opens, and the
  -- move clock still begins — it is simply never read, because a bot game has
  -- no time on it.
  if v_now_active
     and v_game.status = 'active'
     and coalesce(v_game.opponent_is_bot, false) = false then
    insert into public.game_first_move (room_id, started_at, seconds)
    values (p_room_id, now(), public.first_move_seconds(v_game.time_control_ms))
    on conflict (room_id) do nothing;
  end if;

  return v_game;
end;
$$;

-- ---------------------------------------------------------------------------
-- Windows already opened for bot games before this ran.
--
-- Only the timer rows go; the games themselves are untouched, because a game an
-- expired window already closed is closed by the games row and not by this one.
-- ---------------------------------------------------------------------------
delete from public.game_first_move f
 using public.games g
 where g.room_id = f.room_id
   and coalesce(g.opponent_is_bot, false);
