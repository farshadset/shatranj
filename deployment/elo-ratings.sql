-- ============================================================================
-- Ratings and matchmaking isolation
--
-- Two independent changes, both run once:
--
--   1. Elo ratings for profiles and guests.
--   2. Private invite rooms are no longer picked up by quick match.
--
-- IMPORTANT: CREATE OR REPLACE FUNCTION replaces a function only when the argument
-- list is identical. Changing a parameter adds an overload rather than replacing
-- it, and two functions sharing a name leave PostgREST unable to resolve the call
-- (matchmaking fails with 503). create_game and claim_waiting_room both gained
-- parameters here, so their old signatures must be dropped explicitly:
--
--   drop function if exists public.claim_waiting_room(text, text, integer, integer, boolean, text);
--   drop function if exists public.claim_waiting_room(text, text, integer, integer, boolean, text, text);
--   drop function if exists public.create_game(text, text, integer, integer, text, jsonb, jsonb, text, text);
--
-- Nothing here deletes or rewrites existing game data. The only functions
-- replaced are create_game and claim_waiting_room, whose previous bodies are
-- preserved and extended; every other existing function is untouched.
-- ============================================================================


-- ###########################################################################
-- 1. Private invite rooms must stay out of the quick match queue.
--
-- The in-memory room store already had a quickMatchQueue flag and skipped
-- private rooms when matching. The database had no such column, so
-- claim_waiting_room considered *every* waiting room with a free black seat.
-- A room created from a shared invite link therefore sat in the public queue
-- and a stranger could be seated into it.
--
-- matchmaking_open defaults to false, so a room is only ever offered to quick
-- match when its creator explicitly asked for it. Existing rooms stay closed,
-- which is the safe direction: a stale room is not worth admitting a stranger
-- into.
-- ###########################################################################
alter table public.games
  add column if not exists matchmaking_open boolean not null default false;

create or replace function public.create_game(
  p_room_id text,
  p_fen text,
  p_time_control_ms integer,
  p_increment_ms integer,
  p_status text default 'waiting'::text,
  p_white_player jsonb default null::jsonb,
  p_black_player jsonb default null::jsonb,
  p_white_player_id text default null::text,
  p_black_player_id text default null::text,
  p_matchmaking_open boolean default false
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
    active_since, matchmaking_open
  )
  values (
    p_room_id, p_status, p_fen, p_time_control_ms, p_increment_ms,
    p_time_control_ms, p_time_control_ms,
    p_white_player, p_black_player, p_white_player_id, p_black_player_id,
    case when p_status = 'active' then now() else null end,
    coalesce(p_matchmaking_open, false)
  )
  on conflict (room_id) do update
    set updated_at = now(),
        -- Also refreshed here: create_game is re-run for rematches, and a room
        -- that was open must not silently stay open if it is recreated private.
        matchmaking_open = coalesce(excluded.matchmaking_open, false)
  returning * into v_game;

  return v_game;
end;
$$;

create or replace function public.claim_waiting_room(
  p_player_id text,
  p_player_name text,
  p_time_control_ms integer,
  p_increment_ms integer,
  p_match_any_time_control boolean default false,
  p_exclude_room_id text default null::text,
  p_client_id text default null::text,
  p_player_rating integer default null
) returns table(out_room_id text, out_version integer, out_color text, out_status text)
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_candidate public.games;
  v_player jsonb;
begin
  v_player := jsonb_build_object('id', p_player_id, 'name', p_player_name);

  select * into v_candidate
    from public.games g
   where g.status = 'waiting'
     and g.black_player_id is null
     -- A room the creator did not publish must never be handed to a stranger.
     and g.matchmaking_open
     and (p_exclude_room_id is null or g.room_id <> p_exclude_room_id)
     -- Never seat a player opposite their own earlier attempt. This has to
     -- happen inside the locked scan below: doing it in the service would be a
     -- second query and two simultaneous retries could both pass the check.
     and (
       p_client_id is null
       or not exists (
         select 1
           from public.game_sessions s
          where s.room_id = g.room_id
            and s.client_id = p_client_id
       )
     )
     and (
       p_match_any_time_control
       or (g.time_control_ms = p_time_control_ms and g.increment_ms = p_increment_ms)
     )
   order by
     -- Closest rating first. Falls back to plain queue order when the caller
     -- does not know its rating, which is the behaviour from before ratings.
     case
       when p_player_rating is null then 0
       else abs(public.seat_rating(g.room_id, 'white') - p_player_rating)
     end,
     g.created_at
   for update skip locked
   limit 1;

  if v_candidate.room_id is null then
    return;
  end if;

  if v_candidate.white_player_id is null then
    update public.games
       set white_player    = v_player,
           white_player_id = p_player_id,
           version          = version + 1,
           updated_at       = now()
     where room_id = v_candidate.room_id
       and version = v_candidate.version
    returning * into v_candidate;
  else
    update public.games
       set black_player    = v_player,
           black_player_id = p_player_id,
           status           = 'active',
           active_since     = now(),
           version          = version + 1,
           updated_at       = now()
     where room_id = v_candidate.room_id
       and version = v_candidate.version
    returning * into v_candidate;
  end if;

  -- Lost the version race: report no room so the caller creates a fresh one.
  if v_candidate.room_id is null then
    return;
  end if;

  return query
    select v_candidate.room_id,
           v_candidate.version,
           case when v_candidate.white_player_id = p_player_id then 'white' else 'black' end,
           v_candidate.status;
