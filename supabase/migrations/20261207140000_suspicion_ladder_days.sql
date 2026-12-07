-- The review mark starts at a day, not an hour.
--
-- An hour was too quiet to be a consequence: a suspicious game could be played,
-- marked and forgotten before the mark expired, and a second offence arrived as a
-- "first" one. The ladder now begins at a day and keeps the same tail (3, 7 and
-- 30 days). The 90-day reset in the function still applies, measured from expiry.
--
-- Everything else about the function is unchanged: it is display-only, it never
-- touches a rating or issues a warning, and the window is served from the server's
-- clock so a player cannot extend or hide it.

create or replace function public.note_suspicion(p_player_key text)
returns table(marks integer, marked_until timestamp with time zone)
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_ladder interval[] := array[
    '1 day',
    '3 days',
    '7 days',
    '30 days'
  ]::interval[];
  v_marks integer;
  v_until timestamp with time zone;
begin
  if p_player_key is null or length(trim(p_player_key)) = 0 then
    return;
  end if;

  insert into public.player_strength_profiles (player_key)
  values (p_player_key)
  on conflict (player_key) do nothing;

  select p.suspicion_marks, p.suspicion_marked_until
    into v_marks, v_until
    from public.player_strength_profiles p
   where p.player_key = p_player_key
     for update;

  -- A mark that expired long ago is history, not a pattern.
  if v_marks > 0 and (v_until is null or v_until < now() - interval '90 days') then
    v_marks := 0;
  end if;

  v_marks := v_marks + 1;
  v_until := now() + v_ladder[least(v_marks, array_length(v_ladder, 1))];

  update public.player_strength_profiles
     set suspicion_marks = v_marks,
         suspicion_marked_until = v_until,
         updated_at = now()
   where player_key = p_player_key;

  return query select v_marks, v_until;
end;
$function$;

revoke all on function public.note_suspicion(text) from public, anon, authenticated;
grant execute on function public.note_suspicion(text) to service_role;
