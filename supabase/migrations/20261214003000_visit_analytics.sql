-- Visit counts, kept as aggregates only.
--
-- The question this answers is "which pages, from which city, on what device,
-- and for how long", without knowing who: the request is resolved to a device
-- class, an operating system and a city in memory, and only the counts land
-- here. No IP, no user agent, no cookie and no visitor id is stored, so one row
-- is a number of page views, never a person.
--
-- One row per (day, path, device, os, country, city). The day is UTC, the same
-- frame the rest of the database keeps.

create table if not exists public.visit_daily (
  day date not null,
  path text not null,
  device text not null default 'unknown',
  os text not null default 'unknown',
  country text not null default '',
  city text not null default '',
  views integer not null default 0,
  seconds integer not null default 0,
  updated_at timestamp with time zone not null default now(),
  primary key (day, path, device, os, country, city)
);

create index if not exists visit_daily_day_idx on public.visit_daily (day desc);

-- Written by the ingest route with the service role; nobody else reads or
-- writes it. RLS on with no policies keeps anon and authenticated keys out.
alter table public.visit_daily enable row level security;
revoke all on public.visit_daily from anon, authenticated;
grant select, insert, update on public.visit_daily to service_role;

create or replace function public.record_visit(
  p_path text,
  p_device text default 'unknown',
  p_os text default 'unknown',
  p_country text default '',
  p_city text default '',
  p_seconds integer default 0
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.visit_daily (day, path, device, os, country, city, views, seconds)
  values (
    (now() at time zone 'utc')::date,
    left(coalesce(nullif(p_path, ''), '/'), 120),
    left(coalesce(nullif(p_device, ''), 'unknown'), 20),
    left(coalesce(nullif(p_os, ''), 'unknown'), 20),
    left(coalesce(p_country, ''), 8),
    left(coalesce(p_city, ''), 60),
    1,
    greatest(coalesce(p_seconds, 0), 0)
  )
  on conflict (day, path, device, os, country, city) do update
    set views = public.visit_daily.views + 1,
        seconds = public.visit_daily.seconds + excluded.seconds,
        updated_at = now();
$$;

revoke all on function public.record_visit(text, text, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.record_visit(text, text, text, text, text, integer) to service_role;

-- Aggregates are kept for a year at most: the panel reads at most 90 days, and
-- a year is enough to compare a season with the one before it.
create or replace function public.prune_visit_daily()
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.visit_daily
   where day < (now() at time zone 'utc')::date - 400;
$$;

revoke all on function public.prune_visit_daily() from public, anon, authenticated;
grant execute on function public.prune_visit_daily() to service_role;

-- The function shape changed; make PostgREST see it without a restart.
notify pgrst, 'reload schema';
