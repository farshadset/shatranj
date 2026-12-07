-- Multi-account evidence, a place to appeal a play ban, and call seats.
--
-- None of this decides that a person cheated. A browser id and a hashed network
-- are evidence that a human reviewer reads; an appeal is the player's answer to a
-- ban that reviewer issued; a call seat is capacity, not suspicion.

-- One row per account/browser/network observed together. The browser id is the
-- client-generated id already used for guests, and the network is an HMAC of the
-- address (never the address itself).
create table if not exists public.player_identity_links (
  id bigserial primary key,
  player_key text not null,
  username text,
  browser_id text,
  network_key text,
  source text not null default 'room',
  first_seen_at timestamp with time zone not null default now(),
  last_seen_at timestamp with time zone not null default now(),
  hits integer not null default 1
);

create unique index if not exists player_identity_links_identity_idx
  on public.player_identity_links (
    player_key,
    (coalesce(browser_id, '')),
    (coalesce(network_key, ''))
  );
create index if not exists player_identity_links_browser_idx
  on public.player_identity_links (browser_id, last_seen_at desc)
  where browser_id is not null;
create index if not exists player_identity_links_network_idx
  on public.player_identity_links (network_key, last_seen_at desc)
  where network_key is not null;
create index if not exists player_identity_links_player_idx
  on public.player_identity_links (player_key, last_seen_at desc);

alter table public.player_identity_links enable row level security;

-- The reviewer's queue. A browser collision is strong evidence (the same browser
-- signed into two accounts); a network collision is weak (a school or a family),
-- which is why both the kind and the account list are shown rather than a score.
create table if not exists public.multi_account_alerts (
  id bigserial primary key,
  kind text not null check (kind in ('browser', 'network')),
  fingerprint text not null,
  player_keys text[] not null default '{}',
  usernames text[] not null default '{}',
  distinct_players integer not null default 0,
  first_seen_at timestamp with time zone not null default now(),
  last_seen_at timestamp with time zone not null default now(),
  status text not null default 'open' check (status in ('open', 'dismissed', 'confirmed')),
  reviewed_at timestamp with time zone,
  reviewed_by text,
  review_reason text,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint multi_account_alerts_kind_fingerprint unique (kind, fingerprint)
);

create index if not exists multi_account_alerts_open_idx
  on public.multi_account_alerts (updated_at desc)
  where status = 'open';

alter table public.multi_account_alerts enable row level security;

/**
 * Records one sighting and refreshes the two groups it belongs to.
 *
 * Called by the room routes with the signed-in account's rating key, the browser
 * id the client sent, and the hashed network. Grouping in SQL keeps the rule in
 * one place: every caller gets the same 90-day window and the same alert upsert.
 */
create or replace function public.record_player_identity(
  p_player_key text,
  p_username text,
  p_browser_id text,
  p_network_key text,
  p_source text default 'room'
)
returns void
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_keys text[];
  v_names text[];
  v_kind text;
  v_fingerprint text;
begin
  if p_player_key is null or length(trim(p_player_key)) = 0 then
    return;
  end if;

  insert into public.player_identity_links
    (player_key, username, browser_id, network_key, source)
  values
    (p_player_key, nullif(trim(p_username), ''), nullif(trim(p_browser_id), ''),
     nullif(trim(p_network_key), ''), coalesce(nullif(trim(p_source), ''), 'room'))
  on conflict (player_key, (coalesce(browser_id, '')), (coalesce(network_key, '')))
  do update set
    last_seen_at = now(),
    hits = public.player_identity_links.hits + 1,
    username = coalesce(excluded.username, public.player_identity_links.username),
    source = excluded.source;

  for v_kind, v_fingerprint in
    select 'browser', nullif(trim(p_browser_id), '')
    union all
    select 'network', nullif(trim(p_network_key), '')
  loop
    if v_fingerprint is null then
      continue;
    end if;

    if v_kind = 'browser' then
      select array_agg(distinct l.player_key order by l.player_key),
             array_agg(distinct l.username order by l.username)
          filter (where l.username is not null)
        into v_keys, v_names
        from public.player_identity_links l
       where l.browser_id = v_fingerprint
         and l.last_seen_at > now() - interval '90 days';
    else
      select array_agg(distinct l.player_key order by l.player_key),
             array_agg(distinct l.username order by l.username)
          filter (where l.username is not null)
        into v_keys, v_names
        from public.player_identity_links l
       where l.network_key = v_fingerprint
         and l.last_seen_at > now() - interval '90 days';
    end if;

    if coalesce(array_length(v_keys, 1), 0) < 2 then
      continue;
    end if;

    insert into public.multi_account_alerts
      (kind, fingerprint, player_keys, usernames, distinct_players, last_seen_at, updated_at)
    values
      (v_kind, v_fingerprint, v_keys, coalesce(v_names, '{}'),
       array_length(v_keys, 1), now(), now())
    on conflict (kind, fingerprint)
    do update set
      player_keys = excluded.player_keys,
      usernames = excluded.usernames,
      distinct_players = excluded.distinct_players,
      last_seen_at = now(),
      updated_at = now();
  end loop;
