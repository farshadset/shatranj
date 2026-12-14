-- The dashboard's "زمان‌بندی‌های محبوب" card, answering "for which site".
--
-- The old function counted only our own games. Imported history (lichess and
-- chess.com) also carries a time control, and a manager asking which control is
-- popular wants to know whether it is popular here or on a provider: a 60+0 that
-- is entirely imported says nothing about this site's lobby.
--
-- One row per (control, source) for the eight controls with the most games in
-- total. Site controls are stored in milliseconds; the providers' `time_control`
-- text is seconds[+increment], parsed into the same unit so one label fits all.
-- A value that is not that shape (chess.com's daily "1/86400") is not a clock and
-- is left out rather than misread.
--
-- The old function is kept: it is granted to anon/authenticated on the hosted
-- project, and replacing it would change a public signature for a card that is
-- the only caller.

create or replace function public.popular_time_controls_by_source()
returns table (
  time_control_ms integer,
  increment_ms integer,
  source text,
  games bigint
)
language sql
stable
security definer
set search_path = public
as $$
  with site as (
    select
      g.time_control_ms,
      g.increment_ms,
      'site'::text as source,
      count(*)::bigint as games
    from public.games g
    where g.status <> 'waiting'
    group by g.time_control_ms, g.increment_ms
  ),
  provider as (
    select
      (parsed.match)[1]::integer * 1000 as time_control_ms,
      coalesce((parsed.match)[2]::integer, 0) * 1000 as increment_ms,
      i.provider::text as source,
      count(*)::bigint as games
    from public.imported_games i
    cross join lateral (
      select regexp_match(coalesce(i.time_control, ''), '^(\d+)(?:\+(\d+))?$') as match
    ) parsed
    where parsed.match is not null
      and (parsed.match)[1]::integer > 0
    group by 1, 2, 3
  ),
  combined as (
    select * from site
    union all
    select * from provider
  ),
  top as (
    select time_control_ms, increment_ms, sum(games) as total
    from combined
    group by 1, 2
    order by total desc, time_control_ms asc
    limit 8
  )
  select c.time_control_ms, c.increment_ms, c.source, c.games
  from combined c
  join top t using (time_control_ms, increment_ms)
  order by t.total desc, c.time_control_ms asc, c.source;
$$;

revoke all on function public.popular_time_controls_by_source() from public, anon, authenticated;
grant execute on function public.popular_time_controls_by_source() to service_role;
