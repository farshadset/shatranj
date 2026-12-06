-- The classroom: a shared board a coach and their students look at together.
--
-- A classroom is not a game. Nothing here is rated, nothing times out, and the board
-- is only ever an analysis board — so it gets its own tables rather than borrowing
-- `games`, whose columns and sweeps all assume a clock, two seats and a result.
--
-- The room row holds the board as a single JSON document because every write is a
-- whole new position (a move, a jump through the history, a loaded PGN). The version
-- column is the concurrency guard: a client sends the version it drew, and a stale
-- write is refused rather than overwriting a move somebody else just made.

create table if not exists public.classroom_rooms (
  room_id text primary key,
  title text not null default 'کلاس درس',
  host_name text not null,
  host_username text,
  host_plan text not null default 'free',
  open_enrollment boolean not null default true,
  state jsonb not null default '{}'::jsonb,
  version integer not null default 1 check (version > 0),
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now()
);

create index if not exists classroom_rooms_created_at_idx
  on public.classroom_rooms (created_at desc);

-- One row per person in the room. The token hash is the whole of their authority:
-- it is minted on join, kept only in that browser, and sent on every request. The
-- host is simply the participant whose role says so, which means a host who clears
-- their storage loses control of their own room rather than the room having a
-- second, weaker password to leak.
create table if not exists public.classroom_participants (
  id uuid primary key default gen_random_uuid(),
  room_id text not null references public.classroom_rooms(room_id) on delete cascade,
  name text not null,
  token_hash text not null,
  role text not null default 'student' check (role in ('host', 'student')),
  control text not null default 'none' check (control in ('none', 'white', 'black', 'full')),
  client_id text,
  joined_at timestamp with time zone not null default now(),
  last_seen_at timestamp with time zone not null default now(),
  unique (room_id, token_hash)
);

create index if not exists classroom_participants_room_idx
  on public.classroom_participants (room_id, joined_at);

create index if not exists classroom_participants_seen_idx
  on public.classroom_participants (room_id, last_seen_at desc);

-- Chat, WebRTC signalling and system notices travel together. Signalling is a row
-- rather than a Realtime broadcast because the site already learned that a browser
-- WebSocket to Supabase is the first thing to fail on an Iranian connection; a
-- classroom that cannot establish a call is worse than one that takes an extra
-- second to connect. `target_id` is set for signalling, and the read query hides a
-- signal from everyone except its recipient.
create table if not exists public.classroom_events (
  id bigint generated always as identity primary key,
  room_id text not null references public.classroom_rooms(room_id) on delete cascade,
  kind text not null check (kind in ('chat', 'signal', 'system')),
  sender_id uuid,
  sender_name text,
  target_id uuid,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamp with time zone not null default now()
);

create index if not exists classroom_events_room_id_idx
  on public.classroom_events (room_id, id);

create index if not exists classroom_events_created_at_idx
  on public.classroom_events (created_at);

alter table public.classroom_rooms enable row level security;
alter table public.classroom_participants enable row level security;
alter table public.classroom_events enable row level security;

revoke all on public.classroom_rooms from anon, authenticated;
revoke all on public.classroom_participants from anon, authenticated;
revoke all on public.classroom_events from anon, authenticated;

grant all on public.classroom_rooms to service_role;
grant all on public.classroom_participants to service_role;
grant all on public.classroom_events to service_role;
