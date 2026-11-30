alter table public.games
  add column if not exists rematch_room_id text;

CREATE OR REPLACE FUNCTION public.accept_rematch(p_old_room_id text, p_new_room_id text, p_white_player_id text, p_white_player_name text, p_black_player_id text, p_black_player_name text, p_time_control_ms integer, p_increment_ms integer, p_start_fen text)
 RETURNS games
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_game public.games;
begin
  insert into public.games (
    room_id, fen, time_control_ms, increment_ms,
    white_time_ms, black_time_ms, status,
    white_player, white_player_id,
    black_player, black_player_id,
    active_since
  )
  values (
    p_new_room_id, p_start_fen, p_time_control_ms, p_increment_ms,
    p_time_control_ms, p_time_control_ms, 'active',
    jsonb_build_object('id', p_white_player_id, 'name', p_white_player_name, 'color', 'white'),
    p_white_player_id,
    jsonb_build_object('id', p_black_player_id, 'name', p_black_player_name, 'color', 'black'),
    p_black_player_id,
    now()
  )
  on conflict (room_id) do update
    set status       = 'active',
        active_since = now(),
        updated_at   = now()
  returning * into v_game;

  if v_game.room_id is null then
    raise exception 'REMATCH_FAILED' using errcode = 'P0001';
  end if;

  -- The finished room stays readable, but it must no longer carry the offer that
  -- has just been accepted. The pointer is how the offerer, still polling this
  -- room, learns which room to follow without waiting for its moved session to
  -- stop resolving.
  update public.games
     set rematch_offer = null,
         rematch_room_id = p_new_room_id,
         version = version + 1,
         updated_at = now()
   where room_id = p_old_room_id;

  -- Both tokens move to the new room, so no client has to re-authenticate and no
  -- token is ever transmitted between players.
  update public.game_sessions
     set room_id = p_new_room_id,
         color   = case when player_id = p_white_player_id then 'white' else 'black' end,
         last_seen_at = now()
   where room_id = p_old_room_id
     and player_id in (p_white_player_id, p_black_player_id);

  if not found then
    raise exception 'REMATCH_SESSIONS_MISSING' using errcode = 'P0001';
  end if;

  return v_game;
end;
$function$
;
