-- Arena: scheduled, continuously matchmade events with their own 2/1/0 points.
-- Arena rooms are ordinary games but never rated; rating_voided is set before
-- the room is attached to its match.

create table if not exists public.arena_events (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 2 and 80),
  category text not null check (category in ('bullet', 'blitz', 'rapid')),
  time_control_ms integer not null check (time_control_ms between 15000 and 7200000),
  increment_ms integer not null default 0 check (increment_ms between 0 and 60000),
  min_rating integer not null default 500 check (min_rating between 0 and 4000),
  max_rating integer check (max_rating between 100 and 5000),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  is_published boolean not null default false,
  cancelled_at timestamptz,
  finalized_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at),
  check (max_rating is null or max_rating >= min_rating)
);

create index if not exists arena_events_schedule_idx
  on public.arena_events (starts_at, ends_at) where is_published;

create table if not exists public.arena_participants (
  arena_id uuid not null references public.arena_events(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  username text not null,
  points integer not null default 0 check (points >= 0),
  games_played integer not null default 0 check (games_played >= 0),
  wins integer not null default 0 check (wins >= 0),
  draws integer not null default 0 check (draws >= 0),
  losses integer not null default 0 check (losses >= 0),
  joined_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (arena_id, profile_id)
);

create index if not exists arena_participants_standings_idx
  on public.arena_participants (arena_id, points desc, wins desc, joined_at asc);

create table if not exists public.arena_reminders (
  arena_id uuid not null references public.arena_events(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (arena_id, profile_id)
);

create table if not exists public.arena_matches (
  id uuid primary key default gen_random_uuid(),
  arena_id uuid not null references public.arena_events(id) on delete cascade,
  white_profile_id uuid not null references public.profiles(id) on delete cascade,
  black_profile_id uuid not null references public.profiles(id) on delete cascade,
  white_username text not null,
  black_username text not null,
  white_rating integer not null default 1200,
  black_rating integer not null default 1200,
  status text not null default 'matched' check (status in ('matched', 'playing', 'finished', 'cancelled')),
  room_id text,
  result text check (result in ('white', 'black', 'draw')),
  white_score integer not null default 0 check (white_score >= 0),
  black_score integer not null default 0 check (black_score >= 0),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  settled_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  check (white_profile_id <> black_profile_id)
);

create unique index if not exists arena_matches_room_idx
  on public.arena_matches (room_id) where room_id is not null;
create index if not exists arena_matches_arena_status_idx
  on public.arena_matches (arena_id, status, created_at desc);
create index if not exists arena_matches_white_idx on public.arena_matches (white_profile_id);
create index if not exists arena_matches_black_idx on public.arena_matches (black_profile_id);

create table if not exists public.arena_queue (
  id uuid primary key default gen_random_uuid(),
  arena_id uuid not null references public.arena_events(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'waiting' check (status in ('waiting', 'matched', 'cancelled')),
  match_id uuid references public.arena_matches(id) on delete set null,
  joined_at timestamptz not null default now(),
  expires_at timestamptz not null,
  matched_at timestamptz,
  cancelled_at timestamptz
);

create unique index if not exists arena_queue_one_waiting_idx
  on public.arena_queue (arena_id, profile_id) where status = 'waiting';
create index if not exists arena_queue_waiting_idx
  on public.arena_queue (arena_id, status, expires_at, joined_at);
create index if not exists arena_queue_profile_idx on public.arena_queue (profile_id, status);

alter table public.arena_events enable row level security;
alter table public.arena_participants enable row level security;
alter table public.arena_reminders enable row level security;
alter table public.arena_matches enable row level security;
alter table public.arena_queue enable row level security;

revoke all on public.arena_events from anon, authenticated;
revoke all on public.arena_participants from anon, authenticated;
revoke all on public.arena_reminders from anon, authenticated;
revoke all on public.arena_matches from anon, authenticated;
revoke all on public.arena_queue from anon, authenticated;
grant select, insert, update, delete on public.arena_events to service_role;
grant select, insert, update, delete on public.arena_participants to service_role;
grant select, insert, update, delete on public.arena_reminders to service_role;
grant select, insert, update, delete on public.arena_matches to service_role;
grant select, insert, update, delete on public.arena_queue to service_role;

-- Enqueue or immediately pair the caller. One global transaction lock keeps two
-- arenas from matching the same player at the same instant.
create or replace function public.enqueue_arena(
  p_arena_id uuid,
  p_profile_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $function$
declare
  v_arena public.arena_events%rowtype;
  v_profile record;
  v_rating_key text;
  v_rating integer;
  v_open public.arena_matches%rowtype;
  v_me public.arena_queue%rowtype;
  v_candidate record;
  v_my_white integer;
  v_my_black integer;
  v_white_id uuid;
  v_black_id uuid;
  v_white_name text;
  v_black_name text;
  v_white_rating integer;
  v_black_rating integer;
  v_match_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('arena-queue'));

  select * into v_arena from public.arena_events where id = p_arena_id for share;
  if not found or not v_arena.is_published or v_arena.cancelled_at is not null then
    raise exception 'ARENA_NOT_ACTIVE';
  end if;
  if v_arena.finalized_at is not null then
    raise exception 'ARENA_ENDED';
  end if;
  if now() < v_arena.starts_at then
    raise exception 'ARENA_NOT_STARTED';
  end if;
  if now() >= v_arena.ends_at then
    raise exception 'ARENA_ENDED';
  end if;

  select id, username, rating_key into v_profile
    from public.profiles where id = p_profile_id;
  if not found then
    raise exception 'PROFILE_NOT_FOUND';
  end if;
  if v_profile.rating_key is null then
    raise exception 'PROFILE_NOT_FOUND';
  end if;
  v_rating_key := 'u:' || v_profile.rating_key;

  select coalesce(
    (select rating from public.player_category_ratings
      where player_key = v_rating_key and category = v_arena.category),
    1200
  ) into v_rating;

  if v_rating < v_arena.min_rating
     or (v_arena.max_rating is not null and v_rating > v_arena.max_rating) then
    raise exception 'ARENA_RATING_OUT_OF_RANGE';
  end if;

  select * into v_open
    from public.arena_matches
   where status in ('matched', 'playing')
     and (white_profile_id = p_profile_id or black_profile_id = p_profile_id)
   order by created_at desc
   limit 1;
  if found then
    if v_open.arena_id = p_arena_id then
      return jsonb_build_object(
        'status', 'matched',
        'matchId', v_open.id,
        'existing', true
      );
    end if;
    raise exception 'ALREADY_IN_ARENA_MATCH';
  end if;

  -- One waiting ticket per player across every arena.
  update public.arena_queue
     set status = 'cancelled', cancelled_at = now()
   where profile_id = p_profile_id and status = 'waiting';

  update public.arena_queue
     set status = 'cancelled', cancelled_at = now()
   where arena_id = p_arena_id and status = 'waiting' and expires_at <= now();

  insert into public.arena_participants (arena_id, profile_id, username)
  values (p_arena_id, p_profile_id, v_profile.username)
  on conflict (arena_id, profile_id) do update
    set username = excluded.username, updated_at = now();

  insert into public.arena_queue (arena_id, profile_id, status, joined_at, expires_at)
  values (p_arena_id, p_profile_id, 'waiting', now(), now() + interval '70 seconds')
  returning * into v_me;

  select
    q.id as queue_id,
    q.profile_id,
    q.joined_at,
    pr.username,
    pr.rating_key,
    coalesce(r.rating, 1200) as rating,
    (
      select count(*)::integer from public.arena_matches m
       where m.arena_id = p_arena_id and m.status <> 'cancelled'
         and m.white_profile_id = q.profile_id
    ) as white_games,
    (
      select count(*)::integer from public.arena_matches m
       where m.arena_id = p_arena_id and m.status <> 'cancelled'
         and m.black_profile_id = q.profile_id
    ) as black_games
  into v_candidate
  from public.arena_queue q
  join public.profiles pr on pr.id = q.profile_id
  left join public.player_category_ratings r
    on r.player_key = 'u:' || pr.rating_key
   and r.category = v_arena.category
  where q.arena_id = p_arena_id
    and q.status = 'waiting'
    and q.profile_id <> p_profile_id
    and q.expires_at > now()
    and pr.rating_key is not null
    and coalesce(r.rating, 1200) >= v_arena.min_rating
    and (v_arena.max_rating is null or coalesce(r.rating, 1200) <= v_arena.max_rating)
  order by
    exists (
      select 1 from public.arena_matches m
       where m.arena_id = p_arena_id and m.status <> 'cancelled'
         and ((m.white_profile_id = q.profile_id and m.black_profile_id = p_profile_id)
           or (m.black_profile_id = q.profile_id and m.white_profile_id = p_profile_id))
    ) asc,
    abs(coalesce(r.rating, 1200) - v_rating) asc,
    q.joined_at asc
  limit 1;

  if not found then
    return jsonb_build_object(
      'status', 'waiting',
      'queueId', v_me.id,
      'joinedAt', v_me.joined_at,
      'expiresAt', v_me.expires_at
    );
  end if;

  select
    coalesce(count(*) filter (where white_profile_id = p_profile_id), 0)::integer,
    coalesce(count(*) filter (where black_profile_id = p_profile_id), 0)::integer
  into v_my_white, v_my_black
  from public.arena_matches
  where arena_id = p_arena_id and status <> 'cancelled'
    and (white_profile_id = p_profile_id or black_profile_id = p_profile_id);

  if (v_my_white - v_my_black) < (v_candidate.white_games - v_candidate.black_games) then
    v_white_id := p_profile_id;
    v_white_name := v_profile.username;
    v_white_rating := v_rating;
    v_black_id := v_candidate.profile_id;
    v_black_name := v_candidate.username;
    v_black_rating := v_candidate.rating;
  else
    v_white_id := v_candidate.profile_id;
    v_white_name := v_candidate.username;
    v_white_rating := v_candidate.rating;
    v_black_id := p_profile_id;
    v_black_name := v_profile.username;
    v_black_rating := v_rating;
  end if;

  insert into public.arena_matches (
    arena_id, white_profile_id, black_profile_id,
    white_username, black_username, white_rating, black_rating, status
  ) values (
    p_arena_id, v_white_id, v_black_id,
    v_white_name, v_black_name, v_white_rating, v_black_rating, 'matched'
  ) returning id into v_match_id;

  update public.arena_queue
     set status = 'matched', match_id = v_match_id, matched_at = now()
   where id in (v_me.id, v_candidate.queue_id);

  update public.arena_queue
     set status = 'cancelled', cancelled_at = now()
   where profile_id in (p_profile_id, v_candidate.profile_id)
     and status = 'waiting';

  return jsonb_build_object(
    'status', 'matched',
    'matchId', v_match_id,
    'existing', false
  );
end;
$function$;

revoke all on function public.enqueue_arena(uuid, uuid) from public;
grant execute on function public.enqueue_arena(uuid, uuid) to service_role;

create or replace function public.dequeue_arena(
  p_arena_id uuid,
  p_profile_id uuid
) returns integer
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $function$
declare
  v_count integer;
begin
  update public.arena_queue
     set status = 'cancelled', cancelled_at = now()
   where arena_id = p_arena_id and profile_id = p_profile_id and status = 'waiting';
  get diagnostics v_count = row_count;
  return v_count;
end;
$function$;

revoke all on function public.dequeue_arena(uuid, uuid) from public;
grant execute on function public.dequeue_arena(uuid, uuid) to service_role;

-- White creates the room and attaches it once; black joins the attached room.
create or replace function public.arena_attach_room(
  p_match_id uuid,
  p_profile_id uuid,
  p_room_id text
) returns jsonb
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $function$
declare
  v_match public.arena_matches%rowtype;
  v_arena public.arena_events%rowtype;
begin
  select * into v_match from public.arena_matches where id = p_match_id for update;
  if not found then
    raise exception 'MATCH_NOT_FOUND';
  end if;
  if p_profile_id <> v_match.white_profile_id then
    raise exception 'NOT_WHITE';
  end if;
  if v_match.status in ('finished', 'cancelled') then
    raise exception 'MATCH_CANCELLED';
  end if;
  if v_match.room_id is not null then
    return jsonb_build_object('attached', false, 'roomId', v_match.room_id);
  end if;

  select * into v_arena from public.arena_events where id = v_match.arena_id;
  if not found or v_arena.cancelled_at is not null
     or v_arena.finalized_at is not null or now() >= v_arena.ends_at then
    raise exception 'ARENA_ENDED';
  end if;
  if now() < v_arena.starts_at then
    raise exception 'ARENA_NOT_STARTED';
  end if;

  update public.arena_matches
     set room_id = p_room_id,
         status = 'playing',
         started_at = coalesce(started_at, now())
   where id = p_match_id;

  update public.games
     set rating_voided = true,
         rating_void_reason = 'arena',
         rating_voided_at = coalesce(rating_voided_at, now())
   where room_id = p_room_id;

  return jsonb_build_object('attached', true, 'roomId', p_room_id);
end;
$function$;

revoke all on function public.arena_attach_room(uuid, uuid, text) from public;
grant execute on function public.arena_attach_room(uuid, uuid, text) to service_role;

create or replace function public.record_arena_result(
  p_match_id uuid,
  p_result text
) returns jsonb
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $function$
declare
  v_match public.arena_matches%rowtype;
  v_white_score integer;
  v_black_score integer;
begin
  if p_result not in ('white', 'black', 'draw', 'void') then
    raise exception 'RESULT_INVALID';
  end if;

  select * into v_match from public.arena_matches where id = p_match_id for update;
  if not found then
    raise exception 'MATCH_NOT_FOUND';
  end if;
  if v_match.cancelled_at is not null or v_match.status = 'cancelled' then
    return jsonb_build_object('settled', false, 'cancelled', true);
  end if;
  if v_match.settled_at is not null then
    return jsonb_build_object('settled', false, 'already', true);
  end if;

  if p_result = 'void' then
    update public.arena_matches
       set status = 'cancelled',
           cancelled_at = now(),
           cancel_reason = 'no_contest',
           settled_at = now()
     where id = p_match_id;
    return jsonb_build_object('settled', false, 'cancelled', true);
  end if;

  v_white_score := case when p_result = 'white' then 2 when p_result = 'draw' then 1 else 0 end;
  v_black_score := case when p_result = 'black' then 2 when p_result = 'draw' then 1 else 0 end;

  update public.arena_matches
     set status = 'finished',
         result = p_result,
         white_score = v_white_score,
         black_score = v_black_score,
         settled_at = now()
   where id = p_match_id;

  insert into public.arena_participants (arena_id, profile_id, username)
  values
    (v_match.arena_id, v_match.white_profile_id, v_match.white_username),
    (v_match.arena_id, v_match.black_profile_id, v_match.black_username)
  on conflict (arena_id, profile_id) do update
    set username = excluded.username, updated_at = now();

  update public.arena_participants
     set points = points + v_white_score,
         games_played = games_played + 1,
         wins = wins + case when p_result = 'white' then 1 else 0 end,
         draws = draws + case when p_result = 'draw' then 1 else 0 end,
         losses = losses + case when p_result = 'black' then 1 else 0 end,
         updated_at = now()
   where arena_id = v_match.arena_id and profile_id = v_match.white_profile_id;

  update public.arena_participants
     set points = points + v_black_score,
         games_played = games_played + 1,
         wins = wins + case when p_result = 'black' then 1 else 0 end,
         draws = draws + case when p_result = 'draw' then 1 else 0 end,
         losses = losses + case when p_result = 'white' then 1 else 0 end,
         updated_at = now()
   where arena_id = v_match.arena_id and profile_id = v_match.black_profile_id;

  return jsonb_build_object('settled', true);
end;
$function$;

revoke all on function public.record_arena_result(uuid, text) from public;
grant execute on function public.record_arena_result(uuid, text) to service_role;

create or replace function public.finalize_arena(p_arena_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $function$
declare
  v_arena public.arena_events%rowtype;
  v_rooms jsonb;
begin
  select * into v_arena from public.arena_events where id = p_arena_id for update;
  if not found then
    raise exception 'ARENA_NOT_FOUND';
  end if;
  if v_arena.finalized_at is not null then
    return jsonb_build_object('finalized', false, 'roomIds', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(m.room_id), '[]'::jsonb) into v_rooms
    from public.arena_matches m
   where m.arena_id = p_arena_id
     and m.status in ('matched', 'playing')
     and m.room_id is not null;

  update public.arena_matches
     set status = 'cancelled',
         cancelled_at = now(),
         cancel_reason = 'arena_ended'
   where arena_id = p_arena_id and status in ('matched', 'playing');

  update public.arena_queue
     set status = 'cancelled', cancelled_at = now()
   where arena_id = p_arena_id and status = 'waiting';

  update public.arena_events
     set finalized_at = now(), updated_at = now()
   where id = p_arena_id;

  return jsonb_build_object('finalized', true, 'roomIds', v_rooms);
end;
$function$;

revoke all on function public.finalize_arena(uuid) from public;
grant execute on function public.finalize_arena(uuid) to service_role;
