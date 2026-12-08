-- Reports of a chat message, sent by a signed-in player.
--
-- The row is a copy of what the reporter saw, not a foreign key to the chat:
-- the message may be deleted by moderation before anybody reads the report, and
-- the excerpt is what the reviewer needs at that point. Service-role only, like
-- the chat tables themselves; the API is the only writer.
create table if not exists public.chat_reports (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('game', 'classroom')),
  room_id text not null,
  message_id text not null,
  reporter_username text not null,
  reported_username text,
  reason text not null check (reason in ('abuse', 'sexual', 'spam', 'illegal', 'other')),
  message_excerpt text,
  note text,
  status text not null default 'open' check (status in ('open', 'reviewed', 'actioned', 'dismissed')),
  created_at timestamp with time zone not null default now()
);

create index if not exists chat_reports_created_at_idx
  on public.chat_reports (created_at desc);

create index if not exists chat_reports_status_created_at_idx
  on public.chat_reports (status, created_at desc);

create index if not exists chat_reports_room_message_idx
  on public.chat_reports (room_id, message_id);

alter table public.chat_reports enable row level security;

revoke all on table public.chat_reports from anon, authenticated;
grant select, insert, update, delete on table public.chat_reports to service_role;

notify pgrst, 'reload schema';
