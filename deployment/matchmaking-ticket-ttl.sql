-- ###########################################################################
-- Matchmaking tickets expire.
--
-- The defect
-- ----------
-- matchmaking_open answered "may a stranger be seated here", and nothing else. It
-- was a boolean with no deadline, so a waiting room stayed claimable forever.
-- The client ran a fifteen second countdown and then showed retry / share /
-- play-with-bot, but that countdown lived only in the browser: nothing told the
-- queue. A player who read the message, did not press anything, and left the tab
-- open was still a live candidate, and the next seeker to press "play online"
-- was seated into that room and started a game the first player was never told
-- about — behind a panel still saying no opponent had been found.
--
-- Two rooms in this database were sitting in exactly that state, waiting and
-- open, long after their owners had walked away.
--
-- The pattern
-- -----------
-- This is a matchmaking ticket with a server-side TTL, which is how AWS GameLift
-- FlexMatch models it (a placement request that times out and has to be
-- resubmitted to re-enter the queue) and how queue bots model it (a timeout
-- stamped on the queue entry). In distributed systems terms it is a lease: a
-- time-bounded right to be matched, released on expiry and re-acquired by an
-- explicit action. The three properties that make it correct are all here:
--
--   1. The deadline is stored, so it survives the client. A browser timer cannot:
--      close the tab, lose the network, or sleep and the timer is simply gone,
--      while the row keeps answering the queue.
--   2. Expiry is enforced where matching happens, in claim_waiting_room, rather
--      than by cleaning up the table. Nothing has to run for a lapsed ticket to
--      stop being matchable.
--   3. Re-entering is a separate, explicit write. Pressing retry mints a fresh
--      deadline, so leaving and rejoining are distinct events that can be told
--      apart, instead of one flag that silently flips on and off.
--
-- What is deliberately not here
-- -----------------------------
-- No sweep deletes expired rooms. matchmaking_open only governs the public queue,
-- and join_game does not consult it, so a room whose ticket has lapsed is still
-- joinable by anyone following a shared link. That is the point of the "share
-- link" button on the very panel this change is about: the ticket governs being
-- matched with a stranger, and nothing else. Deleting lapsed tickets would break
-- those links.
--
-- Table growth is already handled by prune_stale_games, which clears waiting
-- rooms untouched for six hours. That is the right job for it and the wrong one
-- here: six hours is far longer than the window in which this bug was visible,
-- and a room is matchable for every second of it.
--
-- Existing rows are left null, which means no deadline: an unlimited ticket.
-- There are only a handful and they are abandoned, but null is the honest
-- encoding of "this row predates the deadline" and it fails open towards a room
-- nobody is sitting in, rather than stranding a live player out of the queue.
-- ###########################################################################

alter table public.games
  add column if not exists matchmaking_expires_at timestamptz;

-- The queue scan filters on exactly these three things and orders by created_at.
-- Every waiting room ever created stays in the table, including the abandoned
-- ones, so without this the candidate scan degrades towards a sequential scan as
-- the table grows. A partial index keeps it to the rows that can actually be
-- matched.
create index if not exists games_matchmaking_queue_idx
  on public.games (created_at)
  where status = 'waiting' and matchmaking_open;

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
  text, text, integer, integer, text, boolean, boolean, integer, jsonb, jsonb, text, text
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
    active_since, matchmaking_open, matchmaking_expires_at,
    opponent_is_bot, bot_rating
  )
  values (
    p_room_id, p_status, p_fen, p_time_control_ms, p_increment_ms,
    p_time_control_ms, p_time_control_ms,
    p_white_player, p_black_player, p_white_player_id, p_black_player_id,
    case when p_status = 'active' then now() else null end,
    coalesce(p_matchmaking_open, false),
    p_matchmaking_expires_at,
    coalesce(p_opponent_is_bot, false),
    p_bot_rating
  )
  on conflict (room_id) do update
    set updated_at = now(),
        matchmaking_open = coalesce(excluded.matchmaking_open, false),
        -- Refreshed with the flag rather than left alone on a conflict. The deadline
        -- belongs to the ticket, and a ticket that is reissued is a new one: a
        -- rematch or a retry re-enters the queue with a full window, and a room
        -- recreated private must not carry the old room's deadline forward.
        matchmaking_expires_at = excluded.matchmaking_expires_at,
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

-- ---------------------------------------------------------------------------
-- join_game
--
-- The other way a waiting room becomes a game: somebody follows a shared link.
-- It spends the ticket here too, for the same reason claim_waiting_room does — a
-- room that is playing has no business carrying the deadline it was queued under.
--
-- The signature is unchanged, so this replaces rather than overloads.
-- ---------------------------------------------------------------------------
create or replace function public.join_game(
  p_room_id text,
  p_player jsonb,
  p_player_id text,
  p_expected_version integer
) returns games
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
         -- Only a room that is still waiting holds a ticket, so a room that has
         -- just become a game gives it up.
         matchmaking_expires_at = case
                                   when v_now_active then null
                                   else matchmaking_expires_at
                                 end,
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

-- ---------------------------------------------------------------------------
-- claim_waiting_room
--
-- This is where the ticket is enforced, which is the point of putting it here
-- rather than in the room page: nothing has to run, and no client has to
-- remember, for a lapsed ticket to stop being redeemable. The signature is
-- unchanged, so this replaces the function rather than overloading it.
-- ---------------------------------------------------------------------------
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
     -- A lapsed ticket is not a ticket. This is the enforcement point for the
     -- whole feature: the player's browser may still be counting down, or may
     -- have stopped counting entirely, and neither changes whether this row can
     -- be matched. Null means no deadline was ever issued.
     and (
       g.matchmaking_expires_at is null
       or g.matchmaking_expires_at > now()
     )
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
           -- The ticket has been spent. A room that is now playing must not be
           -- offered to the queue again even if it were somehow reset to
           -- waiting, and leaving a deadline behind would misreport a live game
           -- as an expiring one to the player sitting in it.
           matchmaking_expires_at = null,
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

  -- The opening window starts here too, not only in join_game.
  --
  -- This room became active in the branch above, and join_game -- the other way a
  -- waiting room becomes a game, somebody following a shared link -- opens the
  -- window itself. Claiming a seat is the same event reached by a different door,
  -- so it has to open the same window. It did not: a game matched through the
  -- queue had no row here at all, which first_move_state reports as "no countdown",
  -- which left the player facing an opponent who could sit and think for ever with
  -- nothing to reclaim the game on. The two paths have to be identical or the
  -- protection depends on which seat the opponent arrived through.
  --
  -- on conflict do nothing, for the same reason it is there in join_game: the row
  -- is keyed by room, and a room can only become active once.
  if v_candidate.status = 'active' then
    insert into public.game_first_move (room_id, started_at, seconds)
    values (
      v_candidate.room_id,
      now(),
      public.first_move_seconds(v_candidate.time_control_ms)
    )
    on conflict (room_id) do nothing;
  end if;

  return query
    select v_candidate.room_id,
           v_candidate.version,
           case when v_candidate.white_player_id = p_player_id then 'white' else 'black' end,
           v_candidate.status;
end;
$$;
