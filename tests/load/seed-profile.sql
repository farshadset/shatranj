-- Read-only targets for the visitor load test. Every profile has rating history
-- in all four categories so /api/profile/rating does its real work (category
-- RPC + history RPC + views RPC) instead of answering an empty row.
--
-- 24 profiles, not one: with a single target every request hits the same heap
-- tuple and the same warm cache, which is the most optimistic case Postgres can
-- offer. The visitor picks one at random per iteration.
--
-- Safe to run repeatedly: every write below upserts on a key.
--
-- Profile 1 keeps the original name/key so old reports and scripts still find it.

insert into public.profiles (
  username,
  normalized_username,
  rating,
  games_played,
  rating_key,
  created_at
)
select
  case when series.i = 1 then 'loadtest_target' else 'loadtest_target_' || series.i end,
  case when series.i = 1 then 'loadtest_target' else 'loadtest_target_' || series.i end,
  1400 + ((series.i * 37) % 400),
  100 + ((series.i * 53) % 300),
  case
    when series.i = 1 then 'loadtest-target-rating-key'
    else 'loadtest-target-rating-key-' || series.i
  end,
  timestamptz '2026-01-01 12:00:00+00' + (series.i || ' minutes')::interval
from generate_series(1, 24) as series(i)
on conflict (normalized_username) do update
set
  username = excluded.username,
  rating = excluded.rating,
  games_played = excluded.games_played,
  rating_key = excluded.rating_key;

insert into public.player_category_ratings (
  player_key,
  category,
  rating,
  games_played,
  updated_at
)
select
  'u:' || profile.rating_key,
  category.name,
  profile.base_rating + category.rating_offset,
  category.games + ((profile.i * 17) % 120),
  now()
from (
  select
    series.i,
    case
      when series.i = 1 then 'loadtest-target-rating-key'
      else 'loadtest-target-rating-key-' || series.i
    end as rating_key,
    1400 + ((series.i * 37) % 400) as base_rating
  from generate_series(1, 24) as series(i)
) as profile
cross join (
  values
    ('bullet', 85, 180),
    ('blitz', 35, 140),
    ('rapid', -5, 80),
    ('daily', -45, 20)
) as category(name, rating_offset, games)
on conflict (player_key, category) do update
set
  rating = excluded.rating,
  games_played = excluded.games_played,
  updated_at = excluded.updated_at;

insert into public.player_category_rating_history (
  player_key,
  category,
  rating,
  room_id,
  recorded_at
)
select
  'u:' || profile_key,
  history.category,
  profile.base_rating + history.rating_offset + ((day_number * history.step + profile.seed) % 61) - 30,
  'loadtest-' || profile_key || '-' || history.category || '-' || day_number,
  timestamptz '2026-12-01 12:00:00+00' - (day_number || ' days')::interval
from (
  select
    series.i,
    case
      when series.i = 1 then 'loadtest-target-rating-key'
      else 'loadtest-target-rating-key-' || series.i
    end as profile_key,
    1400 + ((series.i * 37) % 400) as base_rating,
    series.i * 11 as seed
  from generate_series(1, 24) as series(i)
) as profile
cross join (
  values
    ('bullet', 85, 2),
    ('blitz', 35, 1),
    ('rapid', -5, 1),
    ('daily', -45, 1)
) as history(category, rating_offset, step)
cross join generate_series(1, 45) as day_number
on conflict (player_key, category, recorded_at) do nothing;
