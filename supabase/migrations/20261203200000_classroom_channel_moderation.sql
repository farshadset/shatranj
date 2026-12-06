-- Moderation is per channel: closing chat must not take the microphone with it,
-- and closing the camera must not silence the room. `muted` predates the split and
-- stays for one deploy so the running app can still read and write it; the new
-- columns are the authority for every client from this version on.
alter table public.classroom_participants
  add column if not exists chat_muted boolean not null default false,
  add column if not exists mic_muted boolean not null default false,
  add column if not exists camera_muted boolean not null default false;

update public.classroom_participants
  set chat_muted = true,
      mic_muted = true,
      camera_muted = true
  where muted = true;
