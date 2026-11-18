-- What the browser saw when something failed.
--
-- The room already log breadcrumbs to the console, but a console message dies with
-- the tab: the failures that matter most are the ones the player does not report,
-- where the tab is simply closed. This table is the durable half of that story —
-- errors the browser catches, failed API calls, and the interaction signals that
-- say a player is pressing something that is not answering.
--
-- `fingerprint` is computed by the telemetry route after normalising the message,
-- so the same failure groups across clients and releases. `client_id` is the same
-- id `game_sessions.client_id` already uses, which is the only way to say "how many
-- people" rather than "how many events". There is deliberately no foreign key to
-- `games`: a room can be pruned while its error outlives it, and an event must
-- never be refused for pointing at a row that is gone.
--
-- RLS is enabled with no policies; only service-role requests (the telemetry route
-- and the admin panel) can read or write. `detail` stays a flat object: the route
-- flattens anything a client sends, so this column cannot become a place where a
-- browser stores arbitrary payloads.

create table if not exists public.client_events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  source text not null default 'client' check (source in ('client', 'server')),
  kind text not null check (kind in ('error', 'frustration', 'network')),
  name text not null,
  fingerprint text not null,
  message text,
  stack text,
  route text,
  room_id text,
  client_id text,
  user_agent text,
  detail jsonb not null default '{}'::jsonb
);

create index if not exists client_events_created_at_idx
  on public.client_events (created_at desc);
create index if not exists client_events_fingerprint_created_at_idx
  on public.client_events (fingerprint, created_at desc);
create index if not exists client_events_kind_created_at_idx
  on public.client_events (kind, created_at desc);

alter table public.client_events enable row level security;

revoke all on table public.client_events from anon, authenticated;
grant select, insert, delete on table public.client_events to service_role;
grant usage, select on sequence public.client_events_id_seq to service_role;

-- Retention is a row count the panel can show and the prune cron can call, not a
-- manual DELETE someone has to remember. The browser is allowed to send a lot of
-- events on a bad day; thirty days is long enough to spot a pattern and short
-- enough that the free-tier database never grows a second copy of every session.
create or replace function public.prune_client_events(p_retain_days integer default 30)
returns integer
language plpgsql
security definer
set search_path = public
as $function$
declare
  removed integer;
begin
  delete from public.client_events
   where created_at < now() - make_interval(days => greatest(1, p_retain_days));
  get diagnostics removed = row_count;
  return removed;
end;
$function$;

revoke all on function public.prune_client_events(integer) from public, anon, authenticated;
grant execute on function public.prune_client_events(integer) to service_role;
