-- The scale dashboard can now ask for a full year. The old guard capped the
-- series at 90 days, which silently truncated the one-year view to three months.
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
     from public.puzzle_attempts pa
     where (pa.created_at at time zone 'Asia/Tehran')::date = d.day)::bigint as puzzles,
    coalesce((select eb.seconds
      from public.engine_budget eb
      where eb.day = d.day), 0)::numeric as engine_seconds
  from days d
  order by d.day;
$$;

revoke all on function public.scale_daily_series(integer) from public;
grant execute on function public.scale_daily_series(integer) to service_role;
