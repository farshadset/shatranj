-- A lobby request withdraws itself after three minutes.
--
-- The deadline is written to `matchmaking_expires_at`, the column the quick-match
-- ticket already uses, rather than to a new one. The two are different facts sharing
-- a field, and neither can be mistaken for the other: the queue scan requires
-- `matchmaking_open`, which a published game never has, so a deadline written here
-- cannot make an advertisement matchable. `join_game` clears the column the moment a
-- second seat arrives, so a request that is taken does not also expire under the
-- players who just sat down.
--
-- The rule is enforced in the database rather than in the browser because a list that
-- merely stopped showing a row would leave it there: still waiting, still joinable by
-- anybody holding a stale copy of the page, and growing the table for as long as
-- `prune_stale_games` stays unwired.

-- The sweep below runs on a column no other lobby query reads, so this keeps it to
-- the rows that are actually due rather than scanning the finished games the same
-- table holds.
create index if not exists games_lobby_expiry_idx
  on public.games (matchmaking_expires_at)
  where status = 'waiting' and lobby_open;

-- Requests already in the lobby when this lands predate the deadline. Giving them the
-- window they would have had is the honest reading of it; leaving them null would mean
-- they never expire at all, since the guard treats a null deadline as no deadline.
update public.games
   set matchmaking_expires_at = created_at + interval '3 minutes'
 where lobby_open
   and status = 'waiting'
   and matchmaking_expires_at is null;

-- Withdraws a lapsed request while reading the list, rather than showing it and
-- leaving it behind.
--
-- The read is the sweep because this is the only thing on the site that regularly
-- looks at the lobby, and the rows it removes are rows nobody can see by the time it
-- is called: they stopped being offered the moment they lapsed. Under the partial
-- index above the delete costs an index probe that usually matches nothing.
--
-- STABLE became VOLATILE because a function that writes cannot promise a result that
-- only depends on its arguments. Callers already treat the list as a fresh read — the
-- route is force-dynamic and polled — so nothing loses a snapshot guarantee it had.
create or replace function public.list_lobby_games(
  p_limit integer default 50,
  p_client_id text default null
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
  order by g.created_at desc
  limit greatest(1, least(p_limit, 200));
end;
$$;

-- The last line of defence, and the one that matters: a browser holding a page that
-- was loaded before the request lapsed can still click its row, and that click
-- arrives here. Refusing it is what turns "nobody can see it" into "nobody can sit
-- down in it".
--
-- It reads only the creator's own seat, because the creator's bootstrap join runs
-- through this same function moments after the row is created with a deadline that
-- has not passed. A null deadline means no window was ever set — a quick-match ticket
-- that has not lapsed, or a game older than this column's use — and is left alone.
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

  if v_now_active and v_game.status = 'active' then
    insert into public.game_first_move (room_id, started_at, seconds)
    values (p_room_id, now(), public.first_move_seconds(v_game.time_control_ms))
    on conflict (room_id) do nothing;
  end if;

  return v_game;
end;
$$;

-- The same sweep, for whoever runs this. The lobby window is three minutes and the
-- staleness interval is six hours, so a lapsed request that nobody looked at would
-- otherwise outlive the six-hour mark by however long it sat there.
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
          and g.updated_at < now() - p_interval)
      or (g.lobby_open
          and g.status = 'waiting'
          and g.matchmaking_expires_at is not null
          and g.matchmaking_expires_at <= now());

  get diagnostics v_removed = row_count;
  return v_removed;
end;
$$;