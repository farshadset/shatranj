-- claim_waiting_room matched any room sitting in the matchmaking queue
-- (matchmaking_open) regardless of clock, so a player who clicked a 5-minute
-- online game could be seated against someone who queued for 1 minute — and the
-- game then ran on whichever clock the room was created with. The exact-clock
-- filter only ever guarded the lobby_open branch.
--
-- The queue branch now demands the same exact clock (time_control_ms AND
-- increment_ms) unless the seeker explicitly asked to match any time control.
-- Different clocks mean different intents; a shared queue is not permission to
-- cross them.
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
       (
         g.matchmaking_open
         and (
           p_match_any_time_control
           or (g.time_control_ms = p_time_control_ms and g.increment_ms = p_increment_ms)
         )
       )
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

revoke all on function public.claim_waiting_room(text, text, integer, integer, boolean, text, text, integer) from public;
grant execute on function public.claim_waiting_room(text, text, integer, integer, boolean, text, text, integer) to service_role;
grant execute on function public.claim_waiting_room(text, text, integer, integer, boolean, text, text, integer) to anon;
grant execute on function public.claim_waiting_room(text, text, integer, integer, boolean, text, text, integer) to authenticated;
