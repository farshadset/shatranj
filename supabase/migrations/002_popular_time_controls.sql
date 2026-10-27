-- The dashboard's "زمان‌بندی‌های محبوب" card, served from the games table itself.
--
-- PostgREST cannot group rows on its own, and the panel is a reader, not a writer:
-- a single stable function keeps the aggregation with the database and off a JS loop
-- that would have to pull every game row to count it. A room that was never played
-- (still `waiting`) carries a control nobody experienced, so it is left out; bot
-- games stay in, because their `time_control_ms` is stored and the rung the player
-- chose is a real preference.
--
-- RLS does not apply to a SECURITY DEFINER function taken by the service-role client,
-- but the function exists at all so that "how many games ran at each control" is one
-- question the database answers, not a scan the panel performs.

create or replace function popular_time_controls()
returns table (
  time_control_ms integer,
  increment_ms integer,
  games bigint
)
language sql
stable
security definer
set search_path = public
as $$
  select
    g.time_control_ms,
    g.increment_ms,
    count(*) as games
  from games g
  where g.status <> 'waiting'
  group by g.time_control_ms, g.increment_ms
  order by games desc, time_control_ms asc
  limit 8;
$$;

revoke all on function popular_time_controls() from anon, authenticated;
