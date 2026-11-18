-- Makes the lag refund visible.
--
-- The policy had no measurement: the browser's claim lived in a process-local
-- map, and the refund was a parameter that `apply_game_move` used and forgot.
-- The only way to judge the policy was to trust the code, and this repository
-- has already paid for that twice — a seed count that never counted and mirror
-- writes that charged twice, both invisible until somebody read the rows.
--
-- Two integers on the move row make the policy auditable without adding a write:
-- the move is written anyway, and the values were already in the server's hand
-- when it called this function. `lag_claim_ms` is the mover's last report about
-- its own round trip — recorded even when no refund follows (a bot game has no
-- clock, and the claim is still the only network sample the server sees), so a
-- distribution has a denominator. `lag_refund_ms` is what actually softened the
-- charge, after the bank and the elapsed clamped it, and it is what replaying
-- the bank over a game can be checked against.
--
-- The claim is kept per move, not per poll; the poll path still writes nothing.
--
-- The STALE_VERSION raises below also changed code, from 40001 to PT409. 40001 is
-- serialization_failure, and PostgREST 14 retries that forever: one stale move
-- became an endless transaction loop, which is exactly the kind of load that has
-- taken this database down before. PT409 maps to an HTTP 409 and does not retry;
-- the message is unchanged, so the app still reads it as STALE_VERSION.

alter table public.game_moves
  add column if not exists lag_claim_ms integer not null default 0,
  add column if not exists lag_refund_ms integer not null default 0;

comment on column public.game_moves.lag_claim_ms is
  'The mover''s last reported x-chess-lag before this move, in ms. Recorded even when no refund applies.';
comment on column public.game_moves.lag_refund_ms is
  'The part of the mover''s elapsed that was refunded as connection lag, in ms, after bank and elapsed clamps.';

drop function if exists public.apply_game_move(
  p_room_id text, p_from text, p_to text, p_san text, p_piece text,
  p_fen text, p_pgn text, p_turn text,
  p_white_time_ms integer, p_black_time_ms integer, p_increment_ms integer,
  p_expected_version integer, p_winner text, p_draw_reason text,
  p_last_move jsonb, p_active_since timestamptz, p_status text,
  p_clear_draw_offer boolean, p_moved_color text, p_lag_refund_ms integer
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
  -- database's own timestamp rather than any value the caller computed. A
  -- write without it is the overlay's mirror of a charge already made in
  -- memory, and its clocks pass through untouched.
  p_moved_color text default null,
  -- How much of the mover's elapsed time was connection lag rather than
  -- thought, as the server bounded it. Subtracted from the measured elapsed
  -- before the charge and the flag verdict alike.
  p_lag_refund_ms integer default 0,
  -- What the mover last claimed its own round trip was. Travels with the
  -- move so the row can explain the refund above it; it changes no verdict.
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

  -- The clock is charged here, on the database's clock, for every real move in
  -- a game that has one. A bot game has none — the stored numbers pass through
  -- untouched, the same contract `clocksAfterMove` used to keep. A mirror
  -- write has no `p_moved_color`: the charge was made where the move was
  -- applied, and this function records it rather than judging it again.
  --
  -- The verdict comes before the move: a player whose time was gone when the
  -- write ran has not completed a move, so the position, the move record and
  -- the opening window are left exactly as they were and the flag is what the
  -- row says. Whoever moves first against an expired clock — the mover trying
  -- again, a poll noticing — records the same loss either way.
  if v_is_move and p_moved_color is not null
     and not v_game.opponent_is_bot and v_game.active_since is not null then
    v_elapsed_ms := greatest(
      0,
      ceil(extract(epoch from (clock_timestamp() - v_game.active_since)) * 1000)
    );
    -- The refund can soften a move but never pay for time that was not
    -- spent: it is clamped to the elapsed it is subtracted from.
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
