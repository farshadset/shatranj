-- Correspondence games: a game measured in days rather than minutes.
--
-- A correspondence game is not a fast game with a bigger number on it. It is a game
-- where a side is expected to take days to answer, and where the advertisement asking
-- somebody to take the second seat has to stay on offer for those days rather than for
-- the three minutes a lobby request lives for today. Three things follow, and this file
-- is those three things.
--
-- The flag rather than a range test on `time_control_ms`: a day-scale clock on its own
-- does not say whether the player chose it from the correspondence tab or whether some
-- other path produced a long control by accident. The tab it was chosen from is the
-- fact the two lobbies are sorted by, so it is stored rather than inferred.

alter table public.games
  add column if not exists correspondence boolean not null default false;

comment on column public.games.correspondence is
  'True for a game played over days. Separates the correspondence lobby from the fast one and gives it its own request window.';

-- ---------------------------------------------------------------------------
-- Reading the two lobbies
--
-- Both lists come out of the same table and both are ordered by `created_at`, but each
-- only ever reads the rows that belong to it. The index below is the same shape as the
-- queue index and the expiry index already on this table — partial, and on the column
-- the read orders by — so each list stays an index probe rather than degrading into a
-- scan of every finished game the table holds.
create index if not exists games_correspondence_lobby_idx
  on public.games (created_at)
  where status = 'waiting' and lobby_open and correspondence;

-- ---------------------------------------------------------------------------
-- create_game
--
-- CREATE OR REPLACE FUNCTION replaces a function only when the argument list is
-- identical. Adding a parameter creates an overload rather than replacing anything,
-- and two functions sharing a name leave PostgREST unable to resolve the call — room
-- creation fails with 503 for everybody, not only for correspondence. The previous
-- signature is therefore dropped explicitly first.
drop function if exists public.create_game(
  text, text, integer, integer, text, boolean, timestamptz, boolean, integer, jsonb, jsonb, text, text, boolean
);

create or replace function public.create_game(
  p_room_id text,
  p_fen text,
  p_time_control_ms integer,
  p_increment_ms integer,
  p_status text default 'waiting'::text,
  p_matchmaking_open boolean default false,
  p_matchmaking_expires_at timestamptz default null::timestamptz,
  p_opponent_is_bot boolean default false,
  p_bot_rating integer default null,
  p_white_player jsonb default null::jsonb,
  p_black_player jsonb default null::jsonb,
  p_white_player_id text default null::text,
  p_black_player_id text default null::text,
  p_lobby_open boolean default false,
  p_correspondence boolean default false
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
    active_since, matchmaking_open, matchmaking_expires_at,
    opponent_is_bot, bot_rating, lobby_open, correspondence
  )
  values (
    p_room_id, p_status, p_fen, p_time_control_ms, p_increment_ms,
    p_time_control_ms, p_time_control_ms,
    p_white_player, p_black_player, p_white_player_id, p_black_player_id,
    case when p_status = 'active' then now() else null end,
    coalesce(p_matchmaking_open, false),
    p_matchmaking_expires_at,
    coalesce(p_opponent_is_bot, false),
    p_bot_rating,
    coalesce(p_lobby_open, false),
    coalesce(p_correspondence, false)
  )
  on conflict (room_id) do update
    set updated_at = now(),
        matchmaking_open = coalesce(excluded.matchmaking_open, false),
        matchmaking_expires_at = excluded.matchmaking_expires_at,
        opponent_is_bot = coalesce(excluded.opponent_is_bot, false),
        bot_rating = excluded.bot_rating,
        lobby_open = coalesce(excluded.lobby_open, false),
        -- Refreshed with the flag for the same reason `lobby_open` is: create_game is
        -- re-run for a rematch, and a room recreated as correspondence must not carry
        -- the previous game's identity — or its absence — forward.
        correspondence = coalesce(excluded.correspondence, false)
  returning * into v_game;

  return v_game;
end;
$$;

-- ---------------------------------------------------------------------------
-- list_lobby_games
--
-- One read, two lists. The caller asks for the kind of lobby it is drawing, and the
-- function returns only that kind: a correspondence game is waiting for days, so
-- showing it in the fast list next to `10+2` offers a seat nobody who reads `10080+0`
-- is looking for, and showing a fast game in the correspondence list understates how
-- long the game it will become actually takes.
--
-- The sweep that withdraws a lapsed request stays exactly as it was. It is driven by
-- the row's own deadline rather than by a constant, so a correspondence request — which
-- is given a deadline of days rather than of minutes — is simply not due yet. Nothing
-- here needs to know what correspondence is to keep working.
drop function if exists public.list_lobby_games(integer, text);

