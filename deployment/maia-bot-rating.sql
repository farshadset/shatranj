-- ###########################################################################
-- Maia bot strength.
--
-- The level picker shows a rating, and until this existed the rating was only
-- ever written into the bot's display name. The number the player chose reached
-- the server, was formatted into a string, and was then thrown away: the browser
-- hardcoded 1500 as elo_self for every game, so all five levels played
-- identically while appearing to differ.
--
-- So the rating is stored on the row, next to opponent_is_bot, and returned in
-- the room snapshot. That makes it server-authoritative: the client reads the
-- strength the game was actually created with rather than a value it could
-- have changed locally, and the rating shown on the board and the rating the
-- model is given cannot drift apart.
--
-- Null means "not a bot game", so it is also the answer to "does this room have
-- a bot strength". It is deliberately not defaulted: a default would make every
-- human game carry a plausible-looking strength that nothing ever wrote.
--
-- The range is the model's own training band (roughly 1100-1900). Enforced as a
-- check rather than left to the caller, since the value is fed straight to the
-- model as an input and an out-of-band value is a silently broken bot.
--
-- Nothing here deletes or rewrites existing game data. Existing rows are left
-- null: they predate the column and were all 1500 in effect, so a client that
-- meets one falls back to the same 1500 they played at before.
-- ###########################################################################

alter table public.games
  add column if not exists bot_rating integer;

alter table public.games
  drop constraint if exists games_bot_rating_range;

alter table public.games
  add constraint games_bot_rating_range
  check (bot_rating is null or (bot_rating >= 1100 and bot_rating <= 1900));

-- Same table, one column. No index: it is only ever read together with the room's
-- own row, which is already a primary-key lookup.

-- ---------------------------------------------------------------------------
-- create_game
--
-- CREATE OR REPLACE FUNCTION replaces a function only when the argument list is
-- identical. Adding a parameter creates an overload rather than replacing
-- anything, and two functions sharing a name leave PostgREST unable to resolve
-- the call — matchmaking and room creation both fail with 503. The previous
-- signature must therefore be dropped explicitly before the new one is defined.
--
-- The old signature is written out in full rather than by name so the drop is
-- unambiguous, and so a reader can see exactly what is being replaced.
-- ---------------------------------------------------------------------------
drop function if exists public.create_game(
  text, text, integer, integer, text, boolean, boolean, jsonb, jsonb, text, text
);

create or replace function public.create_game(
  p_room_id text,
  p_fen text,
  p_time_control_ms integer,
  p_increment_ms integer,
  p_status text default 'waiting'::text,
  p_matchmaking_open boolean default false,
  p_opponent_is_bot boolean default false,
  p_bot_rating integer default null,
  p_white_player jsonb default null::jsonb,
  p_black_player jsonb default null::jsonb,
  p_white_player_id text default null::text,
  p_black_player_id text default null::text
) returns games
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_game public.games;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_room_id, 0));

  insert into public.games (
    room_id, status, fen, time_control_ms, increment_ms,
    white_time_ms, black_time_ms,
    white_player, black_player, white_player_id, black_player_id,
    active_since, matchmaking_open, opponent_is_bot, bot_rating
  )
  values (
    p_room_id, p_status, p_fen, p_time_control_ms, p_increment_ms,
    p_time_control_ms, p_time_control_ms,
    p_white_player, p_black_player, p_white_player_id, p_black_player_id,
    case when p_status = 'active' then now() else null end,
    coalesce(p_matchmaking_open, false),
    coalesce(p_opponent_is_bot, false),
    p_bot_rating
  )
  on conflict (room_id) do update
    set updated_at = now(),
        matchmaking_open = coalesce(excluded.matchmaking_open, false),
        opponent_is_bot = coalesce(excluded.opponent_is_bot, false),
        -- Refreshed alongside the flag rather than left alone on a conflict.
        -- create_game is re-run for rematches, so a room recreated without a
        -- rating would otherwise keep the previous game's strength and the board
        -- would name one level while the bot played another. Null clears it.
        bot_rating = excluded.bot_rating
  returning * into v_game;

  return v_game;
end;
$$;