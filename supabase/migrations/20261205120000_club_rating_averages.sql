-- A club's rating is the average of its members' ratings.
--
-- `clubs.rating` starts at 1000 and used to move only with war deltas, so a fresh
-- one-member club showed 1000 while its member was rated 1200. Reads now take the
-- average from this view, and war seeding uses the same number, so the group a club
-- lands in matches the rating on its card. The column stays for the war history but
-- is no longer the source of the club rating.

create or replace view public.club_rating_averages as
select
  c.id as club_id,
  coalesce(round(avg(p.rating)), 1000)::integer as rating
from public.clubs c
left join public.club_members m on m.club_id = c.id
left join public.profiles p on p.id = m.profile_id
where c.disbanded_at is null
group by c.id;

revoke all on public.club_rating_averages from anon, authenticated;
grant select on public.club_rating_averages to service_role;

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
    select c.id, c.name, coalesce(r.rating, c.rating) as rating
    from public.clubs c
    join public.club_war_settings s on s.club_id = c.id
    left join public.club_rating_averages r on r.club_id = c.id
    where s.enabled and c.disbanded_at is null
    order by coalesce(r.rating, c.rating) desc, c.created_at asc, c.id asc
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
