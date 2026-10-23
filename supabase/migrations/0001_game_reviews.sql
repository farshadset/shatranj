-- The move-by-move review of a finished game, kept so it is computed once.
--
-- A review costs a full engine pass over the game, which is seconds of work: about
-- seventeen seconds for a fifty-three ply game at depth 12 on the measured hardware.
-- Held in process memory that cost was paid again by the next request, by every other
-- instance, and by the next deploy, because a finished game cannot change and the
-- answer cannot either. Storing it makes the second visit free.
--
-- This is deliberately a table of its own rather than a column on
-- game_strength_analyses. That table is the anti-cheat's record of a game, and a row in
-- it is read as a verdict: its verdict column decides whether a player counts towards
-- rating and whether a warning is warranted. Writing one from the analysis page would
-- mean inventing a 'clean' verdict for a game the anti-cheat had not looked at yet,
-- which is exactly the sort of quiet interference between the two that this table
-- exists to avoid. The review is a different artefact for a different reader, with its
-- own lifetime, so it gets its own home.
--
-- The engine depth and the review version are stored with the payload so that changing
-- either of them stops the old rows being served, rather than leaving every cached
-- review silently describing what the analyser used to say.

create table if not exists public.game_reviews (
  room_id text primary key references public.games(room_id) on delete cascade,
  payload jsonb not null,
  engine_depth integer not null,
  review_version text not null,
  computed_at timestamp with time zone not null default now()
);

comment on table public.game_reviews is
  'Cached move-by-move reviews of finished games, keyed by room. Not an anti-cheat record.';

-- Only ever reached with the service role, which bypasses row access control. The
-- policies are deliberately absent rather than permissive: a review names both players
-- and scores how well each of them moved, so there is no reading of it that a player
-- should be able to do for somebody else's game.
alter table public.game_reviews enable row level security;

-- The code reaches this table only through the service role, whose grants do not come
-- free when the table is created by anything other than the platform's own migration
-- account: a table created by hand is born without the DML grants, and the first write
-- fails with a permission error that reads as a missing table. These are the grants
-- every Supabase-managed public table carries.
grant all on public.game_reviews to service_role;
