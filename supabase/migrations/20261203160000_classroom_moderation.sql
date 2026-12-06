-- Moderation for a live classroom: a muted participant keeps their seat, while a
-- kicked one loses it and must be able to ask to come back when the timer ends.
--
-- Mute is a column because it belongs to the participant and disappears with them.
-- A kick deletes the participant row, so the expiry has to live somewhere else:
-- `classroom_bans` remembers the token and browser that were removed, and the join
-- route consults it before minting a new participant.

alter table public.classroom_participants
  add column if not exists muted boolean not null default false;

create table if not exists public.classroom_bans (
  id bigint generated always as identity primary key,
  room_id text not null references public.classroom_rooms(room_id) on delete cascade,
  token_hash text not null,
  client_id text,
  name text not null,
  until timestamp with time zone,
  created_at timestamp with time zone not null default now()
);

create index if not exists classroom_bans_room_token_idx
  on public.classroom_bans (room_id, token_hash);

create index if not exists classroom_bans_room_client_idx
  on public.classroom_bans (room_id, client_id)
  where client_id is not null;

create index if not exists classroom_bans_until_idx
  on public.classroom_bans (until);

alter table public.classroom_bans enable row level security;

revoke all on public.classroom_bans from anon, authenticated;
grant all on public.classroom_bans to service_role;
