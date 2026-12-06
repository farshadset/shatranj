-- One read-only target for the visitor load test. The profile has rating
-- history in all four categories so /api/profile/rating does its real work
-- (category RPC + history RPC + views RPC) instead of answering an empty row.
--
-- Safe to run repeatedly: every write below upserts on a key.

insert into public.profiles (
  username,
  normalized_username,
  rating,
  games_played,
  rating_key,
  created_at
)
values (
  'loadtest_target',
  'loadtest_target',
  1725,
  420,
  'loadtest-target-rating-key',
  timestamptz '2026-01-01 12:00:00+00'
)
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
values
  ('u:loadtest-target-rating-key', 'bullet', 1810, 180, now()),
  ('u:loadtest-target-rating-key', 'blitz', 1760, 140, now()),
  ('u:loadtest-target-rating-key', 'rapid', 1710, 80, now()),
  ('u:loadtest-target-rating-key', 'daily', 1680, 20, now())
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
  'u:loadtest-target-rating-key',
  series.category,
  series.base_rating + ((day_number * series.step) % 61) - 30,
  'loadtest-' || series.category || '-' || day_number,
  timestamptz '2026-12-01 12:00:00+00' - (day_number || ' days')::interval
from (
  values
    ('bullet', 1810, 2),
    ('blitz', 1760, 1),
    ('rapid', 1710, 1),
    ('daily', 1680, 1)
) as series(category, base_rating, step)
cross join generate_series(1, 45) as day_number
on conflict (player_key, category, recorded_at) do nothing;
