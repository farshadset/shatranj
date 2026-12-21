-- Usage events: what an interactive tool was used for, when, and where the
-- answer was computed.
--
-- `feature_usage` is a running total with no history: the dashboard could say
-- "how many ever" but not "how many this week", and nothing recorded whether an
-- analysis was answered by the reader's browser engine or by the server's. One
-- row per counted use answers both questions: `admin_usage_counts` aggregates
-- any set of windows in one call, and `source` separates browser answers from
-- server ones.
--
-- The rows are written by the usage beacon with the service role, like the
-- counter beside them. RLS is on with no policies, so anon and authenticated
-- keys can neither read nor write.

create table if not exists public.usage_events (
  id bigint generated always as identity primary key,
  feature text not null,
  source text check (source in ('browser', 'server')),
  event_id text not null default gen_random_uuid()::text,
  created_at timestamp with time zone not null default now()
);

create index if not exists usage_events_created_at_idx
  on public.usage_events (created_at);

-- The dedup key: one click carries one event id, and a browser fallback to the
-- server reuses it, so retrying or double-sending can never count twice.
create unique index if not exists usage_events_feature_event_idx
  on public.usage_events (feature, event_id);

alter table public.usage_events enable row level security;

create or replace function public.record_usage_event(
  p_feature text,
  p_source text default null,
  p_event_id text default null
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.usage_events (feature, source, event_id)
  values (
    p_feature,
    case when p_source in ('browser', 'server') then p_source else null end,
    coalesce(nullif(p_event_id, ''), gen_random_uuid()::text)
  )
  on conflict (feature, event_id) do nothing;
$$;

revoke all on function public.record_usage_event(text, text, text) from public;
grant execute on function public.record_usage_event(text, text, text) to service_role;

-- The same windows the audience chart sends: the dashboard hands over id,
-- since and until, and gets back one row per window, feature and source that
-- has any use in it. A window with no uses simply has no row; the panel reads
-- that as zero, unlike a failed call, which it reads as unknown.
create or replace function public.admin_usage_counts(p_windows jsonb)
returns table (window_id text, feature text, source text, uses bigint)
language sql
security definer
set search_path = public
as $$
  with windows as (
    select
      entry ->> 'id' as window_id,
      nullif(entry ->> 'since', '')::timestamptz as since_at,
      nullif(entry ->> 'until', '')::timestamptz as until_at
    from jsonb_array_elements(coalesce(p_windows, '[]'::jsonb)) as entry
  )
  select
    w.window_id,
    e.feature,
    coalesce(e.source, '') as source,
    count(*)::bigint as uses
  from windows w
  join public.usage_events e
    on (w.since_at is null or e.created_at >= w.since_at)
   and (w.until_at is null or e.created_at < w.until_at)
  group by w.window_id, e.feature, e.source;
$$;

revoke all on function public.admin_usage_counts(jsonb) from public;
grant execute on function public.admin_usage_counts(jsonb) to service_role;

-- A year of history is the longest window the panel offers, with margin for
-- the Persian year being longer than the Gregorian one.
create or replace function public.prune_usage_events()
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.usage_events where created_at < now() - interval '400 days';
$$;

revoke all on function public.prune_usage_events() from public;
grant execute on function public.prune_usage_events() to service_role;
