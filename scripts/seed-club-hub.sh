#!/usr/bin/env bash
# Seed a few visible clubs and players in the local club hub.
#
# Local only, on purpose: these are sample rows for checking the club hub UI, and
# they must never land in the hosted project. The rows are ordinary club_hub_* data
# created through the same RPCs the app uses, so the hub's real constraints
# (one club per profile, leader row, rating average) apply while seeding.
#
# Idempotent: re-running refreshes the sample ratings and adds any missing clubs
# or memberships without touching other profiles or clubs.
set -euo pipefail

cd "$(dirname "$0")/.."

ENV_FILE=.env.local
[ -r "$ENV_FILE" ] || { echo "missing $ENV_FILE" >&2; exit 1; }

env_value() {
  sed -n "s/^$1=//p" "$ENV_FILE" | head -1 | tr -d '"'
}

SUPABASE_URL="$(env_value SUPABASE_URL)"
SUPABASE_DB_URL="$(env_value SUPABASE_DB_URL)"
[ -n "$SUPABASE_URL" ] || { echo "SUPABASE_URL missing from $ENV_FILE" >&2; exit 1; }
[ -n "$SUPABASE_DB_URL" ] || { echo "SUPABASE_DB_URL missing from $ENV_FILE" >&2; exit 1; }

api_host="${SUPABASE_URL#*://}"
api_host="${api_host%%/*}"
case "$api_host" in
  127.0.0.1|127.0.0.1:*|localhost|localhost:*|\[::1\]|\[::1\]:*) ;;
  *)
    echo "refusing to seed: SUPABASE_URL is $SUPABASE_URL, not the local stack." >&2
    echo "run 'npm run db:local:on' first; seed data must not reach the hosted project." >&2
    exit 1
    ;;
esac

db_host="${SUPABASE_DB_URL#*://}"
db_host="${db_host##*@}"
db_host="${db_host%%/*}"
db_host="${db_host%%:*}"
case "$db_host" in
  127.0.0.1|localhost|::1|\[::1\]) ;;
  *)
    echo "refusing to seed: SUPABASE_DB_URL points at $db_host, not the local database." >&2
    exit 1
    ;;
esac

psql "$SUPABASE_DB_URL" -X -v ON_ERROR_STOP=1 -q -1 -f - <<'SQL'
insert into public.profiles (username, normalized_username, rating, games_played)
values
  ('clubtest_arash',  'clubtest_arash',  1820, 48),
  ('clubtest_sara',   'clubtest_sara',   1660, 37),
  ('clubtest_nima',   'clubtest_nima',   1520, 29),
  ('clubtest_parisa', 'clubtest_parisa', 1410, 22),
  ('clubtest_reza',   'clubtest_reza',   1330, 18),
  ('clubtest_maryam', 'clubtest_maryam', 1270, 14),
  ('clubtest_behnam', 'clubtest_behnam', 1190, 9),
  ('clubtest_elnaz',  'clubtest_elnaz',  1100, 6)
on conflict (normalized_username) do update
  set username = excluded.username,
      rating = excluded.rating,
      games_played = excluded.games_played;

do $$
declare
  sample record;
  leader_id uuid;
  member_id uuid;
  member_name text;
  club_id uuid;
begin
  for sample in
    select *
    from (values
      ('شاهین', 'BOLT', 'کلاب دوستانه شطرنج سریع', 'bolt', 'clubtest_arash',
        array['clubtest_parisa', 'clubtest_reza']),
      ('ستاره', 'STAR', 'تمرین تاکتیک و پایان‌بازی', 'star', 'clubtest_sara',
        array['clubtest_nima', 'clubtest_maryam']),
      ('اژدها', 'DRGN', 'کلاب بازی‌های کلاسیک و آموزشی', 'dragon', 'clubtest_behnam',
        array['clubtest_elnaz'])
    ) as samples(name, tag, description, emblem, leader_username, member_usernames)
  loop
    select id into leader_id
    from public.profiles
    where normalized_username = sample.leader_username;

    if leader_id is null then
      raise exception 'seed profile % is missing', sample.leader_username;
    end if;

    select id into club_id
    from public.club_hub_clubs
    where normalized_name = lower(sample.name);

    if club_id is null then
      perform public.club_hub_create(
        leader_id,
        sample.leader_username,
        sample.name,
        sample.tag,
        sample.description,
        sample.emblem
      );
      select id into club_id
      from public.club_hub_clubs
      where normalized_name = lower(sample.name);
    end if;

    foreach member_name in array sample.member_usernames loop
      select id into member_id
      from public.profiles
      where normalized_username = member_name;

      if member_id is null then
        raise exception 'seed profile % is missing', member_name;
      end if;

      if not exists (
        select 1 from public.club_hub_members where profile_id = member_id
      ) then
        perform public.club_hub_join(club_id, member_id);
      end if;
    end loop;
  end loop;
end
$$;
SQL

psql "$SUPABASE_DB_URL" -X -P pager=off -c "
select c.name, c.tag, c.emblem, c.description,
       p.username as leader,
       count(m.id) as members,
       round(avg(mp.rating)) as avg_rating
from public.club_hub_clubs c
join public.profiles p on p.id = c.leader_profile_id
left join public.club_hub_members m on m.club_id = c.id
left join public.profiles mp on mp.id = m.profile_id
where c.normalized_name in (lower('شاهین'), lower('ستاره'), lower('اژدها'))
  and c.disbanded_at is null
group by c.id, p.username
order by c.created_at;"
