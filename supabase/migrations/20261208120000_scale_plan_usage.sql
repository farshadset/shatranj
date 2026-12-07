-- What each plan actually spends, so the scale page can show which plan is heavy
-- rather than only a site-wide total. Daily counters are per identity; a signed-in
-- identity is `u:<username>`, so the plan comes from the profile it names. Guests
-- and IP-counted visitors have no plan and are reported as free.
--
-- This counts analyses and keys, not engine seconds: a second is charged inside
-- the search and the plan is not threaded down to it yet. Counts are enough to see
-- which plan is used, and the depth each plan may run at explains the rest.

create or replace function public.scale_plan_usage(p_days integer default 7)
returns table (plan text, analyses bigint, keys bigint)
language sql
security definer
set search_path = public
as $$
  with params as (
    select least(greatest(coalesce(p_days, 7), 1), 35) as days
  ),
  window_days as (
    select generate_series(
      (now() at time zone 'Asia/Tehran')::date - (params.days - 1),
      (now() at time zone 'Asia/Tehran')::date,
      interval '1 day'
    )::date as day
    from params
  )
  select
    coalesce(p.plan, 'free') as plan,
    coalesce(sum(du.used) filter (where du.feature = 'analysis'), 0)::bigint as analyses,
    coalesce(sum(du.used) filter (where du.feature = 'key'), 0)::bigint as keys
  from public.daily_usage du
  join window_days w on w.day = du.day
  left join public.profiles p
    on du.identity like 'u:%'
   and p.normalized_username = substring(du.identity from 3)
  group by coalesce(p.plan, 'free')
  order by 1;
$$;

revoke all on function public.scale_plan_usage(integer) from public;
grant execute on function public.scale_plan_usage(integer) to service_role;
