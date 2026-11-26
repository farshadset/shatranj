-- Durable link between an external identity and a site profile.
--
-- The profile store keys accounts by username, and `profiles` has no password-free
-- way to identify an OAuth user across a rename. A Google `sub` is stable, the
-- email is not, so `(provider, subject)` is the unique key. `normalized_username`
-- is a denormalized fallback for the rename window: the rename writes a new profile
-- row, and the next Google sign-in can find it even if the remap has not run yet.

create table if not exists public.oauth_accounts (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  subject text not null,
  email text,
  email_verified boolean not null default false,
  display_name text,
  avatar_url text,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  normalized_username text not null,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  last_login_at timestamp with time zone,
  constraint oauth_accounts_provider_subject_key unique (provider, subject)
);

create index if not exists oauth_accounts_profile_id_idx
  on public.oauth_accounts (profile_id);

create index if not exists oauth_accounts_provider_email_idx
  on public.oauth_accounts (provider, lower(email));

alter table public.oauth_accounts enable row level security;

-- Only the server's service-role client reads this table. No browser needs it.
revoke all on table public.oauth_accounts from anon, authenticated;
grant select, insert, update, delete on table public.oauth_accounts to service_role;

notify pgrst, 'reload schema';
