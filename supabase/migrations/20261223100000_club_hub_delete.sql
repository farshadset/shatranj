-- A hub club's leader can delete the club. Leaving a club has no history on the hub,
-- so this removes the row and its memberships cascade; the name and members become
-- free immediately instead of keeping a disbanded row that blocks both.

create or replace function public.club_hub_delete(
  p_club_id uuid,
  p_profile_id uuid
)
returns jsonb
language plpgsql
as $$
declare
  v_club public.club_hub_clubs%rowtype;
begin
  select * into v_club
  from public.club_hub_clubs
  where id = p_club_id
  for update;

  if not found or v_club.disbanded_at is not null then
    raise exception 'CLUB_NOT_FOUND';
  end if;
  if v_club.leader_profile_id <> p_profile_id then
    raise exception 'NOT_LEADER';
  end if;

  delete from public.club_hub_clubs where id = p_club_id;

  return jsonb_build_object('deleted', to_jsonb(v_club));
end;
$$;

revoke all on function public.club_hub_delete(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.club_hub_delete(uuid, uuid)
  to service_role;
