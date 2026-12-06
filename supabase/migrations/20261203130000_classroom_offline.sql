-- In-person classes happen on one shared network. The room records that it is an
-- offline room and a hash of the host's address, never the address itself, so a
-- student on the same network can be shown the room without typing its id. The QR
-- code remains the path for anyone on another network.

alter table public.classroom_rooms
  add column if not exists mode text not null default 'online'
    check (mode in ('online', 'offline'));

alter table public.classroom_rooms
  add column if not exists network_key text;

create index if not exists classroom_rooms_network_idx
  on public.classroom_rooms (network_key, created_at desc)
  where mode = 'offline' and network_key is not null;