end;
$$;


-- ###########################################################################
-- 2. Elo ratings.
--
-- Classic Elo, deliberately not Glicko: a rating plus a fixed K-factor
-- schedule. See src/lib/chess/elo.ts for the arithmetic, and
-- tests/e2e/elo-sql-parity.spec.ts for a test proving this SQL and that module
-- compute identical results.
-- ###########################################################################

-- Registered players. rating_key is permanent and independent of the username,
-- so renaming an account keeps its history.
alter table public.profiles
  add column if not exists rating integer not null default 1200,
  add column if not exists games_played integer not null default 0,
  add column if not exists rating_key text;

update public.profiles
   set rating_key = gen_random_uuid()::text
 where rating_key is null;

create unique index if not exists profiles_rating_key_idx
  on public.profiles (rating_key)
  where rating_key is not null;

alter table public.profiles
  alter column rating_key set default gen_random_uuid()::text;

-- Guests: one row per browser.
create table if not exists public.guest_ratings (
  client_id    text primary key,
  rating       integer not null default 1200,
  games_played integer not null default 0,
  updated_at   timestamptz not null default now()
);

alter table public.guest_ratings enable row level security;
-- Reachable only through the functions below, never directly via PostgREST.
revoke all on public.guest_ratings from anon, authenticated;

-- One rating update per game, however many times the result is reported.
alter table public.games
  add column if not exists rated_applied boolean not null default false;

