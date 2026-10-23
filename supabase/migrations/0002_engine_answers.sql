-- The engine's answer for a single position, kept so it is asked once.
--
-- Pressing the key on the analysis page asks the engine what it would play in the
-- position the reader is standing in, and then asks again for the position that answer
-- produces, up to ten moves. Each of those is a search of seconds, and a reader who
-- presses the key, turns it off and presses it again should not pay for the same
-- searches twice — the answers do not change, because the positions do not.
--
-- The key is the position and not the game, because a position is what the engine was
-- asked about: the same position reached by two different games has the same answer,
-- and the continuation of an answer is not a position any game of ours ever reached.
--
-- The alternatives the engine considered are stored with the answer. A reader who asks
-- what the engine would play is asking for the next best things as well as the best
-- thing, and the answer to that is the same search, so keeping the whole list costs
-- nothing extra and keeps the list as fresh as the move.
--
-- The depth and the engine build are stored with the answer so that changing either
-- stops the old rows being served, rather than leaving a cached answer describing what
-- the engine used to say at a strength it no longer says it at.

create table if not exists public.engine_answers (
  position_key text primary key,
  fen text not null,
  san text not null,
  uci text not null,
  cp integer not null,
  top_moves jsonb not null default '[]'::jsonb,
  engine_depth integer not null,
  engine_variant text not null,
  answer_version text not null default 'answer-v3',
  computed_at timestamp with time zone not null default now()
);

-- The column is added separately as well as in the definition, because a database that
-- already has the table from an earlier run of this migration does not get the new
-- column from a redefinition.
alter table public.engine_answers
  add column if not exists top_moves jsonb not null default '[]'::jsonb;

-- The version of the answer's own shape. A row written before the alternatives were
-- kept describes the engine's best move and nothing else, and serving it to a reader
-- who is asking for the next best things as well would be answering a smaller question
-- than the one that was asked.
-- The column is added nullable, the rows that predate it are marked as the shape they
-- actually are, and only then is it made required: a column added with a default
-- would stamp the new version onto every old row and leave them all looking current.
alter table public.engine_answers
  add column if not exists answer_version text;

update public.engine_answers
  set answer_version = 'answer-v1'
  where answer_version is null;

alter table public.engine_answers
  alter column answer_version set default 'answer-v3';

alter table public.engine_answers
  alter column answer_version set not null;

comment on table public.engine_answers is
  'Cached engine answers per position: what Stockfish plays, and at what depth and build.';

-- Only ever reached with the service role, which bypasses row access control. The
-- policies are deliberately absent rather than permissive: a position is a position
-- from a game somebody played, and there is no reading of this table that should be
-- available for somebody else's game.
alter table public.engine_answers enable row level security;

-- As on game_reviews: the service role's grants are claimed here rather than relied on
-- from the platform's default privileges, because the table has to be born reachable.
grant all on public.engine_answers to service_role;
