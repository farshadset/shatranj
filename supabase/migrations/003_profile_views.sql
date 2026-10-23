-- 003_profile_views.sql
-- Profile views: how many times other users have looked at a player's profile.
--
-- One row per (profile, viewer, day): the same user poking the profile ten times
-- in an afternoon is one view, tomorrow is a new one. The day is derived from
-- the timestamp so the drawing-right ("a view is a day-view") lives in the
-- primary key rather than in caller discipline.

create table if not exists profile_views (
  profile_key text not null,
  viewer_key text not null,
  viewed_at timestamptz not null default now(),
  view_day date generated always as ((viewed_at at time zone 'UTC')::date) stored,
  primary key (profile_key, viewer_key, view_day)
);

create index if not exists profile_views_profile_idx on profile_views (profile_key);

create or replace function record_profile_view(p_profile_key text, p_viewer_key text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into profile_views (profile_key, viewer_key)
  values (p_profile_key, p_viewer_key)
  on conflict (profile_key, viewer_key, view_day) do nothing;
end;
$$;

create or replace function get_profile_views(p_player_key text)
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select count(*) from profile_views where profile_key = p_player_key;
$$;

revoke all on table profile_views from anon, authenticated;
revoke all on function record_profile_view(text, text) from public, anon, authenticated;

grant select on table profile_views to service_role;
grant execute on function record_profile_view(text, text) to service_role;
grant execute on function get_profile_views(text) to service_role, anon, authenticated;
