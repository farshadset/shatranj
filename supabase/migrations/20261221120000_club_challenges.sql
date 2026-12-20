-- Club-to-club challenge requests.
--
-- A leader asks another club for a scheduled game. The request is addressed to the
-- club, not to a player, so every member of the receiving club can read its inbox and
-- only the receiving leader accepts or rejects it. Sending is likewise leader-only and
-- always uses the sender's own club; the API never trusts a caller-supplied source.

create table public.club_challenges (
  id uuid primary key default gen_random_uuid(),
  from_club_id uuid not null references public.clubs (id) on delete cascade,
  to_club_id uuid not null references public.clubs (id) on delete cascade,
  created_by uuid not null references public.profiles (id) on delete restrict,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  time_control_ms integer not null check (time_control_ms between 15000 and 7200000),
  increment_ms integer not null default 0 check (increment_ms between 0 and 60000),
  category text not null check (category in ('bullet', 'blitz', 'rapid')),
  description text not null default '',
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'rejected')),
  responded_by uuid references public.profiles (id) on delete set null,
  responded_at timestamptz,
  created_at timestamptz not null default now(),
  constraint club_challenges_clubs_differ check (from_club_id <> to_club_id),
  constraint club_challenges_window check (ends_at > starts_at),
  constraint club_challenges_description_length check (char_length(description) <= 280),
  constraint club_challenges_response check (
    (status = 'pending' and responded_at is null)
    or (status in ('accepted', 'rejected') and responded_at is not null)
  )
);

create index club_challenges_inbox_idx
  on public.club_challenges (to_club_id, status, created_at desc);
create index club_challenges_pending_idx
  on public.club_challenges (to_club_id)
  where status = 'pending';
create index club_challenges_from_idx
  on public.club_challenges (from_club_id, created_at desc);

alter table public.club_challenges enable row level security;
revoke all on public.club_challenges from anon, authenticated;
grant all on public.club_challenges to service_role;

-- The category is derived here rather than accepted from the caller, so every writer
-- and the arena scheduler agree on the same thresholds: 40 moves of increment are
-- folded into the estimate before cutting at 3 and 10 minutes.
create or replace function public.create_club_challenge(
  p_from_club_id uuid,
  p_to_club_id uuid,
  p_profile_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_time_control_ms integer,
  p_increment_ms integer,
  p_description text
)
returns jsonb
language plpgsql
as $$
declare
  v_from public.clubs%rowtype;
  v_to public.clubs%rowtype;
  v_description text := btrim(coalesce(p_description, ''));
  v_category text;
  v_challenge public.club_challenges%rowtype;
begin
  if p_from_club_id is null or p_to_club_id is null or p_profile_id is null then
    raise exception 'INVALID_REQUEST';
  end if;
  if p_from_club_id = p_to_club_id then
    raise exception 'CHALLENGE_SELF';
  end if;

  -- Lock both clubs in id order. Two leaders challenging each other at once take the
  -- same locks in the same sequence instead of deadlocking.
  perform id from public.clubs
  where id in (p_from_club_id, p_to_club_id)
  order by id
  for update;

  select * into v_from from public.clubs where id = p_from_club_id;
  if not found or v_from.disbanded_at is not null then
    raise exception 'CLUB_NOT_FOUND';
  end if;
  select * into v_to from public.clubs where id = p_to_club_id;
  if not found or v_to.disbanded_at is not null then
    raise exception 'CLUB_NOT_FOUND';
  end if;

  if v_from.leader_profile_id <> p_profile_id then
    raise exception 'NOT_LEADER';
  end if;

  if p_starts_at is null or p_ends_at is null
     or p_starts_at <= now()
     or p_ends_at <= p_starts_at then
    raise exception 'CHALLENGE_TIME_INVALID';
  end if;

  if p_time_control_ms is null
     or p_increment_ms is null
     or p_time_control_ms < 15000
     or p_time_control_ms > 7200000
     or p_increment_ms < 0
     or p_increment_ms > 60000 then
    raise exception 'CHALLENGE_CLOCK_INVALID';
  end if;

  if char_length(v_description) > 280 then
    raise exception 'CHALLENGE_TEXT_INVALID';
  end if;

  if p_time_control_ms + 40 * p_increment_ms < 180000 then
    v_category := 'bullet';
  elsif p_time_control_ms + 40 * p_increment_ms < 600000 then
    v_category := 'blitz';
  else
    v_category := 'rapid';
  end if;

  insert into public.club_challenges (
    from_club_id,
    to_club_id,
    created_by,
    starts_at,
    ends_at,
    time_control_ms,
    increment_ms,
    category,
    description
  ) values (
    p_from_club_id,
    p_to_club_id,
    p_profile_id,
    p_starts_at,
    p_ends_at,
    p_time_control_ms,
    p_increment_ms,
    v_category,
    v_description
  )
  returning * into v_challenge;

  return jsonb_build_object('challenge', to_jsonb(v_challenge));
end;
$$;

create or replace function public.respond_club_challenge(
  p_challenge_id uuid,
  p_to_club_id uuid,
  p_profile_id uuid,
  p_status text
)
returns jsonb
language plpgsql
as $$
declare
  v_club public.clubs%rowtype;
  v_challenge public.club_challenges%rowtype;
begin
  if p_status not in ('accepted', 'rejected') then
    raise exception 'INVALID_REQUEST';
  end if;

  select * into v_club from public.clubs where id = p_to_club_id for update;
  if not found or v_club.disbanded_at is not null then
    raise exception 'CLUB_NOT_FOUND';
  end if;
  if v_club.leader_profile_id <> p_profile_id then
    raise exception 'NOT_LEADER';
  end if;

  select * into v_challenge
  from public.club_challenges
  where id = p_challenge_id and to_club_id = p_to_club_id
  for update;
  if not found then
    raise exception 'CHALLENGE_REQUEST_NOT_FOUND';
  end if;
  if v_challenge.status <> 'pending' then
    raise exception 'CHALLENGE_REQUEST_HANDLED';
  end if;

  update public.club_challenges
  set status = p_status,
      responded_by = p_profile_id,
      responded_at = now()
  where id = p_challenge_id
  returning * into v_challenge;

  return jsonb_build_object('challenge', to_jsonb(v_challenge));
end;
$$;

revoke all on function public.create_club_challenge(
  uuid, uuid, uuid, timestamptz, timestamptz, integer, integer, text
) from public;
revoke all on function public.respond_club_challenge(uuid, uuid, uuid, text) from public;

grant execute on function public.create_club_challenge(
  uuid, uuid, uuid, timestamptz, timestamptz, integer, integer, text
) to service_role;
grant execute on function public.respond_club_challenge(uuid, uuid, uuid, text) to service_role;
