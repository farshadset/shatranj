-- An arena's category is a property of its clock, not a field an admin or a
-- script can pick separately. Derive it in one place so a 15-second arena can
-- never be listed, counted or scored as rapid.

create or replace function public.arena_category_for_time_control(
  p_time_control_ms integer,
  p_increment_ms integer
)
returns text
language sql
immutable
as $function$
  select case
    when p_time_control_ms + 40 * p_increment_ms < 180000 then 'bullet'
    when p_time_control_ms + 40 * p_increment_ms < 600000 then 'blitz'
    else 'rapid'
  end;
$function$;

create or replace function public.enforce_arena_category()
returns trigger
language plpgsql
as $function$
begin
  new.category := public.arena_category_for_time_control(
    new.time_control_ms,
    new.increment_ms
  );
  return new;
end;
$function$;

update public.arena_events
   set category = public.arena_category_for_time_control(time_control_ms, increment_ms)
 where category is distinct from public.arena_category_for_time_control(time_control_ms, increment_ms);

drop trigger if exists arena_events_category_from_time on public.arena_events;
create trigger arena_events_category_from_time
  before insert or update of time_control_ms, increment_ms, category
  on public.arena_events
  for each row execute function public.enforce_arena_category();

alter table public.arena_events
  drop constraint if exists arena_events_category_matches_time;
alter table public.arena_events
  add constraint arena_events_category_matches_time
  check (category = public.arena_category_for_time_control(time_control_ms, increment_ms));

update public.arena_awards a
   set category = e.category
  from public.arena_events e
 where a.arena_id = e.id
   and a.category is distinct from e.category;

delete from public.arena_monthly_scores;

insert into public.arena_monthly_scores
  (profile_id, category, month_key, username, points,
   firsts, seconds, thirds, arenas, updated_at)
select profile_id, category, month_key, max(username),
       sum(points)::integer,
       (count(*) filter (where place = 1))::integer,
       (count(*) filter (where place = 2))::integer,
       (count(*) filter (where place = 3))::integer,
       count(*)::integer,
       now()
  from public.arena_awards
 group by profile_id, category, month_key;