create or replace function public.list_lobby_games(
  p_limit integer default 50,
  p_client_id text default null,
  p_correspondence boolean default false
)
returns table (
  out_room_id text,
  out_player_name text,
  out_time_control_ms integer,
  out_increment_ms integer,
  out_created_at timestamp with time zone,
  out_is_own boolean
)
language plpgsql
volatile
security definer
set search_path to 'public'
as $$
begin
  delete from public.games g
   where g.lobby_open
     and g.status = 'waiting'
     and g.matchmaking_expires_at is not null
     and g.matchmaking_expires_at <= now();

  return query
  select
    g.room_id,
    coalesce(g.white_player ->> 'name', ''),
    g.time_control_ms,
    g.increment_ms,
    g.created_at,
    exists (
      select 1
      from public.game_sessions s
      where s.room_id = g.room_id
        and s.color = 'white'
        and (
          p_client_id is not null
          and s.client_id is not null
          and s.client_id = p_client_id
        )
    )
  from public.games g
  where g.lobby_open
    and g.status = 'waiting'
    and not g.opponent_is_bot
    and g.black_player_id is null
    and g.correspondence is not distinct from coalesce(p_correspondence, false)
  order by g.created_at desc
  limit greatest(1, least(p_limit, 200));
end;
$$;

-- ---------------------------------------------------------------------------
-- The opening window, and the one thing correspondence is not given
--
-- `first_move_seconds` is left exactly as it was, and correspondence gets no opening
-- window at all — `join_game` does not insert a `game_first_move` row for one. That is
-- the right answer for a reason the function cannot express: the window is not a
-- deadline, it is a claim on an empty board. Fifteen seconds is what stops a second
-- browser claiming a board that was already claimed and abandoned, and sixty is what
-- stops a player opening a game and walking away from it.
--
-- Neither is a description of a correspondence player. Their opponent is expected to
-- be away for days; taking two days over the first move is the game working, not
-- abandonment. A window long enough to cover that is a window that has stopped
-- detecting anything, and when it finally lapsed it did not merely record an opening —
-- `abort_expired_first_moves` destroys the game and both seats with it. A three-day
-- window on a fourteen-day game would have thrown away fourteen days of play because
-- neither side happened to be at a keyboard.
--
-- So there is no window to make longer. There is a rule not to apply.
--
-- The function is redefined anyway, with the same body, because this migration is the
-- record of what the database does and a reader who finds the rule below in `join_game`
-- needs to see that the function was considered rather than missed.
create or replace function public.first_move_seconds(p_time_control_ms integer)
returns integer
language sql
immutable
as $$
  select case
    when p_time_control_ms < 10 * 60000 then 15
    else 60
  end;
$$;

-- ---------------------------------------------------------------------------
-- prune_stale_games
--
-- The staleness half of this sweep deletes waiting games nobody has touched in six
-- hours. That rule was written for a fast lobby, where six hours idle means the row
-- was abandoned minutes ago and the player went elsewhere. A correspondence request is
-- the opposite case: it is untouched because that is what waiting for an opponent over
-- days looks like, and deleting it would withdraw the advertisement of a game that is
-- still being offered on purpose.
--
-- A correspondence game that has been taken is not waiting any more, so it ages out on
-- the ordinary rule like any other game.
create or replace function public.prune_stale_games(p_interval interval default '06:00:00'::interval)
returns integer
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_removed integer;
begin
  delete from public.games g
   where (g.status in ('waiting', 'checkmate', 'draw', 'timeout')
          and g.updated_at < now() - p_interval
          and not (g.status = 'waiting' and g.correspondence))
      or (g.lobby_open
          and g.status = 'waiting'
          and g.matchmaking_expires_at is not null
          and g.matchmaking_expires_at <= now());

  get diagnostics v_removed = row_count;
  return v_removed;
end;
$$;

-- ---------------------------------------------------------------------------
-- join_game — no opening window for a correspondence game
--
-- The signature is unchanged, so this replaces rather than overloads.
--
-- `game_first_move` is not a countdown a player watches; it is a claim on a board that
-- nobody has moved on yet. `abort_expired_first_moves` sweeps the table on every room
-- read and destroys the games whose claim has run out — `GAME_ABORTED`, both seats gone,
-- no rating. That is the right rule for a board somebody claimed and abandoned in a
-- minute, and the wrong rule for one whose opponent is two time zones away.
--
-- Not inserted rather than inserted with a longer window, because there is no length
-- that fixes it. A window long enough to cover a correspondence player's first move is
-- a window that no longer catches abandonment at all, and the only thing it still does
-- is eventually end a game that is merely slow.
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
    from public.games g
   where g.room_id = p_room_id
     and g.version = p_expected_version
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
    v_seated   := true;
  elsif v_black_id is null then
    v_black_id := p_player_id;
    v_black    := p_player;
    v_seated   := true;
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

  if v_now_active and v_game.status = 'active' and not v_game.correspondence then
    insert into public.game_first_move (room_id, started_at, seconds)
    values (p_room_id, now(), public.first_move_seconds(v_game.time_control_ms))
    on conflict (room_id) do nothing;
  end if;

  return v_game;
