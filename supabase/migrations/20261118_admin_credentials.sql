-- The administrator's password once it has been changed from the panel.
--
-- ADMIN_PASSWORD in the environment stays the bootstrap credential: a container cannot
-- rewrite its own environment from a form, so the first change writes this row and from
-- then on the row answers. When the table is missing or empty, the environment password
-- is still accepted — that fallback is what keeps the panel reachable before a deploy
-- has applied this migration.
create table if not exists public.admin_credentials (
  id boolean primary key default true,
  password_hash text not null,
  updated_at timestamptz not null default now(),
  constraint admin_credentials_singleton check (id)
);

alter table public.admin_credentials enable row level security;

-- No policies and no grants: only the service role, which bypasses RLS, may read or
-- write the hash. Unlike game data, this row is not anything the anon key may touch.
revoke all on public.admin_credentials from anon, authenticated;
grant all on public.admin_credentials to service_role;
