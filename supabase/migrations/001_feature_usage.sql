-- A per-feature usage counter for the site's interactive tools.
--
-- The analysis view and the best-move key are client-side features whose use leaves no
-- trace in any table the site already keeps: the analysis page stores one review per
-- game (re-reading the same game would not be counted), and the key's best-move answers
-- are cached per position (a repeat press inside one browser session never reaches the
-- server). Counting either honestly therefore needs an event of its own, written once
-- per use — this table, incremented by the usage beacon route with the service-role
-- client.
--
-- RLS is enabled with no policies, so the anon and authenticated keys can neither read
-- nor write it; only service-role requests (the routes and the admin panel) reach it.

create table if not exists feature_usage (
  feature text primary key,
  uses bigint not null default 1 check (uses >= 1),
  last_used_at timestamptz not null default now()
);

alter table feature_usage enable row level security;

create or replace function increment_feature_usage(p_feature text)
returns void
language sql
security definer
set search_path = public
as $$
  insert into feature_usage (feature, uses) values (p_feature, 1)
  on conflict (feature) do update
    set uses = feature_usage.uses + 1,
        last_used_at = now();
$$;

revoke all on function increment_feature_usage(text) from anon, authenticated;
