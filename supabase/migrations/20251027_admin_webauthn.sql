create table if not exists public.admin_passkeys (
  id uuid primary key default gen_random_uuid(),
  credential_id text not null unique,
  public_key bytea not null,
  counter bigint not null default 0,
  device_name text,
  transports text[],
  attestation_type text,
  aaguid text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

alter table public.admin_passkeys enable row level security;
