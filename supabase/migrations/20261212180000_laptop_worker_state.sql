-- The laptop worker switch and its last known health.
--
-- One row. `enabled` is what an administrator turns on in the panel; while it is
-- on, the manager's own machine may do the anti-cheat audit work instead of the
-- server. The rest of the row is the heartbeat the worker writes each time it
-- checks the connection, so the panel can show whether the laptop is actually
-- there and whether its link is good enough - a worker that is "on" but on a
-- dead connection must not be trusted to do the day's sample.
--
-- No game content and no secrets: a runner name, a timestamp and three numbers.
create table if not exists public.laptop_worker_state (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  runner text,
  last_seen_at timestamp with time zone,
  latency_ms integer,
  jitter_ms integer,
  quality text check (quality in ('good', 'poor', 'offline')),
  updated_at timestamp with time zone not null default now()
);

insert into public.laptop_worker_state (id)
values (true)
on conflict (id) do nothing;

alter table public.laptop_worker_state enable row level security;

revoke all on table public.laptop_worker_state from anon, authenticated;
grant select, insert, update, delete on table public.laptop_worker_state to service_role;

notify pgrst, 'reload schema';
