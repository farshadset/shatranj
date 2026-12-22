-- A hub club's leader can edit its name, tag, description and emblem.
--
-- The web form derives the tag from the emblem, as create does, but the function
-- validates all four fields itself so another caller cannot bypass the limits. The
-- club row is locked before the leader check so a concurrent rename cannot race the
-- unique normalized_name index.

create or replace function public.club_hub_update(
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
    update public.club_hub_clubs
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

revoke all on function public.club_hub_update(uuid, uuid, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.club_hub_update(uuid, uuid, text, text, text, text)
  to service_role;
