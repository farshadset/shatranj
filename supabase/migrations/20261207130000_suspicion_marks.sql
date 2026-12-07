-- A temporary, escalating "under review" mark for a player.
--
-- The question mark beside a rating used to last only as long as the room it was
-- drawn in, so a repeat offender looked exactly like a first-timer. Here the mark
-- is a fact about the player instead: a count and an expiry.
--
-- The ladder is short at first and doubles-ish with each new mark: an hour, six
-- hours, a day, three days, a week, a month. One suspicious game costs an hour of
-- visibility; a pattern costs a month. After 90 quiet days the count resets, so a
-- single false positive does not follow an honest player forever.
--
-- This is still not an accusation and it gates nothing: no rating is touched and
-- no warning is issued by the mark itself. Containment and warnings keep their
-- own rules.

alter table public.player_strength_profiles
  add column if not exists suspicion_marks integer not null default 0,
  add column if not exists suspicion_marked_until timestamp with time zone;

create or replace function public.note_suspicion(p_player_key text)
returns table(marks integer, marked_until timestamp with time zone)
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_ladder interval[] := array[
    '1 hour',
    '6 hours',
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
