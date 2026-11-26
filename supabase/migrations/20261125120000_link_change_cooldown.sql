-- Keeping a reader from cycling sync accounts.
--
-- A connect now pulls in the latest games from the provider, which costs that provider's
-- rate limit and this box's single core. Letting a reader unlink and attach a different
-- profile as often as they like turns the sync screen into a way to scrape other people's
-- histories, so a change of provider account is allowed once every 30 days.
--
-- The history is a table of its own rather than a column on `account_links`, because
-- unlinking deletes that row (and its games) by design. A cooldown kept there would be
-- erased by the very action it is meant to limit.
--
-- Re-authorising the same provider account is not a change: lichess tokens expire and are
-- revoked, and locking a reader out of their own history for a month because their token
-- died would be a bug. The API compares provider ids before consulting this table.

create table if not exists public.sync_link_history (
  id uuid primary key default gen_random_uuid(),
  owner_username text not null,
  owner_kind text not null default 'account',
  provider text not null check (provider in ('lichess', 'chesscom')),
  external_id text,
  external_username text not null,
  linked_at timestamp with time zone not null default now()
);

create index if not exists sync_link_history_owner_idx
  on public.sync_link_history (owner_username, provider, linked_at desc);

alter table public.sync_link_history enable row level security;

revoke all on table public.sync_link_history from anon, authenticated;
grant select, insert, update, delete on table public.sync_link_history to service_role;
