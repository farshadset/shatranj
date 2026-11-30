-- One row per backup or restore test. The host-side backup script writes here after
-- running; the admin panel reads the same rows. Keeping the record in Postgres rather
-- than a file means the web container and the host do not need a shared volume, and a
-- failed backup is visible from the panel even when the dump itself never arrived.
create table if not exists public.backup_runs (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('backup', 'restore_test')),
  status text not null default 'requested'
    check (status in ('requested', 'running', 'succeeded', 'failed')),
  requested_at timestamp with time zone not null default now(),
  started_at timestamp with time zone,
  finished_at timestamp with time zone,
  duration_ms integer,
  size_bytes bigint,
  checksum_sha256 text,
  file_path text,
  offsite text,
  error text,
  details jsonb not null default '{}'::jsonb,
  source_run_id uuid references public.backup_runs(id) on delete set null
);

create index if not exists backup_runs_kind_requested_at_idx
  on public.backup_runs (kind, requested_at desc);

-- One queued or running job per kind. A second click while the first is still waiting
-- would otherwise queue a duplicate dump and two host runs would race the same file.
create unique index if not exists backup_runs_one_active_idx
  on public.backup_runs (kind)
  where status in ('requested', 'running');

-- Only the service role and the host script (which connects as the database owner)
-- need this table. It contains paths and errors, not player data.
alter table public.backup_runs enable row level security;
revoke all on public.backup_runs from anon, authenticated;
grant all on public.backup_runs to service_role;
