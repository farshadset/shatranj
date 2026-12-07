-- Classroom identity and capacity.
--
-- A kick used to ban a token and a browser id, both of which live in localStorage:
-- clearing site data or opening a private window made a new identity and walked
-- straight back in. The classroom now requires a signed-in account, so the ban can
-- also name the account, which survives both.
--
-- The participant limit is copied onto the room when it is created, from the
-- coach's plan. A trigger enforces it under a row lock so a burst of simultaneous
-- joins cannot all read the same count and slip past an application check.

alter table public.classroom_participants
  add column if not exists username text;

alter table public.classroom_bans
  add column if not exists username text;

alter table public.classroom_rooms
  add column if not exists participant_limit integer not null default 8
    check (participant_limit > 0);

create index if not exists classroom_participants_room_username_idx
  on public.classroom_participants (room_id, username)
  where username is not null;

create index if not exists classroom_bans_room_username_idx
  on public.classroom_bans (room_id, username)
  where username is not null;

create index if not exists classroom_rooms_host_username_idx
  on public.classroom_rooms (host_username)
  where host_username is not null;

create or replace function public.enforce_classroom_capacity()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  room_limit integer;
  seated integer;
begin
  select participant_limit into room_limit
    from public.classroom_rooms
   where room_id = new.room_id
   for update;

  if room_limit is null then
    return new;
  end if;

  select count(*) into seated
    from public.classroom_participants
   where room_id = new.room_id;

  if seated >= room_limit then
    raise exception 'CLASSROOM_FULL' using errcode = 'P0001';
  end if;

  return new;
end;
$function$;

revoke all on function public.enforce_classroom_capacity()
  from public, anon, authenticated;

drop trigger if exists classroom_participants_capacity
  on public.classroom_participants;

create trigger classroom_participants_capacity
before insert on public.classroom_participants
for each row execute function public.enforce_classroom_capacity();
