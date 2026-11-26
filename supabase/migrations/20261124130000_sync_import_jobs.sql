-- An import that outlives the request that asked for it.
--
-- "All games" is minutes of downloading on a short history and much longer on a long
-- one, which is too long to hold a browser request open and longer than a proxy will
-- wait. The sync screen queues one row here instead, the cron worker claims it, and the
-- screen polls the same row for its counters. The games are still written to
-- `imported_games`; this table only describes the run, so a job that is abandoned or
-- fails loses nothing but the run itself.
--
-- One active job per link is enforced by the partial unique index: two clicks on
-- "همه" must reuse the waiting job, not start a second reader of the same history.
--
-- RLS is enabled with no policies; the sync API reaches the table with the service
-- role, the same way it reaches `account_links` and `imported_games`.

create table if not exists public.sync_import_jobs (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.account_links (id) on delete cascade,
  owner_username text not null,
  owner_kind text not null default 'account',
  provider text not null check (provider in ('lichess', 'chesscom')),
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'error')),
  -- `scanned` grows while the provider is being read, `stored` while rows are written,
  -- so the card can say something is happening even when a single call takes minutes.
  scanned integer not null default 0 check (scanned >= 0),
  stored integer not null default 0 check (stored >= 0),
  skipped integer not null default 0 check (skipped >= 0),
  error text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists sync_import_jobs_queued_idx
  on public.sync_import_jobs (created_at) where status = 'queued';
create index if not exists sync_import_jobs_owner_idx
  on public.sync_import_jobs (owner_username, created_at desc);
create unique index if not exists sync_import_jobs_active_link_idx
  on public.sync_import_jobs (link_id) where status in ('queued', 'running');

alter table public.sync_import_jobs enable row level security;

revoke all on table public.sync_import_jobs from anon, authenticated;
grant select, insert, update, delete on table public.sync_import_jobs to service_role;