end;
$$;

-- ---------------------------------------------------------------------------
-- The other half of the lobby index
--
-- `games_correspondence_lobby_idx` above covers the correspondence list and only the
-- correspondence list. Its mirror is what the fast lobby needs, and without it that read
-- falls back to walking every waiting lobby row in the table and discarding the ones it
-- cannot return.
--
-- It matters now rather than before because of the two windows this migration widens:
-- a fast request lives 180 seconds and a correspondence request lives fourteen days, so
-- at any steady state the waiting lobby corpus is overwhelmingly correspondence rows.
-- The fast list would spend its whole read throwing them away, once every five seconds,
-- for every player with the lobby tab open — on rows that are not in the answer at any
-- price.
--
-- Written as `not correspondence` rather than `correspondence = false` so the index
-- also catches the NULL encoding, which is what `list_lobby_games` treats as false and
-- which a row written before this column existed still carries.
create index if not exists games_fast_lobby_idx
  on public.games (created_at)
  where status = 'waiting' and lobby_open and not correspondence;
-- ---------------------------------------------------------------------------
-- games_lobby_idx loses the rows it should never have covered
--
-- This index predates `correspondence`. Its predicate — a lobby row, waiting, not a
-- bot — used to mean "a row the lobby can return", which was true. It is not any
-- more: that description now spans two lists whose rows have nothing in common but a
-- table, and the read it serves is ordered newest-first over rows that live three
-- minutes (fast) and days (correspondence) respectively.
--
-- Narrowed rather than replaced, and it is worth being honest about what this does and
-- does not buy. Postgres does not estimate the selectivity of a partial index's
-- predicate — it sizes such an index as if it covered the whole table — so with the
-- `correspondence` rows removed from this one, a measured planner still prefers a
-- different index and walks them anyway. What this change does is make every candidate
-- the right shape, so the worst case is bounded by the size of one lobby rather than by
-- the sum of both. Bounding it further is the TTL's job, not this index's: the waiting
-- corpus is the publication rate multiplied by the window, and `home-shell`'s pools
-- give a one-day game three days and a fourteen-day game fourteen.
create index games_lobby_idx
  on public.games (created_at desc)
  where lobby_open and status = 'waiting' and not opponent_is_bot and not correspondence;

-- ---------------------------------------------------------------------------
-- add_game_chat — the room keeps its last hundred messages
--
-- The cap lives here rather than in the route that calls this, because this is the only
-- door into `game_chat` and a limit enforced by the caller is a limit somebody can walk
-- past. It applies to every room: correspondence is what made it matter, but nothing
-- about an uncapped log is right for a fast game either.
--
-- It was not a regression — the process-local store this replaced capped chat at thirty,
-- and the cap was lost with it. What the old cap bought is the reason this is worth
-- having back: the room's chat is re-read into every snapshot the server sends, and
-- every message bumps the game's version, so one unbounded column is a room whose cost
-- grows with how long the conversation runs while the game itself stands still.
--
-- The delete runs after the insert rather than before, so the window is never smaller
-- than the cap, and it is keyed on `created_at` against `game_chat_room_idx`, which is
-- the index this table was already read through.
create or replace function public.add_game_chat(
  p_room_id text,
  p_id text,
  p_sender_color text,
  p_sender_name text,
  p_type text,
  p_value text
)
returns public.game_chat
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_row public.game_chat;
begin
  insert into public.game_chat (room_id, id, sender_color, sender_name, type, value)
  values (p_room_id, p_id, p_sender_color, coalesce(p_sender_name, ''), coalesce(p_type, 'text'), p_value)
  on conflict (id) do update set value = excluded.value
  returning * into v_row;

  delete from public.game_chat c
   where c.room_id = p_room_id
     and c.id not in (
       select keep.id
         from public.game_chat keep
        where keep.room_id = p_room_id
        order by keep.created_at desc, keep.id desc
        limit 100
     );

  return v_row;
end;
$$;
