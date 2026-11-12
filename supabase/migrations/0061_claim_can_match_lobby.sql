-- Quick match used to only scan the matchmaking queue (matchmaking_open), so a
-- player clicking "جست‌وجوی دوباره" or "تلاش مجدد" never played against someone
-- whose room was sitting in the lobby waiting for a click — even with the exact
-- same clock. A lobby host has published the room and wants an opponent, so the
-- claim now also seats against published rooms. Three guards keep that from
-- grabbing something nobody asked to have filled:
--   - only exact clock match: the player chose a time control and gets that one,
--     never "whatever the lobby happens to have";
--   - not a bot game: the bot's second seat is never a stranger's;
--   - not correspondence: those are entered from the correspondence list, and
--     a queued player picking up a days-long game is not what anyone clicked.
-- "Match any time control" stays queue-only for the same reason: it means
-- "any quick game", not "a stranger's 30-minute lobby game".
create or replace function public.claim_waiting_room(
  p_player_id text,
  p_player_name text,
  p_time_control_ms integer,
  p_increment_ms integer,
  p_match_any_time_control boolean default false,
  p_exclude_room_id text default null,
  p_client_id text default null,
  p_player_rating integer default null
)
returns table (out_room_id text, out_version integer, out_color text, out_status text)
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_candidate public.games;
  v_player jsonb;
begin
  v_player := jsonb_build_object('id', p_player_id, 'name', p_player_name);

  select * into v_candidate
    from public.games g
   where g.status = 'waiting'
     and g.black_player_id is null
     and (
       g.matchmaking_open
       or (
         g.lobby_open
         and g.opponent_is_bot = false
         and g.correspondence = false
         and p_match_any_time_control = false
         and g.time_control_ms = p_time_control_ms
         and g.increment_ms = p_increment_ms
       )
     )
     and (
       g.matchmaking_expires_at is null
       or g.matchmaking_expires_at > now()
     )
     and (p_exclude_room_id is null or g.room_id <> p_exclude_room_id)
     and (
       p_client_id is null
       or not exists (
         select 1
           from public.game_sessions s
          where s.room_id = g.room_id
            and s.client_id = p_client_id
       )
     )
   order by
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
           version         = version + 1,
           updated_at      = now()
     where room_id = v_candidate.room_id
       and version = v_candidate.version
    returning * into v_candidate;
  else
    update public.games
       set black_player          = v_player,
           black_player_id       = p_player_id,
           status                = 'active',
           active_since          = now(),
           matchmaking_expires_at = null,
           version               = version + 1,
           updated_at            = now()
     where room_id = v_candidate.room_id
       and version = v_candidate.version
    returning * into v_candidate;
  end if;

  if v_candidate.room_id is null then
    return;
  end if;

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
$function$;
