-- Clubs and the monthly club war.
--
-- A club is a team, not a chat room: one membership per player (enforced by a unique
-- index on `profile_id`), fifty members at most for every club regardless of plan, and
-- one leader. The leader is also the only person who can switch the club into the war
-- pool.
--
-- The war itself is a group event rather than a 1v1 bracket. At the start of the month
-- the service calls `form_club_war_groups`, which sorts every club that opted in by
-- rating and cuts it into groups of four; a remainder of three is kept as a group of
-- three and a remainder of one is split into a group of three and a group of two, so a
-- club is never left alone and every group has somebody to play. Rank-based scoring
-- means a smaller group is not a penalty.
--
-- Matchmaking and scoring live in functions because they are transactions: two players
-- pressing "find opponent" at the same instant must produce one match, not two, and a
-- finished game must add its points once even if both clients notice at the same time.
--
-- Rows are written by the service role only. The browser talks to `/api/clubs/*`, which
-- checks the player session cookie; none of these tables are readable with an anon key.

-- ---------------------------------------------------------------------------
-- Clubs and membership
-- ---------------------------------------------------------------------------

create table public.clubs (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  normalized_name text not null,
  tag text not null,
  description text not null default '',
  emblem text not null default 'bolt',
  leader_profile_id uuid not null references public.profiles (id) on delete restrict,
  rating integer not null default 1000 check (rating >= 0),
  wars_played integer not null default 0 check (wars_played >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  disbanded_at timestamptz,
  constraint clubs_name_length check (char_length(btrim(name)) between 3 and 40),
  constraint clubs_tag_format check (tag ~ '^[A-Z0-9]{2,6}$'),
  constraint clubs_description_length check (char_length(description) <= 280),
  constraint clubs_emblem_known check (
    emblem in ('bolt', 'crown', 'flame', 'shield', 'star', 'dragon', 'knight', 'rocket')
  )
);

create unique index clubs_normalized_name_key on public.clubs (normalized_name);
create unique index clubs_tag_key on public.clubs (tag);
create index clubs_rating_idx on public.clubs (rating desc, created_at asc)
  where disbanded_at is null;

create table public.club_members (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'member' check (role in ('leader', 'officer', 'member')),
  joined_at timestamptz not null default now(),
  -- One club at a time, for everyone, forever. This is the rule that makes a club
  -- mean something: it is not a mailing list somebody subscribes to.
  constraint club_members_one_club unique (profile_id),
  constraint club_members_unique_member unique (club_id, profile_id)
);

create index club_members_club_idx on public.club_members (club_id, joined_at asc);
create index club_members_profile_idx on public.club_members (profile_id);

-- Exactly one leader per club, enforced even if a future writer forgets to go through
-- the function below.
create unique index club_members_one_leader_idx
  on public.club_members (club_id)
  where role = 'leader';

create or replace function public.enforce_club_member_cap()
returns trigger
language plpgsql
as $$
declare
  v_count integer;
begin
  -- The club row is the lock every join path takes; the count is taken underneath it
  -- so two hundredth-and-fifty-first members cannot both read 49.
  perform 1 from public.clubs where id = new.club_id for update;
  select count(*) into v_count from public.club_members where club_id = new.club_id;
  if v_count >= 50 then
    raise exception 'CLUB_FULL';
  end if;
  return new;
end;
$$;

create trigger club_members_cap
  before insert on public.club_members
  for each row execute function public.enforce_club_member_cap();

-- The leader's opt-in. Missing row means the club is not in the war pool; the site
-- never assumes a club wants to fight.
create table public.club_war_settings (
  club_id uuid primary key references public.clubs (id) on delete cascade,
  enabled boolean not null default false,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- War cycle, groups, challenges
-- ---------------------------------------------------------------------------

create table public.club_wars (
  id uuid primary key default gen_random_uuid(),
  month_key text not null unique,
  name text not null,
  status text not null default 'upcoming' check (status in ('upcoming', 'active', 'finished')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  grouped_at timestamptz,
  finalized_at timestamptz,
  created_at timestamptz not null default now(),
  constraint club_wars_window check (ends_at > starts_at)
);

create index club_wars_status_idx on public.club_wars (status, starts_at desc);

create table public.club_war_groups (
  id uuid primary key default gen_random_uuid(),
  war_id uuid not null references public.club_wars (id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now(),
  unique (war_id, name)
);

create index club_war_groups_war_idx on public.club_war_groups (war_id);

create table public.club_war_group_members (
  group_id uuid not null references public.club_war_groups (id) on delete cascade,
  war_id uuid not null references public.club_wars (id) on delete cascade,
  club_id uuid not null references public.clubs (id) on delete cascade,
  seed integer not null,
  primary key (group_id, club_id),
  unique (war_id, club_id)
);

create index club_war_group_members_club_idx
  on public.club_war_group_members (club_id, war_id);

create table public.club_war_challenges (
  id uuid primary key default gen_random_uuid(),
  war_id uuid not null references public.club_wars (id) on delete cascade,
  name text not null,
  category text not null default 'blitz',
  time_control_ms integer not null check (time_control_ms > 0),
  increment_ms integer not null default 0 check (increment_ms >= 0),
  win_points integer not null default 3 check (win_points >= 0),
  draw_points integer not null default 1 check (draw_points >= 0),
  loss_points integer not null default 0 check (loss_points >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (war_id, name)
);

create index club_war_challenges_war_idx
  on public.club_war_challenges (war_id, is_active);

create table public.club_war_scores (
  id uuid primary key default gen_random_uuid(),
  war_id uuid not null references public.club_wars (id) on delete cascade,
  group_id uuid not null references public.club_war_groups (id) on delete cascade,
  club_id uuid not null references public.clubs (id) on delete cascade,
  points integer not null default 0,
  wins integer not null default 0,
  draws integer not null default 0,
  losses integer not null default 0,
  matches_played integer not null default 0,
  place integer,
  rating_delta integer,
  updated_at timestamptz not null default now(),
  unique (war_id, club_id)
);

create index club_war_scores_war_idx
  on public.club_war_scores (war_id, group_id, points desc);

-- ---------------------------------------------------------------------------
-- Queue and matches
-- ---------------------------------------------------------------------------

-- A ticket lasts a little over a minute. The client refreshes it on every poll while
-- the search screen is open, so a closed tab stops being somebody the matcher can seat
-- within one refresh window. Stale tickets are also swept by the enqueue function.
create table public.club_war_queue (
  id uuid primary key default gen_random_uuid(),
  war_id uuid not null references public.club_wars (id) on delete cascade,
  challenge_id uuid not null references public.club_war_challenges (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  club_id uuid not null references public.clubs (id) on delete cascade,
  group_id uuid not null references public.club_war_groups (id) on delete cascade,
  status text not null default 'waiting' check (status in ('waiting', 'matched', 'cancelled')),
  match_id uuid,
  joined_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '70 seconds',
  matched_at timestamptz
);

create unique index club_war_queue_one_waiting_idx
  on public.club_war_queue (profile_id, war_id, challenge_id)
  where status = 'waiting';

create index club_war_queue_scan_idx
  on public.club_war_queue (war_id, challenge_id, group_id, status, joined_at)
  where status = 'waiting';

create index club_war_queue_profile_idx
  on public.club_war_queue (profile_id, war_id, status);

create table public.club_war_matches (
  id uuid primary key default gen_random_uuid(),
  war_id uuid not null references public.club_wars (id) on delete cascade,
  group_id uuid not null references public.club_war_groups (id) on delete cascade,
  challenge_id uuid not null references public.club_war_challenges (id) on delete cascade,
  white_profile_id uuid not null references public.profiles (id) on delete cascade,
  black_profile_id uuid not null references public.profiles (id) on delete cascade,
  white_club_id uuid not null references public.clubs (id) on delete cascade,
  black_club_id uuid not null references public.clubs (id) on delete cascade,
  white_username text not null,
  black_username text not null,
  status text not null default 'matched' check (status in ('matched', 'playing', 'finished', 'cancelled')),
  room_id text,
  result text check (result in ('white', 'black', 'draw')),
  winner_profile_id uuid references public.profiles (id) on delete set null,
  white_score integer not null default 0,
  black_score integer not null default 0,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  settled_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  constraint club_war_matches_clubs_differ check (white_club_id <> black_club_id),
  constraint club_war_matches_players_differ check (white_profile_id <> black_profile_id)
);

-- The pair rule. A pair of players may meet once in a challenge for the whole war;
-- cancelled matches do not use up that meeting because no game was played. This is the
-- anti-farming rule, and it lives in the database rather than in the UI.
create unique index club_war_matches_pair_once_idx
  on public.club_war_matches (
    war_id,
    challenge_id,
    least(white_profile_id, black_profile_id),
    greatest(white_profile_id, black_profile_id)
  )
  where status <> 'cancelled';

create unique index club_war_matches_room_idx
  on public.club_war_matches (room_id)
  where room_id is not null;

create index club_war_matches_war_idx
  on public.club_war_matches (war_id, created_at desc);

create index club_war_matches_open_idx
  on public.club_war_matches (war_id, status)
  where status in ('matched', 'playing');

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------

alter table public.clubs enable row level security;
alter table public.club_members enable row level security;
alter table public.club_war_settings enable row level security;
alter table public.club_wars enable row level security;
alter table public.club_war_groups enable row level security;
alter table public.club_war_group_members enable row level security;
alter table public.club_war_challenges enable row level security;
alter table public.club_war_scores enable row level security;
alter table public.club_war_queue enable row level security;
alter table public.club_war_matches enable row level security;

revoke all on public.clubs from anon, authenticated;
revoke all on public.club_members from anon, authenticated;
revoke all on public.club_war_settings from anon, authenticated;
revoke all on public.club_wars from anon, authenticated;
revoke all on public.club_war_groups from anon, authenticated;
revoke all on public.club_war_group_members from anon, authenticated;
revoke all on public.club_war_challenges from anon, authenticated;
revoke all on public.club_war_scores from anon, authenticated;
revoke all on public.club_war_queue from anon, authenticated;
revoke all on public.club_war_matches from anon, authenticated;

grant all on public.clubs to service_role;
grant all on public.club_members to service_role;
grant all on public.club_war_settings to service_role;
grant all on public.club_wars to service_role;
grant all on public.club_war_groups to service_role;
grant all on public.club_war_group_members to service_role;
grant all on public.club_war_challenges to service_role;
grant all on public.club_war_scores to service_role;
grant all on public.club_war_queue to service_role;
grant all on public.club_war_matches to service_role;

-- ---------------------------------------------------------------------------
-- Club functions
-- ---------------------------------------------------------------------------

create or replace function public.create_club(
  p_profile_id uuid,
  p_username text,
  p_name text,
  p_tag text,
  p_description text,
  p_emblem text
)
returns jsonb
language plpgsql
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_tag text := upper(btrim(coalesce(p_tag, '')));
  v_description text := btrim(coalesce(p_description, ''));
  v_emblem text := coalesce(nullif(btrim(p_emblem), ''), 'bolt');
  v_club public.clubs%rowtype;
begin
  if char_length(v_name) < 3 or char_length(v_name) > 40 then
    raise exception 'CLUB_NAME_INVALID';
  end if;
  if v_tag !~ '^[A-Z0-9]{2,6}$' then
    raise exception 'CLUB_TAG_INVALID';
  end if;
  if char_length(v_description) > 280 then
    raise exception 'CLUB_DESCRIPTION_INVALID';
  end if;
  if v_emblem not in ('bolt', 'crown', 'flame', 'shield', 'star', 'dragon', 'knight', 'rocket') then
    v_emblem := 'bolt';
  end if;

  if exists (select 1 from public.club_members where profile_id = p_profile_id) then
    raise exception 'ALREADY_IN_CLUB';
  end if;

  begin
    insert into public.clubs (name, normalized_name, tag, description, emblem, leader_profile_id)
    values (v_name, lower(v_name), v_tag, v_description, v_emblem, p_profile_id)
    returning * into v_club;
  exception when unique_violation then
    -- Said separately so the form can point at the field that is taken instead of
    -- showing one vague "that did not work".
    raise exception 'CLUB_NAME_OR_TAG_TAKEN';
  end;

  insert into public.club_members (club_id, profile_id, role)
  values (v_club.id, p_profile_id, 'leader');

  insert into public.club_war_settings (club_id, enabled, updated_by)
  values (v_club.id, false, p_profile_id);

  return jsonb_build_object(
    'club', to_jsonb(v_club),
    'username', p_username
  );
end;
$$;

create or replace function public.join_club(p_club_id uuid, p_profile_id uuid)
returns jsonb
language plpgsql
as $$
declare
  v_club public.clubs%rowtype;
  v_member public.club_members%rowtype;
  v_count integer;
begin
  select * into v_club from public.clubs where id = p_club_id for update;
  if not found or v_club.disbanded_at is not null then
    raise exception 'CLUB_NOT_FOUND';
  end if;

  if exists (select 1 from public.club_members where profile_id = p_profile_id) then
    raise exception 'ALREADY_IN_CLUB';
  end if;

  select count(*) into v_count from public.club_members where club_id = p_club_id;
  if v_count >= 50 then
    raise exception 'CLUB_FULL';
  end if;

  insert into public.club_members (club_id, profile_id, role)
  values (p_club_id, p_profile_id, 'member')
  returning * into v_member;

  return to_jsonb(v_member);
end;
$$;

create or replace function public.leave_club(p_club_id uuid, p_profile_id uuid)
returns jsonb
language plpgsql
as $$
declare
  v_member public.club_members%rowtype;
begin
  select * into v_member
  from public.club_members
  where club_id = p_club_id and profile_id = p_profile_id
  for update;
  if not found then
    raise exception 'NOT_A_MEMBER';
  end if;
  if v_member.role = 'leader' then
    -- A club without a leader is a club nobody can run. The leader either hands it on
    -- or disbands it; leaving is not an option that silently orphans fifty people.
    raise exception 'LEADER_MUST_TRANSFER';
  end if;

  delete from public.club_members
  where club_id = p_club_id and profile_id = p_profile_id;

  return jsonb_build_object('left', true);
end;
$$;

create or replace function public.transfer_club_leadership(
  p_club_id uuid,
  p_leader_profile_id uuid,
  p_target_profile_id uuid
)
returns jsonb
language plpgsql
as $$
declare
  v_leader public.club_members%rowtype;
  v_target public.club_members%rowtype;
begin
  select * into v_leader
  from public.club_members
  where club_id = p_club_id and profile_id = p_leader_profile_id
  for update;
  if not found or v_leader.role <> 'leader' then
    raise exception 'NOT_LEADER';
  end if;
  if p_target_profile_id = p_leader_profile_id then
    raise exception 'ALREADY_LEADER';
  end if;

  select * into v_target
  from public.club_members
  where club_id = p_club_id and profile_id = p_target_profile_id
  for update;
  if not found then
    raise exception 'NOT_A_MEMBER';
  end if;

  -- The partial unique index makes the order matter: demote first, then promote.
  update public.club_members set role = 'member'
  where club_id = p_club_id and profile_id = p_leader_profile_id;
  update public.club_members set role = 'leader'
  where club_id = p_club_id and profile_id = p_target_profile_id;
  update public.clubs set leader_profile_id = p_target_profile_id, updated_at = now()
  where id = p_club_id;

  return jsonb_build_object('leaderProfileId', p_target_profile_id);
end;
$$;

create or replace function public.disband_club(p_club_id uuid, p_profile_id uuid)
returns jsonb
language plpgsql
as $$
declare
  v_club public.clubs%rowtype;
begin
  select * into v_club from public.clubs where id = p_club_id for update;
  if not found then
    raise exception 'CLUB_NOT_FOUND';
  end if;
  if v_club.leader_profile_id <> p_profile_id then
    raise exception 'NOT_LEADER';
  end if;

  -- Kept as a row, not deleted: the war table points at it, and erasing a club would
  -- erase the results of everybody who played it. Disbanding takes it out of the list,
  -- out of the war pool and out of matchmaking in one write.
  update public.clubs
  set disbanded_at = now(), updated_at = now()
  where id = p_club_id;
  update public.club_war_settings set enabled = false, updated_at = now()
  where club_id = p_club_id;
  delete from public.club_members where club_id = p_club_id;
  update public.club_war_queue set status = 'cancelled'
  where club_id = p_club_id and status = 'waiting';

  return jsonb_build_object('disbanded', true);
end;
$$;

create or replace function public.set_club_war_enabled(
  p_club_id uuid,
  p_profile_id uuid,
  p_enabled boolean
)
returns jsonb
language plpgsql
as $$
declare
  v_club public.clubs%rowtype;
begin
  select * into v_club from public.clubs where id = p_club_id for update;
  if not found or v_club.disbanded_at is not null then
    raise exception 'CLUB_NOT_FOUND';
  end if;
  if v_club.leader_profile_id <> p_profile_id then
    raise exception 'NOT_LEADER';
  end if;

  insert into public.club_war_settings (club_id, enabled, updated_by, updated_at)
  values (p_club_id, p_enabled, p_profile_id, now())
  on conflict (club_id) do update
    set enabled = excluded.enabled,
        updated_by = excluded.updated_by,
        updated_at = now();

  return jsonb_build_object('enabled', p_enabled);
end;
$$;

create or replace function public.update_club(
  p_club_id uuid,
  p_profile_id uuid,
  p_name text,
  p_tag text,
  p_description text,
  p_emblem text
)
returns jsonb
language plpgsql
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_tag text := upper(btrim(coalesce(p_tag, '')));
  v_description text := btrim(coalesce(p_description, ''));
  v_emblem text := coalesce(nullif(btrim(p_emblem), ''), 'bolt');
  v_club public.clubs%rowtype;
begin
  select * into v_club from public.clubs where id = p_club_id for update;
  if not found or v_club.disbanded_at is not null then
    raise exception 'CLUB_NOT_FOUND';
  end if;
  if v_club.leader_profile_id <> p_profile_id then
    raise exception 'NOT_LEADER';
  end if;
  if char_length(v_name) < 3 or char_length(v_name) > 40 then
    raise exception 'CLUB_NAME_INVALID';
  end if;
  if v_tag !~ '^[A-Z0-9]{2,6}$' then
    raise exception 'CLUB_TAG_INVALID';
  end if;
  if char_length(v_description) > 280 then
    raise exception 'CLUB_DESCRIPTION_INVALID';
  end if;
  if v_emblem not in ('bolt', 'crown', 'flame', 'shield', 'star', 'dragon', 'knight', 'rocket') then
    v_emblem := v_club.emblem;
  end if;

  begin
    update public.clubs
    set name = v_name,
        normalized_name = lower(v_name),
        tag = v_tag,
        description = v_description,
        emblem = v_emblem,
        updated_at = now()
    where id = p_club_id
    returning * into v_club;
  exception when unique_violation then
    raise exception 'CLUB_NAME_OR_TAG_TAKEN';
  end;

  return jsonb_build_object('club', to_jsonb(v_club));
end;
$$;

-- ---------------------------------------------------------------------------
-- War group formation
-- ---------------------------------------------------------------------------

-- Group sizes in the same order the clubs are seated: full groups of four, then the
-- remainder. 3 stays 3 (the documented fallback); 1 is turned into 3 + 2 by taking two
-- clubs out of the previous full group. Every group therefore has at least two clubs
-- and no club is alone.
create or replace function public.club_war_group_sizes(p_total integer)
returns integer[]
language plpgsql
immutable
as $$
declare
  v_sizes integer[] := '{}';
  v_remaining integer := p_total;
begin
  if p_total < 2 then
    return v_sizes;
  end if;

  if (p_total % 4) = 1 then
    while v_remaining > 5 loop
      v_sizes := v_sizes || 4;
      v_remaining := v_remaining - 4;
    end loop;
    v_sizes := v_sizes || 3 || 2;
  else
    while v_remaining >= 4 loop
      v_sizes := v_sizes || 4;
      v_remaining := v_remaining - 4;
    end loop;
    if v_remaining > 0 then
      v_sizes := v_sizes || v_remaining;
    end if;
  end if;

  return v_sizes;
end;
$$;

create or replace function public.form_club_war_groups(p_war_id uuid)
returns jsonb
language plpgsql
as $$
declare
  v_war public.club_wars%rowtype;
  v_sizes integer[];
  v_total integer;
  v_group_index integer := 1;
  v_in_group integer := 0;
  v_group_id uuid;
  v_group_no integer := 0;
  v_seed integer := 0;
  v_club record;
  v_groups integer := 0;
begin
  select * into v_war from public.club_wars where id = p_war_id for update;
  if not found then
    raise exception 'WAR_NOT_FOUND';
  end if;
  if v_war.grouped_at is not null then
    select count(*) into v_groups from public.club_war_groups where war_id = p_war_id;
    return jsonb_build_object('groups', v_groups, 'already', true);
  end if;

  select count(*) into v_total
  from public.clubs c
  join public.club_war_settings s on s.club_id = c.id
  where s.enabled and c.disbanded_at is null;

  -- Do not close the door on a month that has not had a war yet. A fresh deployment
  -- opens its first war page before any club has opted in; stamping `grouped_at` then
  -- would leave every club that signs up later that month permanently ungrouped.
  if v_total < 2 then
    return jsonb_build_object('groups', 0, 'clubs', v_total);
  end if;

  update public.club_wars set grouped_at = now() where id = p_war_id;

  v_sizes := public.club_war_group_sizes(v_total);

  for v_club in
    select c.id, c.name, c.rating
    from public.clubs c
    join public.club_war_settings s on s.club_id = c.id
    where s.enabled and c.disbanded_at is null
    order by c.rating desc, c.created_at asc, c.id asc
  loop
    if v_group_id is null or v_in_group >= v_sizes[v_group_index] then
      v_group_no := v_group_no + 1;
      insert into public.club_war_groups (war_id, name)
      values (p_war_id, 'گروه ' || chr(64 + v_group_no))
      returning id into v_group_id;
      v_groups := v_groups + 1;
      v_group_index := v_group_no;
      v_in_group := 0;
    end if;

    v_seed := v_seed + 1;
    insert into public.club_war_group_members (group_id, war_id, club_id, seed)
    values (v_group_id, p_war_id, v_club.id, v_seed);

    insert into public.club_war_scores (war_id, group_id, club_id)
    values (p_war_id, v_group_id, v_club.id)
    on conflict (war_id, club_id) do nothing;

    v_in_group := v_in_group + 1;
  end loop;

  return jsonb_build_object('groups', v_groups, 'clubs', v_total);
end;
$$;

-- ---------------------------------------------------------------------------
-- Queue
-- ---------------------------------------------------------------------------

create or replace function public.enqueue_club_war(
  p_war_id uuid,
  p_challenge_id uuid,
  p_profile_id uuid
)
returns jsonb
language plpgsql
as $$
declare
  v_war public.club_wars%rowtype;
  v_challenge public.club_war_challenges%rowtype;
  v_club_id uuid;
  v_group_id uuid;
  v_open public.club_war_matches%rowtype;
  v_me public.club_war_queue%rowtype;
  v_candidate public.club_war_queue%rowtype;
  v_match public.club_war_matches%rowtype;
  v_opponent public.profiles%rowtype;
  v_white_username text;
begin
  select * into v_war from public.club_wars where id = p_war_id;
  if not found then
    raise exception 'WAR_NOT_FOUND';
  end if;
  if v_war.status <> 'active' or now() < v_war.starts_at or now() >= v_war.ends_at then
    raise exception 'WAR_NOT_ACTIVE';
  end if;

  select * into v_challenge
  from public.club_war_challenges
  where id = p_challenge_id and war_id = p_war_id and is_active;
  if not found then
    raise exception 'CHALLENGE_NOT_FOUND';
  end if;

  select gm.club_id, gm.group_id into v_club_id, v_group_id
  from public.club_war_group_members gm
  join public.clubs c on c.id = gm.club_id and c.disbanded_at is null
  join public.club_war_settings s on s.club_id = gm.club_id and s.enabled
  join public.club_members m on m.club_id = gm.club_id and m.profile_id = p_profile_id
  where gm.war_id = p_war_id;
  if v_club_id is null then
    raise exception 'NOT_IN_WAR';
  end if;

  -- Choosing a challenge while a match is already open returns that match instead of
  -- putting the player in two games.
  select * into v_open
  from public.club_war_matches
  where war_id = p_war_id
    and status in ('matched', 'playing')
    and (white_profile_id = p_profile_id or black_profile_id = p_profile_id)
  order by created_at desc
  limit 1;
  if found then
    return jsonb_build_object('status', v_open.status, 'matchId', v_open.id, 'existing', true);
  end if;

  update public.club_war_queue
  set status = 'cancelled'
  where war_id = p_war_id and status = 'waiting' and expires_at < now();

  -- One search at a time: moving to another challenge withdraws the old ticket first.
  update public.club_war_queue
  set status = 'cancelled'
  where profile_id = p_profile_id
    and war_id = p_war_id
    and status = 'waiting'
    and challenge_id <> p_challenge_id;

  insert into public.club_war_queue (war_id, challenge_id, profile_id, club_id, group_id)
  values (p_war_id, p_challenge_id, p_profile_id, v_club_id, v_group_id)
  on conflict (profile_id, war_id, challenge_id) where status = 'waiting'
  do update set expires_at = now() + interval '70 seconds'
  returning * into v_me;

  -- The serialisation point for a group playing one challenge. Without it, two
  -- simultaneous arrivals can both see the same opponent and try to build a match;
  -- one would hit the pair index, but the loser's ticket would be left inconsistent.
  perform pg_advisory_xact_lock(
    hashtext('club-war-queue:' || p_war_id::text || ':' || p_challenge_id::text)
  );

  -- The other side of the race: the player who was ahead of this request may have
  -- matched this ticket while this transaction waited for the lock. Reading it again
  -- underneath the lock is what stops that player being seated in two games.
  select * into v_me from public.club_war_queue where id = v_me.id for update;
  if v_me.status = 'matched' then
    return jsonb_build_object('status', 'matched', 'matchId', v_me.match_id, 'existing', true);
  end if;
  if v_me.status <> 'waiting' then
    raise exception 'QUEUE_CANCELLED';
  end if;

  select q.* into v_candidate
  from public.club_war_queue q
  where q.war_id = p_war_id
    and q.challenge_id = p_challenge_id
    and q.group_id = v_group_id
    and q.status = 'waiting'
    and q.profile_id <> p_profile_id
    and q.club_id <> v_club_id
    and q.expires_at > now()
    and not exists (
      select 1
      from public.club_war_matches m
      where m.war_id = p_war_id
        and m.challenge_id = p_challenge_id
        and m.status <> 'cancelled'
        and (
          (m.white_profile_id = q.profile_id and m.black_profile_id = p_profile_id)
          or (m.black_profile_id = q.profile_id and m.white_profile_id = p_profile_id)
        )
    )
  order by q.joined_at asc, q.id asc
  for update skip locked
  limit 1;

  if not found then
    return jsonb_build_object(
      'status', 'waiting',
      'queueId', v_me.id,
      'expiresAt', v_me.expires_at,
      'joinedAt', v_me.joined_at
    );
  end if;

  select * into v_opponent from public.profiles where id = v_candidate.profile_id;
  select username into v_white_username from public.profiles where id = p_profile_id;
  if v_opponent.id is null or v_white_username is null then
    raise exception 'PROFILE_NOT_FOUND';
  end if;

  -- The player who completed the search takes white. That makes the room creation
  -- path single-writer as well: this request creates the room, and the opponent's
  -- next poll joins it.
  insert into public.club_war_matches (
    war_id, group_id, challenge_id,
    white_profile_id, black_profile_id,
    white_club_id, black_club_id,
    white_username, black_username,
    status
  ) values (
    p_war_id, v_group_id, p_challenge_id,
    p_profile_id, v_candidate.profile_id,
    v_club_id, v_candidate.club_id,
    v_white_username, v_opponent.username,
    'matched'
  ) returning * into v_match;

  update public.club_war_queue
  set status = 'matched', match_id = v_match.id, matched_at = now()
  where id in (v_me.id, v_candidate.id);

  -- Neither player can carry a second search into this game.
  update public.club_war_queue
  set status = 'cancelled'
  where war_id = p_war_id
    and profile_id in (p_profile_id, v_candidate.profile_id)
    and status = 'waiting';

  return jsonb_build_object(
    'status', 'matched',
    'matchId', v_match.id,
    'opponentUsername', v_opponent.username,
    'opponentClubId', v_candidate.club_id
  );
end;
$$;

create or replace function public.dequeue_club_war(
  p_war_id uuid,
  p_challenge_id uuid,
  p_profile_id uuid
)
returns jsonb
language plpgsql
as $$
declare
  v_count integer;
begin
  update public.club_war_queue
  set status = 'cancelled'
  where war_id = p_war_id
    and challenge_id = p_challenge_id
    and profile_id = p_profile_id
    and status = 'waiting';
  get diagnostics v_count = row_count;
  return jsonb_build_object('cancelled', v_count);
end;
$$;

-- ---------------------------------------------------------------------------
-- Room attachment and results
-- ---------------------------------------------------------------------------

create or replace function public.club_war_attach_room(
  p_match_id uuid,
  p_profile_id uuid,
  p_room_id text
)
returns jsonb
language plpgsql
as $$
declare
  v_match public.club_war_matches%rowtype;
begin
  select * into v_match from public.club_war_matches where id = p_match_id for update;
  if not found then
    raise exception 'MATCH_NOT_FOUND';
  end if;
  if v_match.white_profile_id <> p_profile_id then
    raise exception 'NOT_WHITE';
  end if;
  if v_match.room_id is not null then
    return jsonb_build_object('attached', false, 'roomId', v_match.room_id);
  end if;
  if v_match.status <> 'matched' then
    raise exception 'MATCH_NOT_OPEN';
  end if;

  update public.club_war_matches
  set room_id = p_room_id, status = 'playing', started_at = now()
  where id = p_match_id
  returning * into v_match;

  return jsonb_build_object('attached', true, 'roomId', v_match.room_id);
end;
$$;

create or replace function public.record_club_war_result(
  p_match_id uuid,
  p_result text
)
returns jsonb
language plpgsql
as $$
declare
  v_match public.club_war_matches%rowtype;
  v_challenge public.club_war_challenges%rowtype;
  v_white_points integer;
  v_black_points integer;
  v_winner_profile_id uuid;
begin
  if p_result not in ('white', 'black', 'draw') then
    raise exception 'RESULT_INVALID';
  end if;

  select * into v_match from public.club_war_matches where id = p_match_id for update;
  if not found then
    raise exception 'MATCH_NOT_FOUND';
  end if;
  if v_match.status = 'cancelled' then
    raise exception 'MATCH_CANCELLED';
  end if;
  if v_match.settled_at is not null then
    return jsonb_build_object(
      'settled', false,
      'already', true,
      'result', v_match.result,
      'whiteScore', v_match.white_score,
      'blackScore', v_match.black_score
    );
  end if;

  select * into v_challenge from public.club_war_challenges where id = v_match.challenge_id;
  if not found then
    raise exception 'CHALLENGE_NOT_FOUND';
  end if;

  if p_result = 'white' then
    v_white_points := v_challenge.win_points;
    v_black_points := v_challenge.loss_points;
    v_winner_profile_id := v_match.white_profile_id;
  elsif p_result = 'black' then
    v_white_points := v_challenge.loss_points;
    v_black_points := v_challenge.win_points;
    v_winner_profile_id := v_match.black_profile_id;
  else
    v_white_points := v_challenge.draw_points;
    v_black_points := v_challenge.draw_points;
    v_winner_profile_id := null;
  end if;

  update public.club_war_matches
  set status = 'finished',
      result = p_result,
      winner_profile_id = v_winner_profile_id,
      white_score = v_white_points,
      black_score = v_black_points,
      settled_at = now()
  where id = p_match_id
  returning * into v_match;

  insert into public.club_war_scores (war_id, group_id, club_id)
  values (v_match.war_id, v_match.group_id, v_match.white_club_id)
  on conflict (war_id, club_id) do nothing;
  insert into public.club_war_scores (war_id, group_id, club_id)
  values (v_match.war_id, v_match.group_id, v_match.black_club_id)
  on conflict (war_id, club_id) do nothing;

  update public.club_war_scores
  set matches_played = matches_played + 1,
      points = points + v_white_points,
      wins = wins + case when p_result = 'white' then 1 else 0 end,
      draws = draws + case when p_result = 'draw' then 1 else 0 end,
      losses = losses + case when p_result = 'black' then 1 else 0 end,
      updated_at = now()
  where war_id = v_match.war_id and club_id = v_match.white_club_id;

  update public.club_war_scores
  set matches_played = matches_played + 1,
      points = points + v_black_points,
      wins = wins + case when p_result = 'black' then 1 else 0 end,
      draws = draws + case when p_result = 'draw' then 1 else 0 end,
      losses = losses + case when p_result = 'white' then 1 else 0 end,
      updated_at = now()
  where war_id = v_match.war_id and club_id = v_match.black_club_id;

  return jsonb_build_object(
    'settled', true,
    'result', p_result,
    'whiteScore', v_white_points,
    'blackScore', v_black_points
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Finalization
-- ---------------------------------------------------------------------------

create or replace function public.finalize_club_war(p_war_id uuid)
returns jsonb
language plpgsql
as $$
declare
  v_war public.club_wars%rowtype;
  v_row record;
  v_groups integer;
begin
  select * into v_war from public.club_wars where id = p_war_id for update;
  if not found then
    raise exception 'WAR_NOT_FOUND';
  end if;
  if v_war.status = 'finished' then
    return jsonb_build_object('finalized', false, 'already', true);
  end if;

  -- Unfinished matches are not results. A game still running when the horn sounds is
  -- cancelled rather than guessed at, and the pair is free to meet next month.
  update public.club_war_matches
  set status = 'cancelled', cancelled_at = now(), cancel_reason = 'war_ended'
  where war_id = p_war_id and status in ('matched', 'playing');
  update public.club_war_queue
  set status = 'cancelled'
  where war_id = p_war_id and status = 'waiting';

  -- Rank within each group, never against the size of the group: three clubs fighting
  -- is not a smaller achievement than four.
  update public.club_war_scores s
  set place = r.place,
      rating_delta = case
        when r.group_size > 1
          then round(40.0 * (r.group_size - 2 * r.place + 1) / (r.group_size - 1))::integer
        else 0
      end
  from (
    select
      id,
      group_id,
      rank() over (
        partition by group_id
        order by points desc, wins desc, draws desc, updated_at asc, club_id
      ) as place,
      count(*) over (partition by group_id) as group_size
    from public.club_war_scores
    where war_id = p_war_id
  ) r
  where s.id = r.id;

  for v_row in
    select club_id, rating_delta
    from public.club_war_scores
    where war_id = p_war_id
  loop
    update public.clubs
    set rating = greatest(0, rating + coalesce(v_row.rating_delta, 0)),
        wars_played = wars_played + 1,
        updated_at = now()
    where id = v_row.club_id;
  end loop;

  update public.club_wars
  set status = 'finished', finalized_at = now()
  where id = p_war_id;

  select count(*) into v_groups from public.club_war_groups where war_id = p_war_id;

  return jsonb_build_object(
    'finalized', true,
    'groups', v_groups,
    'clubs', (select count(*) from public.club_war_scores where war_id = p_war_id)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Function access
-- ---------------------------------------------------------------------------

revoke all on function public.create_club(uuid, text, text, text, text, text) from public;
revoke all on function public.join_club(uuid, uuid) from public;
revoke all on function public.leave_club(uuid, uuid) from public;
revoke all on function public.transfer_club_leadership(uuid, uuid, uuid) from public;
revoke all on function public.disband_club(uuid, uuid) from public;
revoke all on function public.set_club_war_enabled(uuid, uuid, boolean) from public;
revoke all on function public.update_club(uuid, uuid, text, text, text, text) from public;
revoke all on function public.club_war_group_sizes(integer) from public;
revoke all on function public.form_club_war_groups(uuid) from public;
revoke all on function public.enqueue_club_war(uuid, uuid, uuid) from public;
revoke all on function public.dequeue_club_war(uuid, uuid, uuid) from public;
revoke all on function public.club_war_attach_room(uuid, uuid, text) from public;
revoke all on function public.record_club_war_result(uuid, text) from public;
revoke all on function public.finalize_club_war(uuid) from public;
revoke all on function public.enforce_club_member_cap() from public;

grant execute on function public.create_club(uuid, text, text, text, text, text) to service_role;
grant execute on function public.join_club(uuid, uuid) to service_role;
grant execute on function public.leave_club(uuid, uuid) to service_role;
grant execute on function public.transfer_club_leadership(uuid, uuid, uuid) to service_role;
grant execute on function public.disband_club(uuid, uuid) to service_role;
grant execute on function public.set_club_war_enabled(uuid, uuid, boolean) to service_role;
grant execute on function public.update_club(uuid, uuid, text, text, text, text) to service_role;
grant execute on function public.club_war_group_sizes(integer) to service_role;
grant execute on function public.form_club_war_groups(uuid) to service_role;
grant execute on function public.enqueue_club_war(uuid, uuid, uuid) to service_role;
grant execute on function public.dequeue_club_war(uuid, uuid, uuid) to service_role;
grant execute on function public.club_war_attach_room(uuid, uuid, text) to service_role;
grant execute on function public.record_club_war_result(uuid, text) to service_role;
grant execute on function public.finalize_club_war(uuid) to service_role;
