-- The club hub's own clubs and members, separate from the war clubs.
--
-- `/club` (the club hub) and `/clubs` (the club-war site) used to read and write the
-- same `clubs` and `club_members` tables, so a club created in the hub appeared in the
-- war list and vice versa. The war site is moving to its own domain later, so the two
-- systems get their own tables now: the hub writes only `club_hub_clubs` and
-- `club_hub_members`, and the old `clubs` tables stay the war site's. A player may
-- hold one club in the hub and one in the war site; the two memberships never collide.

create table public.club_hub_clubs (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  normalized_name text not null,
  tag text not null,
  description text not null default '',
  emblem text not null default 'bolt',
  leader_profile_id uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  disbanded_at timestamptz,
  constraint club_hub_clubs_name_length check (char_length(btrim(name)) between 3 and 40),
  constraint club_hub_clubs_tag_format check (tag ~ '^[A-Z0-9]{2,6}$'),
  constraint club_hub_clubs_description_length check (char_length(description) <= 280),
  constraint club_hub_clubs_emblem_known check (
    emblem in ('bolt', 'crown', 'flame', 'shield', 'star', 'dragon', 'knight', 'rocket')
  )
);

create unique index club_hub_clubs_normalized_name_key
  on public.club_hub_clubs (normalized_name);
create unique index club_hub_clubs_one_active_leader_idx
  on public.club_hub_clubs (leader_profile_id)
  where disbanded_at is null;
create index club_hub_clubs_created_idx
  on public.club_hub_clubs (created_at asc)
  where disbanded_at is null;

create table public.club_hub_members (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.club_hub_clubs (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'member' check (role in ('leader', 'officer', 'member')),
  joined_at timestamptz not null default now(),
  constraint club_hub_members_one_club unique (profile_id),
  constraint club_hub_members_unique_member unique (club_id, profile_id)
);

create index club_hub_members_club_idx
  on public.club_hub_members (club_id, joined_at asc);
create index club_hub_members_profile_idx
  on public.club_hub_members (profile_id);
create unique index club_hub_members_one_leader_idx
  on public.club_hub_members (club_id)
  where role = 'leader';

alter table public.club_hub_clubs enable row level security;
alter table public.club_hub_members enable row level security;

revoke all on public.club_hub_clubs from anon, authenticated;
revoke all on public.club_hub_members from anon, authenticated;

grant all on public.club_hub_clubs to service_role;
grant all on public.club_hub_members to service_role;

-- A hub club's rating is the average of its members' ratings, as on the war site.
create or replace view public.club_hub_rating_averages as
select
  c.id as club_id,
  coalesce(round(avg(p.rating)), 1000)::integer as rating
from public.club_hub_clubs c
left join public.club_hub_members m on m.club_id = c.id
left join public.profiles p on p.id = m.profile_id
where c.disbanded_at is null
group by c.id;

revoke all on public.club_hub_rating_averages from anon, authenticated;
grant select on public.club_hub_rating_averages to service_role;

-- Same one-club rule as the war site, but only against the hub's own membership row.
-- A player who leads or plays in a war club may still create or join a hub club.
create or replace function public.club_hub_create(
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
  v_club public.club_hub_clubs%rowtype;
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

  if exists (
    select 1
    from public.club_hub_members
    where profile_id = p_profile_id
  ) then
    if exists (
      select 1
      from public.club_hub_clubs
      where leader_profile_id = p_profile_id
        and disbanded_at is null
    ) then
      raise exception 'ALREADY_LEADS_CLUB';
    end if;
    raise exception 'ALREADY_IN_CLUB';
  end if;

  if exists (
    select 1
    from public.club_hub_clubs
    where leader_profile_id = p_profile_id
      and disbanded_at is null
  ) then
    raise exception 'ALREADY_LEADS_CLUB';
  end if;

  begin
    insert into public.club_hub_clubs (
      name,
      normalized_name,
      tag,
      description,
      emblem,
      leader_profile_id
    )
    values (v_name, lower(v_name), v_tag, v_description, v_emblem, p_profile_id)
    returning * into v_club;
  exception when unique_violation then
    if exists (
      select 1
      from public.club_hub_clubs
      where leader_profile_id = p_profile_id
        and disbanded_at is null
    ) then
      raise exception 'ALREADY_LEADS_CLUB';
    end if;
    raise exception 'CLUB_NAME_OR_TAG_TAKEN';
  end;

  begin
    insert into public.club_hub_members (club_id, profile_id, role)
    values (v_club.id, p_profile_id, 'leader');
  exception when unique_violation then
    if exists (
      select 1
      from public.club_hub_clubs
      where leader_profile_id = p_profile_id
        and disbanded_at is null
    ) then
      raise exception 'ALREADY_LEADS_CLUB';
    end if;
    raise exception 'ALREADY_IN_CLUB';
  end;

  return jsonb_build_object(
    'club', to_jsonb(v_club),
    'username', p_username
  );
end;
$$;

create or replace function public.club_hub_join(p_club_id uuid, p_profile_id uuid)
returns jsonb
language plpgsql
as $$
declare
  v_club public.club_hub_clubs%rowtype;
  v_member public.club_hub_members%rowtype;
begin
  select * into v_club from public.club_hub_clubs where id = p_club_id for update;
  if not found or v_club.disbanded_at is not null then
    raise exception 'CLUB_NOT_FOUND';
  end if;

  if exists (
    select 1
    from public.club_hub_members
    where profile_id = p_profile_id
  ) then
    if exists (
      select 1
      from public.club_hub_clubs
      where leader_profile_id = p_profile_id
        and disbanded_at is null
    ) then
      raise exception 'ALREADY_LEADS_CLUB';
    end if;
    raise exception 'ALREADY_IN_CLUB';
  end if;

  begin
    insert into public.club_hub_members (club_id, profile_id, role)
    values (p_club_id, p_profile_id, 'member')
    returning * into v_member;
  exception when unique_violation then
    if exists (
      select 1
      from public.club_hub_clubs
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

revoke all on function public.club_hub_create(uuid, text, text, text, text, text)
  from public, anon, authenticated;
revoke all on function public.club_hub_join(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.club_hub_create(uuid, text, text, text, text, text)
  to service_role;
grant execute on function public.club_hub_join(uuid, uuid)
  to service_role;