-- Seeding a guest's starting rating from the one-off "how strong are you"
-- question. Deliberately refuses once they have played, otherwise the question
-- could be replayed to farm a better start.
create or replace function public.set_guest_starting_rating(
  p_client_id text,
  p_rating    integer
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_client_id is null or length(p_client_id) < 3 then
    return;
  end if;

  insert into public.guest_ratings (client_id, rating, games_played, updated_at)
  values (p_client_id, greatest(100, least(3000, p_rating)), 0, now())
  on conflict (client_id) do nothing;
end;
$$;

revoke all on function public.set_guest_starting_rating(text, integer) from anon, authenticated;

-- ---------------------------------------------------------------------------
-- A seat's current rating, resolved from the identity on its session. This is
-- what lets the queue prefer a similarly rated opponent.
-- ---------------------------------------------------------------------------
create or replace function public.seat_rating(p_room_id text, p_color text)
returns integer
language sql
stable
set search_path = public
as $$
  with seat as (
    select client_id
      from public.game_sessions
     where room_id = p_room_id and color = p_color
     order by created_at
     limit 1
  ), key as (
    -- "u:" and "g:" are both prefixes; anything else is a bare legacy guest id.
    select case
      when client_id like 'u:%' or client_id like 'g:%' then substr(client_id, 3)
      else client_id
    end as id
    from seat
  ), found as (
    select p.rating from key k join public.profiles p on p.rating_key = k.id
    union all
    select g.rating from key k join public.guest_ratings g on g.client_id = k.id
  )
  select coalesce((select rating from found limit 1), 1200);
$$;

revoke all on function public.seat_rating(text, text) from anon, authenticated;

-- Applying a rated result.
--
-- Both sides are read, recomputed and written in one transaction. A game can
-- finish along three different paths (resign, draw, flag fall) and a partially
-- applied update would silently desynchronise the two ratings forever.
create or replace function public.apply_rated_result(
  p_room_id text,
  p_result   text
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game         public.games%rowtype;
  v_white_raw    text;
  v_black_raw    text;
  v_white_key    text;
  v_black_key    text;
  v_white_rating integer;
  v_white_games  integer;
  v_black_rating integer;
  v_black_games  integer;
  v_white_score  numeric;
  v_black_score  numeric;
  v_white_e      numeric;
  v_black_e      numeric;
  v_white_k      integer;
  v_black_k      integer;
  v_white_delta  integer;
  v_black_delta  integer;
begin
  select * into v_game from public.games where room_id = p_room_id for update;

  if not found then
    raise exception 'room % not found', p_room_id;
  end if;

  if v_game.rated_applied then
    return;
  end if;

  if p_result = 'white' then
    v_white_score := 1; v_black_score := 0;
  elsif p_result = 'black' then
    v_white_score := 0; v_black_score := 1;
  elsif p_result = 'draw' then
    v_white_score := 0.5; v_black_score := 0.5;
  else
    raise exception 'result must be white, black or draw';
  end if;

  -- The seat's client id is the rating identity: "u:" is a registered profile
  -- carrying its permanent rating_key, "g:" is a guest browser. Clients store the
  -- identity already prefixed, so anything else is a bare guest id and is
  -- normalised here rather than blindly prefixed again.
  select
    max(case when color = 'white' then client_id end),
    max(case when color = 'black' then client_id end)
  into v_white_raw, v_black_raw
  from public.game_sessions
  where room_id = p_room_id;

  v_white_key := case
    when v_white_raw is null then null
    when v_white_raw like 'u:%' or v_white_raw like 'g:%' then v_white_raw
    else 'g:' || v_white_raw
  end;
  v_black_key := case
    when v_black_raw is null then null
    when v_black_raw like 'u:%' or v_black_raw like 'g:%' then v_black_raw
    else 'g:' || v_black_raw
  end;

  -- A seat with no client id cannot be rated; mark the game handled rather than
  -- guessing, so it is never revisited.
  if v_white_key is null or v_black_key is null then
    update public.games set rated_applied = true where room_id = p_room_id;
    return;
  end if;

  if v_white_key like 'u:%' then
    select rating, games_played into v_white_rating, v_white_games
      from public.profiles where rating_key = substr(v_white_key, 3);
  else
    select rating, games_played into v_white_rating, v_white_games
      from public.guest_ratings where client_id = substr(v_white_key, 3);
  end if;

  if v_black_key like 'u:%' then
    select rating, games_played into v_black_rating, v_black_games
      from public.profiles where rating_key = substr(v_black_key, 3);
  else
    select rating, games_played into v_black_rating, v_black_games
      from public.guest_ratings where client_id = substr(v_black_key, 3);
  end if;

  v_white_rating := coalesce(v_white_rating, 1200);
  v_white_games  := coalesce(v_white_games, 0);
  v_black_rating := coalesce(v_black_rating, 1200);
  v_black_games  := coalesce(v_black_games, 0);

  -- Expected score: 1 / (1 + 10 ^ ((opponent - self) / 400))
  v_white_e := 1 / (1 + power(10, ((v_black_rating - v_white_rating)::numeric / 400)));
  v_black_e := 1 - v_white_e;

  -- FIDE K-factor schedule: 40 while provisional, 10 from 2400, else 20.
  v_white_k := case when v_white_games < 30 then 40
                    when v_white_rating >= 2400 then 10
                    else 20 end;
  v_black_k := case when v_black_games < 30 then 40
                    when v_black_rating >= 2400 then 10
                    else 20 end;

  -- Round away from zero, so a sub-point gain is still banked.
  v_white_delta := (case when (v_white_k * (v_white_score - v_white_e)) >= 0
                          then floor(v_white_k * (v_white_score - v_white_e) + 0.5)
                          else -floor(-(v_white_k * (v_white_score - v_white_e)) + 0.5) end)::int;
  v_black_delta := (case when (v_black_k * (v_black_score - v_black_e)) >= 0
                          then floor(v_black_k * (v_black_score - v_black_e) + 0.5)
                          else -floor(-(v_black_k * (v_black_score - v_black_e)) + 0.5) end)::int;

  if v_white_key like 'u:%' then
    update public.profiles
       set rating = greatest(1, v_white_rating + v_white_delta),
           games_played = v_white_games + 1,
           last_active_at = now()
     where rating_key = substr(v_white_key, 3);
  else
    insert into public.guest_ratings (client_id, rating, games_played, updated_at)
    values (substr(v_white_key, 3), greatest(1, v_white_rating + v_white_delta), v_white_games + 1, now())
    on conflict (client_id) do update
      set rating = excluded.rating,
          games_played = excluded.games_played,
          updated_at = now();
  end if;

  if v_black_key like 'u:%' then
    update public.profiles
       set rating = greatest(1, v_black_rating + v_black_delta),
           games_played = v_black_games + 1,
           last_active_at = now()
     where rating_key = substr(v_black_key, 3);
  else
    insert into public.guest_ratings (client_id, rating, games_played, updated_at)
    values (substr(v_black_key, 3), greatest(1, v_black_rating + v_black_delta), v_black_games + 1, now())
    on conflict (client_id) do update
      set rating = excluded.rating,
          games_played = excluded.games_played,
          updated_at = now();
  end if;

  update public.games set rated_applied = true where room_id = p_room_id;
end;
$$;

revoke all on function public.apply_rated_result(text, text) from anon, authenticated;

-- Reading a rating, used by the room UI and the profile tab.
create or replace function public.get_rating(
  p_player_key text
) returns table (rating integer, games_played integer)
language sql
stable
security definer
set search_path = public
as $$
  -- Accepts "u:<key>", "g:<id>" or a bare id, matching what the client sends.
  with resolved as (
    select case
      when p_player_key like 'u:%' or p_player_key like 'g:%' then substr(p_player_key, 3)
      else p_player_key
    end as id
  )
  select rating, games_played
  from (
    select p.rating, p.games_played
      from resolved r join public.profiles p on p.rating_key = r.id
    union all
    select g.rating, g.games_played
      from resolved r join public.guest_ratings g on g.client_id = r.id
  ) t
  limit 1;
$$;

revoke all on function public.get_rating(text) from anon, authenticated;