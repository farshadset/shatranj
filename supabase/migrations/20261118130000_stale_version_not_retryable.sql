-- A stale write is not a transient failure, and PostgREST must not treat it as one.
--
-- `join_game` and `set_game_offer` raised STALE_VERSION with SQLSTATE 40001,
-- `serialization_failure`. PostgREST 14 retries that code without limit: one
-- request becomes an endless stream of independent transactions, the client never
-- receives a response, and the retries keep the database busy long after the
-- click that caused them. It is a documented PostgREST 14 defect (fixed in 16),
-- and Supabase's own troubleshooting note says to use a non-retryable code or a
-- `PT` code for the intended HTTP status.
--
-- `PT409` is exactly that: PostgREST returns HTTP 409 and does not retry. The
-- message stays `STALE_VERSION`, which is what the server's `translateRpcError`
-- matches on, so callers keep the same typed error and the same 409 they had.
-- `apply_game_move` carries the same change in the previous migration, where the
-- function is recreated for the lag columns.

CREATE OR REPLACE FUNCTION public.join_game(p_room_id text, p_player jsonb, p_player_id text, p_expected_version integer)
 RETURNS games
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
    raise sqlstate 'PT409' using message = 'STALE_VERSION';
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
$function$
;

CREATE OR REPLACE FUNCTION public.set_game_offer(p_room_id text, p_kind text, p_offer jsonb DEFAULT NULL::jsonb, p_expected_version integer DEFAULT NULL::integer)
 RETURNS games
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_game public.games;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_room_id, 0));

  update public.games
     set draw_offer    = case when p_kind = 'draw' then p_offer else draw_offer end,
         rematch_offer = case when p_kind = 'rematch' then p_offer else rematch_offer end,
         version        = version + 1,
         updated_at     = clock_timestamp()
   where room_id = p_room_id
     and (p_expected_version is null or version = p_expected_version)
  returning * into v_game;

  if v_game.room_id is null then
    raise sqlstate 'PT409' using message = 'STALE_VERSION';
  end if;

  return v_game;
end;
$function$
;
