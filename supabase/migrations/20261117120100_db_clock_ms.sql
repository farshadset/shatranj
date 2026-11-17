-- The database's own time, in milliseconds, for the process to read once and
-- then keep.
--
-- The live-room overlay charges and drains clocks in memory between moves.
-- Its wall (`Date.now()`) is not the wall that stamped `active_since` — that
-- was `clock_timestamp()` on the database, set by `join_game`, a database-path
-- move, or `coalesce(p_active_since, clock_timestamp())` when a mirror write
-- carried no anchor. Charging `Date.now() - anchor` across those two walls
-- makes a player's remaining time depend on how far the server's clock and
-- the database's clock disagree, which is nobody's move.
--
-- `db_clock_ms` lets the process measure that disagreement once: the
-- midpoint of its own timestamps around the call estimates the database's
-- clock to within half a round trip, and the overlay then reads the database's
-- wall as `Date.now() + offset` for every charge, drain and anchor it stamps.
-- The function is volatile on purpose: `stable` invites the planner to fold
-- repeated calls into one value, and this one exists to be a fresh reading
-- every time it is asked.
create or replace function public.db_clock_ms()
 returns double precision
 language sql
 volatile
as $function$
  select extract(epoch from clock_timestamp()) * 1000.0
$function$
;

revoke all on function public.db_clock_ms() from public;
grant execute on function public.db_clock_ms() to service_role;
