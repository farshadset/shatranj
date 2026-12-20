-- Arena win streak: a win is worth 2 points, the second consecutive win 3,
-- and the third and every following consecutive win 4. A draw (1 point) or a
-- loss (0 points) resets the streak.

alter table public.arena_participants
  add column if not exists win_streak integer not null default 0 check (win_streak >= 0);

create or replace function public.record_arena_result(
  p_match_id uuid,
  p_result text
) returns jsonb
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $function$
declare
  v_match public.arena_matches%rowtype;
  v_white_score integer;
  v_black_score integer;
  v_white_streak integer;
  v_black_streak integer;
begin
  if p_result not in ('white', 'black', 'draw', 'void') then
    raise exception 'RESULT_INVALID';
  end if;

  select * into v_match from public.arena_matches where id = p_match_id for update;
  if not found then
    raise exception 'MATCH_NOT_FOUND';
  end if;
  if v_match.cancelled_at is not null or v_match.status = 'cancelled' then
    return jsonb_build_object('settled', false, 'cancelled', true);
  end if;
  if v_match.settled_at is not null then
    return jsonb_build_object('settled', false, 'already', true);
  end if;

  if p_result = 'void' then
    update public.arena_matches
       set status = 'cancelled',
           cancelled_at = now(),
           cancel_reason = 'no_contest',
           settled_at = now()
     where id = p_match_id;
    return jsonb_build_object('settled', false, 'cancelled', true);
  end if;

  insert into public.arena_participants (arena_id, profile_id, username)
  values
    (v_match.arena_id, v_match.white_profile_id, v_match.white_username),
    (v_match.arena_id, v_match.black_profile_id, v_match.black_username)
  on conflict (arena_id, profile_id) do update
    set username = excluded.username, updated_at = now();

  select win_streak into v_white_streak
    from public.arena_participants
   where arena_id = v_match.arena_id and profile_id = v_match.white_profile_id
   for update;
  select win_streak into v_black_streak
    from public.arena_participants
   where arena_id = v_match.arena_id and profile_id = v_match.black_profile_id
   for update;

  if p_result = 'draw' then
    v_white_score := 1;
    v_black_score := 1;
    v_white_streak := 0;
    v_black_streak := 0;
  elsif p_result = 'white' then
    v_white_streak := coalesce(v_white_streak, 0) + 1;
    v_white_score := least(v_white_streak + 1, 4);
    v_black_streak := 0;
    v_black_score := 0;
  else
    v_black_streak := coalesce(v_black_streak, 0) + 1;
    v_black_score := least(v_black_streak + 1, 4);
    v_white_streak := 0;
    v_white_score := 0;
  end if;

  update public.arena_matches
     set status = 'finished',
         result = p_result,
         white_score = v_white_score,
         black_score = v_black_score,
         settled_at = now()
   where id = p_match_id;

  update public.arena_participants
     set points = points + v_white_score,
         games_played = games_played + 1,
         wins = wins + case when p_result = 'white' then 1 else 0 end,
         draws = draws + case when p_result = 'draw' then 1 else 0 end,
         losses = losses + case when p_result = 'black' then 1 else 0 end,
         win_streak = v_white_streak,
         updated_at = now()
   where arena_id = v_match.arena_id and profile_id = v_match.white_profile_id;

  update public.arena_participants
     set points = points + v_black_score,
         games_played = games_played + 1,
         wins = wins + case when p_result = 'black' then 1 else 0 end,
         draws = draws + case when p_result = 'draw' then 1 else 0 end,
         losses = losses + case when p_result = 'white' then 1 else 0 end,
         win_streak = v_black_streak,
         updated_at = now()
   where arena_id = v_match.arena_id and profile_id = v_match.black_profile_id;

  return jsonb_build_object('settled', true);
end;
$function$;

revoke all on function public.record_arena_result(uuid, text) from public;
grant execute on function public.record_arena_result(uuid, text) to service_role;
