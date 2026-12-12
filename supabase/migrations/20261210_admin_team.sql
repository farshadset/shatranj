-- Multiple administrators, each with their own credential, role and device.
--
-- Until now the panel had exactly one administrator: the password in ADMIN_PASSWORD (or
-- the row in admin_credentials after a change) and a cookie that proved only "someone
-- knows it". This migration adds the identities the panel needs to tell administrators
-- apart:
--
--   admin_users       one row per invited administrator. A row starts as `pending` when
--                     the invite is claimed, and becomes `active` only after the
--                     super administrator enters the activation code the new device
--                     showed. `token_version` is bumped on revoke so every cookie minted
--                     for that person stops verifying.
--   admin_invites     the one-time invite token (stored hashed) and, after registration,
--                     the one-time activation code (also hashed).
--   admin_audit_log   append-only activity trail: sign-ins, invitations, activations,
--                     revocations and panel visits.
--
-- The super administrator themselves is not a row: the environment password (and the
-- owner passkeys with `admin_user_id is null`) stay the recovery path, so a mistake in
-- this table can never lock the owner out of the panel.
create table if not exists public.admin_users (
  id uuid primary key default gen_random_uuid(),
  username text not null,
  display_name text,
  role text not null default 'viewer'
    check (role in ('admin', 'moderator', 'editor', 'viewer')),
  permissions text[] not null default '{}',
  status text not null default 'pending'
    check (status in ('pending', 'active', 'disabled')),
  token_version integer not null default 1,
  created_by uuid references public.admin_users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  activated_at timestamptz,
  last_login_at timestamptz,
  last_login_ip text,
  last_login_ua text
);

-- Case-insensitive uniqueness: an administrator typing "Ali" must not be a second
-- account next to "ali".
create unique index if not exists admin_users_username_lower_key
  on public.admin_users (lower(username));

create index if not exists admin_users_status_idx on public.admin_users (status);

create table if not exists public.admin_invites (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  username text not null,
  display_name text,
  role text not null default 'viewer'
    check (role in ('admin', 'moderator', 'editor', 'viewer')),
  permissions text[] not null default '{}',
  created_by uuid references public.admin_users (id) on delete set null,
  created_by_name text,
  expires_at timestamptz not null,
  used_at timestamptz,
  admin_id uuid references public.admin_users (id) on delete cascade,
  activation_code_hash text,
  activation_code_expires_at timestamptz,
  activation_code_attempts integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists admin_invites_admin_idx on public.admin_invites (admin_id);
create index if not exists admin_invites_pending_idx
  on public.admin_invites (expires_at)
  where used_at is null;

create table if not exists public.admin_audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid,
  actor_name text not null,
  action text not null,
  target_type text,
  target_id text,
  detail jsonb not null default '{}'::jsonb,
  ip text,
  user_agent text,
  created_at timestamptz not null default now()
);

create index if not exists admin_audit_log_created_idx
  on public.admin_audit_log (created_at desc);
create index if not exists admin_audit_log_actor_idx
  on public.admin_audit_log (actor_id, created_at desc);

-- A passkey belongs either to the owner (admin_user_id is null, the legacy rows) or to
-- exactly one administrator. The partial unique index is what makes "one device per
-- administrator" a database fact instead of a UI convention: a second credential for
-- the same person cannot be inserted until the first is revoked.
alter table public.admin_passkeys
  add column if not exists admin_user_id uuid references public.admin_users (id) on delete cascade;
alter table public.admin_passkeys
  add column if not exists device_type text;
alter table public.admin_passkeys
  add column if not exists backup_state boolean;

create unique index if not exists admin_passkeys_one_per_admin
  on public.admin_passkeys (admin_user_id)
  where admin_user_id is not null;

alter table public.admin_users enable row level security;
alter table public.admin_invites enable row level security;
alter table public.admin_audit_log enable row level security;

-- Service role only. These rows contain password hashes, invite hashes and the activity
-- trail; nothing browser-facing may read or write them through PostgREST.
revoke all on public.admin_users from anon, authenticated;
revoke all on public.admin_invites from anon, authenticated;
revoke all on public.admin_audit_log from anon, authenticated;

grant select, insert, update, delete on public.admin_users to service_role;
grant select, insert, update, delete on public.admin_invites to service_role;
-- Append-only from the application's side: the panel reads and inserts, and the grants
-- to service_role deliberately stop there so an injection bug cannot rewrite history.
grant select, insert on public.admin_audit_log to service_role;

-- Make the running PostgREST pick the new tables up without waiting for its next DDL
-- event.
notify pgrst, 'reload schema';
