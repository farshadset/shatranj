-- One club per player again, with no member ceiling.
--
-- A player may be in exactly one club. That single membership is also the rule
-- that stops the two cross-club actions: a member cannot create a second club,
-- and a leader cannot join somebody else's. `create_club` and `join_club` check
-- any membership, not just a duplicate of the same club, so a direct API call
-- gets the same answer as the hidden button.
--
-- The fifty-member ceiling stays gone. The club page no longer promises a cap and
-- no trigger should quietly enforce one; `CLUB_FULL` remains only as a legacy
-- error code for clients that still know it.
--
-- The war still seats one club per player. With the membership constraint back,
-- `enqueue_club_war` can select the player's only club without the multi-club
-- ordering added while the constraint was absent.

alter table public.club_members
  drop constraint if exists club_members_one_club;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.club_members'::regclass
      and conname = 'club_members_one_club'
  ) then
    alter table public.club_members
      add constraint club_members_one_club unique (profile_id);
  end if;
end;
$$;

drop trigger if exists club_members_cap on public.club_members;
drop function if exists public.enforce_club_member_cap();

-- Kept even though one membership already implies one club: it is the second
-- guard for two simultaneous creates that both pass the pre-check.
create unique index if not exists clubs_one_active_leader_idx
  on public.clubs (leader_profile_id)
  where disbanded_at is null;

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

  -- Any membership blocks creating a club, not only leading one. A leader gets
  -- the more specific message because leaving is not enough for them.
  if exists (
    select 1
    from public.club_members
    where profile_id = p_profile_id
  ) then
    if exists (
      select 1
      from public.clubs
      where leader_profile_id = p_profile_id
        and disbanded_at is null
    ) then
      raise exception 'ALREADY_LEADS_CLUB';
    end if;
    raise exception 'ALREADY_IN_CLUB';
  end if;

  if exists (
    select 1
    from public.clubs
    where leader_profile_id = p_profile_id
      and disbanded_at is null
  ) then
    raise exception 'ALREADY_LEADS_CLUB';
  end if;

  begin
    insert into public.clubs (name, normalized_name, tag, description, emblem, leader_profile_id)
    values (v_name, lower(v_name), v_tag, v_description, v_emblem, p_profile_id)
    returning * into v_club;
  exception when unique_violation then
    -- Two creates at the same instant can both pass the check above; the partial
    -- leader index catches the loser. Name and tag conflicts keep their own message.
    if exists (
      select 1
      from public.clubs
      where leader_profile_id = p_profile_id
        and disbanded_at is null
    ) then
      raise exception 'ALREADY_LEADS_CLUB';
    end if;
    raise exception 'CLUB_NAME_OR_TAG_TAKEN';
  end;

  begin
    insert into public.club_members (club_id, profile_id, role)
    values (v_club.id, p_profile_id, 'leader');
  exception when unique_violation then
    -- A concurrent join won the one-membership race after the pre-check. The
    -- exception rolls the new club row back with it.
    if exists (
      select 1
      from public.clubs
      where leader_profile_id = p_profile_id
        and disbanded_at is null
    ) then
      raise exception 'ALREADY_LEADS_CLUB';
    end if;
    raise exception 'ALREADY_IN_CLUB';
  end;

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
begin
  select * into v_club from public.clubs where id = p_club_id for update;
  if not found or v_club.disbanded_at is not null then
    raise exception 'CLUB_NOT_FOUND';
  end if;

  -- Any club blocks joining this one. The leader case cannot leave, so it gets
  -- its own message instead of telling them to press a button that is not there.
  if exists (
    select 1
    from public.club_members
    where profile_id = p_profile_id
  ) then
    if exists (
      select 1
      from public.clubs
      where leader_profile_id = p_profile_id
        and disbanded_at is null
    ) then
      raise exception 'ALREADY_LEADS_CLUB';
    end if;
    raise exception 'ALREADY_IN_CLUB';
  end if;

  begin
    insert into public.club_members (club_id, profile_id, role)
    values (p_club_id, p_profile_id, 'member')
    returning * into v_member;
  exception when unique_violation then
    if exists (
      select 1
      from public.clubs
      where leader_profile_id = p_profile_id
        and disbanded_at is null
    ) then
      raise exception 'ALREADY_LEADS_CLUB';
    end if;
    raise exception 'ALREADY_IN_CLUB';
  end;

  return to_jsonb(v_member);
end;
$$;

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
