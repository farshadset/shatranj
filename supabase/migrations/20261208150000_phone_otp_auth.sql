-- Phone (SMS OTP) signup and login.
--
-- Passwords survive for accounts created before this migration, but new
-- accounts are created from a verified phone number only. The phone is kept
-- in its own table rather than on profiles because the profile store rewrites
-- whole rows from an in-memory snapshot (supabase-persistence.ts) and would
-- clobber a column it does not hydrate.
--
-- OTP codes are never stored in plaintext: code_hash is an HMAC keyed with a
-- server secret, and rows are single use with an expiry and an attempt cap.

create table if not exists phone_otp_challenges (
  id uuid primary key default gen_random_uuid(),
  phone text not null,
  code_hash text not null,
  expires_at timestamptz not null,
  attempts integer not null default 0,
  max_attempts integer not null default 5,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists phone_otp_challenges_phone_created_idx
  on phone_otp_challenges (phone, created_at desc);

create table if not exists profile_phones (
  profile_id uuid primary key references profiles(id) on delete cascade,
  phone text not null unique,
  verified_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists profile_phones_phone_idx on profile_phones (phone);

alter table phone_otp_challenges enable row level security;
alter table profile_phones enable row level security;

revoke all on phone_otp_challenges from anon, authenticated;
revoke all on profile_phones from anon, authenticated;
grant all on phone_otp_challenges to service_role;
grant all on profile_phones to service_role;

-- Legacy notice: accounts that still sign in with a username and password and
-- have neither a Google account nor a phone get a notification with a
-- two-week deadline to attach one of them. Rendered as account_link_required
-- in the notifications panel; the deadline is created_at + 14 days.
insert into profile_notifications (user_id, type, actor_username, read, created_at)
select p.id, 'account_link_required', '', false, now()
from profiles p
where coalesce(p.password_hash, '') <> ''
  and p.username not ilike 'guest-%'
  and not exists (select 1 from oauth_accounts oa where oa.profile_id = p.id)
  and not exists (select 1 from profile_phones pp where pp.profile_id = p.id)
  and not exists (
    select 1 from profile_notifications n
    where n.user_id = p.id and n.type = 'account_link_required'
  );

notify pgrst, 'reload schema';
