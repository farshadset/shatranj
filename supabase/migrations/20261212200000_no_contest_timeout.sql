-- A flag that falls on a side which never moved is not a result.
--
-- The opening window aborts a game where nobody made the first move, but once
-- white has moved it is over, and black's clock running out used to be recorded
-- as a win for white even when black had never touched the board. One player
-- having played and the other never having appeared is not a contest, so it now
-- ends as an aborted draw: no winner, no rating, no king badge - only the card
-- saying the game ended without a result.
--
-- Same shape as 'aborted: nobody made the first move' (status draw, winner
-- null), so every reader that already treats aborted games as unplayed keeps
-- working. The live overlay writes the same shape in settleTimeout.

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

  -- No contest: the side that ran out of time never moved at all. That is not
  -- a game either player played - it is the opening window failing late - so it
  -- ends with no result and moves no rating, the same shape the opening-window
  -- abort writes, instead of handing the other side a win over an absent seat.
  if (case when v_row.turn = 'white'
           then ceil(v_row.move_count / 2.0)
           else floor(v_row.move_count / 2.0) end) = 0 then
    update public.games
       set status       = 'draw',
           winner       = null,
           draw_reason  = 'aborted: no contest',
           active_since = null,
           version      = version + 1,
           updated_at   = clock_timestamp()
     where room_id = p_room_id
       and status = 'active'
    returning * into v_row;

    return jsonb_build_object(
      'white_ms', v_row.white_time_ms,
      'black_ms', v_row.black_time_ms,
      'settled', to_jsonb(v_row)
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

revoke all on function public.read_game_clock(p_room_id text) from public;
grant execute on function public.read_game_clock(p_room_id text) to service_role;
