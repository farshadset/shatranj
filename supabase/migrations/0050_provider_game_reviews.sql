-- The review of a provider game, kept so it is computed once — the same reason the
-- room's own review is kept.
--
-- A game the reader reaches through their history — a lichess or chess.com game — has
-- no row in `games`: we keep the address of the record, not a copy of the game. This
-- table is keyed by a review key that room ids cannot spell (`game2:<source>:<id>`),
-- so the review served on the second visit is the one computed on the first, exactly
-- as `game_reviews` does for games of ours.
--
-- The columns and the identities are the same as `game_reviews`: depth and version with
-- the payload, computed_at with the row. It is a separate table and not a widening of
-- that one because `game_reviews` is keyed by a foreign key to `games` — a constraint
-- worth keeping, since it makes a stale review die with its game. A provider review has
-- no row to hang on, so holding those keys means holding no constraint at all.

create table if not exists public.provider_game_reviews (
  room_id text primary key,
  payload jsonb not null,
  engine_depth integer not null,
  review_version text not null,
  computed_at timestamp with time zone not null default now()
);

comment on table public.provider_game_reviews is
  'Cached move-by-move reviews of provider (lichess, chess.com) games, keyed by review key. No foreign key: the reviewed game is a record held elsewhere.';

alter table public.provider_game_reviews enable row level security;

-- Same reasoning as `game_reviews`: only the service role reaches this table, and a
-- table created outside the platform's own migration account is born without the DML
-- grants the platform's tables carry.
grant all on public.provider_game_reviews to service_role;
