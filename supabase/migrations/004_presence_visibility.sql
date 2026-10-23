-- 004_presence_visibility.sql
-- Presence visibility: who may see an account show up as online.
--
-- One of three stances, keyed the way the client stores it:
--   'everyone' — any reader of the profile sees the online dot,
--   'friends'  — only the account's accepted friends do,
--   'nobody'   — the dot is doused for everyone but the account itself.
-- The default is 'everyone' because that is what every account did before the
-- column existed; the historical behaviour stays the untouched default.

alter table profiles
  add column if not exists presence_visibility text not null default 'everyone';

-- Anything the store ever wrote by hand stays inside the three values the
-- client offers; a stray value reads as the default instead of leaking a
-- fourth, undocumented option into the UI.
update profiles
set presence_visibility = 'everyone'
where presence_visibility not in ('everyone', 'friends', 'nobody');
