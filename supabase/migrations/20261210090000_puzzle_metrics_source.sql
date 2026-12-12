-- Puzzle activity is counted where the current flow writes it.
--
-- The scale dashboard read puzzle_attempts, puzzle_progress and puzzle_player_stats,
-- but the puzzle tab has not written those tables for a while: apply_puzzle_result
-- writes puzzle_ratings and puzzle_seen (keyed by player_key, so guests count too).
-- The puzzle numbers on the scale page were therefore always zero. Both readers are
-- pointed at puzzle_seen here.
--
-- The older tables are marked retired rather than dropped: functions from the earlier
-- puzzle implementation (in the original schema dump) still read them, so dropping
-- them means rewriting those functions too. A comment says what they are; a later
-- migration can remove them once those functions are gone.

create or replace function public.scale_capacity_usage()
returns table (metric text, used numeric)
language sql
security definer
set search_path = public
as $$
  with today as (
    select (now() at time zone 'Asia/Tehran')::date as day
  )
  select 'profiles'::text, count(*)::numeric
  from public.profiles
  union all
  select 'bronze_profiles', count(*)::numeric
  from public.profiles where plan = 'bronze'
  union all
  select 'silver_profiles', count(*)::numeric
  from public.profiles where plan = 'silver'
  union all
  select 'gold_profiles', count(*)::numeric
  from public.profiles where plan = 'gold'
  union all
  select 'paid_profiles', count(*)::numeric
  from public.profiles where plan in ('bronze', 'silver', 'gold')
  union all
  select 'daily_analyses', coalesce(sum(du.used), 0)::numeric
  from public.daily_usage du, today
  where du.feature = 'analysis' and du.day = today.day
  union all
  select 'daily_keys', coalesce(sum(du.used), 0)::numeric
  from public.daily_usage du, today
  where du.feature = 'key' and du.day = today.day
  union all
  select 'daily_games', count(*)::numeric
  from public.games g, today
  where (g.created_at at time zone 'Asia/Tehran')::date = today.day
  union all
  select 'daily_puzzles', count(*)::numeric
  from public.puzzle_seen ps, today
  where (ps.first_seen_at at time zone 'Asia/Tehran')::date = today.day
  union all
  select 'active_games', count(*)::numeric
  from public.games where status = 'active'
  union all
  select 'queue_depth', count(*)::numeric
  from public.game_analysis_queue where attempts < 5
  union all
  select 'engine_seconds',
         coalesce((
           select eb.seconds
           from public.engine_budget eb
           where eb.day = (now() at time zone 'utc')::date
         ), 0)::numeric
  union all
  select 'online_sessions', count(distinct gs.client_id)::numeric
  from public.game_sessions gs
  where gs.client_id <> ''
    and gs.last_seen_at >= now() - interval '5 minutes';
$$;

revoke all on function public.scale_capacity_usage() from public;
grant execute on function public.scale_capacity_usage() to service_role;

create or replace function public.scale_daily_series(p_days integer default 14)
returns table (
  day date,
  games bigint,
  analyses bigint,
  keys bigint,
  puzzles bigint,
  engine_seconds numeric
)
language sql
security definer
set search_path = public
as $$
  with params as (
    select least(greatest(coalesce(p_days, 14), 1), 366) as days
  ),
  days as (
    select generate_series(
      (now() at time zone 'Asia/Tehran')::date - (params.days - 1),
      (now() at time zone 'Asia/Tehran')::date,
      interval '1 day'
    )::date as day
    from params
  )
  select
    d.day,
    (select count(*)
     from public.games g
     where (g.created_at at time zone 'Asia/Tehran')::date = d.day)::bigint as games,
    coalesce((select sum(du.used)
      from public.daily_usage du
      where du.feature = 'analysis' and du.day = d.day), 0)::bigint as analyses,
    coalesce((select sum(du.used)
      from public.daily_usage du
      where du.feature = 'key' and du.day = d.day), 0)::bigint as keys,
    (select count(*)
     from public.puzzle_seen ps
     where (ps.first_seen_at at time zone 'Asia/Tehran')::date = d.day)::bigint as puzzles,
    coalesce((select eb.seconds
      from public.engine_budget eb
      where eb.day = d.day), 0)::numeric as engine_seconds
  from days d
  order by d.day;
$$;

revoke all on function public.scale_daily_series(integer) from public;
grant execute on function public.scale_daily_series(integer) to service_role;
comment on table public.puzzle_attempts is
  'Retired: the current puzzle flow writes puzzle_seen and puzzle_ratings. Kept because older schema functions still read it.';
comment on table public.puzzle_progress is
  'Retired: the current puzzle flow writes puzzle_seen. Kept because older schema functions still read it.';
comment on table public.puzzle_player_stats is
  'Retired: current puzzle ratings live in puzzle_ratings. Kept because older schema functions still read it.';