end;
$function$;

revoke all on function public.record_player_identity(text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.record_player_identity(text, text, text, text, text)
  to service_role;

-- A player's answer to a ban. One open appeal per ban; a rejected appeal can be
-- answered by a new one only after a reviewer has closed the first.
create table if not exists public.play_ban_appeals (
  id bigserial primary key,
  ban_id bigint references public.online_play_bans(id) on delete set null,
  player_key text not null,
  username text,
  message text not null,
  contact text,
  status text not null default 'open' check (status in ('open', 'approved', 'rejected')),
  created_at timestamp with time zone not null default now(),
  decided_at timestamp with time zone,
  decided_by text,
  decision_reason text
);

create unique index if not exists play_ban_appeals_open_ban_idx
  on public.play_ban_appeals (ban_id)
  where status = 'open' and ban_id is not null;
create index if not exists play_ban_appeals_player_idx
  on public.play_ban_appeals (player_key, created_at desc);
create index if not exists play_ban_appeals_open_idx
  on public.play_ban_appeals (created_at)
  where status = 'open';

alter table public.play_ban_appeals enable row level security;

-- Call presence is written only when a participant joins or leaves the audio
-- call. Deriving it from the online roster is what made an eight-seat free class
-- unable to call at all.
alter table public.classroom_participants
  add column if not exists in_call boolean not null default false,
  add column if not exists call_joined_at timestamp with time zone;

create index if not exists classroom_participants_in_call_idx
  on public.classroom_participants (room_id)
  where in_call;

/**
 * Claims one call seat under a room lock, or says the call is full.
 *
 * A seat whose tab stopped reporting is cleared first: a closed tab must not
 * hold capacity for the rest of the lesson. The room row is locked so a burst of
 * simultaneous joins cannot all read the same count and slip past the limit.
 */
create or replace function public.claim_classroom_call_seat(
  p_room_id text,
  p_participant_id uuid,
  p_limit integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_seated integer;
  v_mine boolean;
begin
  perform 1 from public.classroom_rooms where room_id = p_room_id for update;

  update public.classroom_participants
     set in_call = false
   where room_id = p_room_id
     and in_call
     and last_seen_at < now() - interval '45 seconds';

  select in_call into v_mine
    from public.classroom_participants
   where id = p_participant_id and room_id = p_room_id;
  if v_mine is null then
    return false;
  end if;
  if v_mine then
    return true;
  end if;

  select count(*) into v_seated
    from public.classroom_participants
   where room_id = p_room_id and in_call;

  if v_seated >= greatest(1, p_limit) then
    return false;
  end if;

  update public.classroom_participants
     set in_call = true, call_joined_at = now()
   where id = p_participant_id and room_id = p_room_id;
  return true;
end;
$function$;

create or replace function public.release_classroom_call_seat(
  p_room_id text,
  p_participant_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $function$
begin
  update public.classroom_participants
     set in_call = false, call_joined_at = null
   where id = p_participant_id and room_id = p_room_id;
end;
$function$;

revoke all on function public.claim_classroom_call_seat(text, uuid, integer)
  from public, anon, authenticated;
revoke all on function public.release_classroom_call_seat(text, uuid)
  from public, anon, authenticated;
grant execute on function public.claim_classroom_call_seat(text, uuid, integer)
  to service_role;
grant execute on function public.release_classroom_call_seat(text, uuid)
  to service_role;

/**
 * One reviewer decision over an appeal and the ban it answers.
 *
 * The two writes belong together: an appeal marked approved while its ban stays
 * in force is worse than no button at all. The appeal row is locked so two
 * reviewers cannot decide it twice.
 */
create or replace function public.decide_play_ban_appeal(
  p_id bigint,
  p_decision text,
  p_reason text,
  p_by text
)
returns void
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_ban bigint;
  v_status text;
begin
  if p_decision not in ('approved', 'rejected') then
    raise exception 'INVALID_APPEAL_DECISION' using errcode = 'P0001';
  end if;

  select ban_id, status into v_ban, v_status
    from public.play_ban_appeals
   where id = p_id
     for update;
  if not found then
    raise exception 'APPEAL_NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_status <> 'open' then
    raise exception 'APPEAL_ALREADY_DECIDED' using errcode = 'P0001';
  end if;

  update public.play_ban_appeals
     set status = p_decision,
         decided_at = now(),
         decided_by = nullif(trim(p_by), ''),
         decision_reason = nullif(trim(p_reason), '')
   where id = p_id;

  if p_decision = 'approved' and v_ban is not null then
    update public.online_play_bans
       set lifted_at = now(),
           lifted_reason = coalesce(nullif(trim(p_reason), ''), 'اعتراض پذیرفته شد')
     where id = v_ban
       and lifted_at is null;
  end if;
end;
$function$;

revoke all on function public.decide_play_ban_appeal(bigint, text, text, text)
  from public, anon, authenticated;
grant execute on function public.decide_play_ban_appeal(bigint, text, text, text)
  to service_role;
