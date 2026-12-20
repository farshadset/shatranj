-- Monthly arena points are recorded once, when an arena closes: top three of
-- every finalized, published, non-cancelled arena earn 3/2/1 in its category
-- for the Jalali month the arena ended in. The month key is computed by the
-- TypeScript calendar helper and passed in so the two calendars cannot drift.

create table if not exists public.arena_awards (
  arena_id uuid not null references public.arena_events(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  username text not null,
  category text not null check (category in ('bullet', 'blitz', 'rapid')),
  month_key text not null check (month_key ~ '^[0-9]{4}-[0-9]{2}$'),
  place integer not null check (place between 1 and 3),
  points integer not null check (points between 1 and 3),
  created_at timestamptz not null default now(),
  primary key (arena_id, profile_id)
);

create index if not exists arena_awards_month_idx
  on public.arena_awards (month_key, category, points desc);

create table if not exists public.arena_monthly_scores (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  category text not null check (category in ('bullet', 'blitz', 'rapid')),
  month_key text not null check (month_key ~ '^[0-9]{4}-[0-9]{2}$'),
  username text not null,
  points integer not null default 0 check (points >= 0),
  firsts integer not null default 0 check (firsts >= 0),
  seconds integer not null default 0 check (seconds >= 0),
  thirds integer not null default 0 check (thirds >= 0),
  arenas integer not null default 0 check (arenas >= 0),
  updated_at timestamptz not null default now(),
  primary key (profile_id, category, month_key)
);

create index if not exists arena_monthly_scores_leaderboard_idx
  on public.arena_monthly_scores (month_key, category, points desc);

alter table public.arena_awards enable row level security;
alter table public.arena_monthly_scores enable row level security;

revoke all on public.arena_awards from anon, authenticated;
revoke all on public.arena_monthly_scores from anon, authenticated;
grant select, insert, update, delete on public.arena_awards to service_role;
grant select, insert, update, delete on public.arena_monthly_scores to service_role;

drop function if exists public.finalize_arena(uuid);

create or replace function public.finalize_arena(p_arena_id uuid, p_month_key text)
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

  -- Cancelled or unpublished arenas never award monthly points; their
  -- finalized_at still marks them closed.
  if v_arena.is_published and v_arena.cancelled_at is null then
    -- Dense ranking matches assignArenaPlaces: round-robin by arena points,
    -- then games played breaks equal scores. Players with the same points and
    -- games share a place, and the next distinct pair takes the next place.
    insert into public.arena_awards
      (arena_id, profile_id, username, category, month_key, place, points)
    select p_arena_id, ranked.profile_id, ranked.username, v_arena.category,
           p_month_key, ranked.place,
           case ranked.place when 1 then 3 when 2 then 2 when 3 then 1 end
      from (
        select p.profile_id, p.username,
               dense_rank() over (
                 order by p.points desc, p.games_played desc
               ) as place
          from public.arena_participants p
         where p.arena_id = p_arena_id
           and p.games_played > 0
      ) ranked
     where ranked.place <= 3
     on conflict (arena_id, profile_id) do nothing;

    insert into public.arena_monthly_scores
      (profile_id, category, month_key, username, points,
       firsts, seconds, thirds, arenas, updated_at)
    select a.profile_id, a.category, a.month_key, max(a.username),
           sum(a.points)::integer,
           (count(*) filter (where a.place = 1))::integer,
           (count(*) filter (where a.place = 2))::integer,
           (count(*) filter (where a.place = 3))::integer,
           count(*)::integer,
           now()
      from public.arena_awards a
     where a.arena_id = p_arena_id
     group by a.profile_id, a.category, a.month_key
    on conflict (profile_id, category, month_key) do update
      set points = public.arena_monthly_scores.points + excluded.points,
          firsts = public.arena_monthly_scores.firsts + excluded.firsts,
          seconds = public.arena_monthly_scores.seconds + excluded.seconds,
          thirds = public.arena_monthly_scores.thirds + excluded.thirds,
          arenas = public.arena_monthly_scores.arenas + excluded.arenas,
          username = excluded.username,
          updated_at = now();
  end if;

  return jsonb_build_object('finalized', true, 'roomIds', v_rooms);
end;
$function$;

revoke all on function public.finalize_arena(uuid, text) from public;
grant execute on function public.finalize_arena(uuid, text) to service_role;
