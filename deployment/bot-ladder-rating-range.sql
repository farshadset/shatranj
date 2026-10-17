-- ###########################################################################
-- Widening the bot strength range to the whole ladder.
--
-- The column was constrained to 1100-1900 because that was the only band the
-- bot had: Maia's five levels, inside the band the model was trained on. The
-- constraint was doing a real job there — the value is fed to the model as an
-- input, and an out-of-band number is a silently broken bot.
--
-- The ladder now runs from 300 to 3800 and picks one of three engines per rung,
-- so 1100-1900 is no longer the extent of what can be stored:
--
--   300-1000   the scripted heuristic, which was never given to the model
--   1100-1900  Maia, unchanged
--   2000-3800  Stockfish, run on the server with UCI_LimitStrength set to the
--              rung
--
-- So the check is replaced by the ladder's own range. It stays a check rather
-- than becoming a foreign key to a table of rungs: the value has to be readable
-- by a query that joins nothing, which is what the room snapshot does.
--
-- The bounds are the ladder's first and last rung and nothing else. A tighter
-- constraint would be a second place to update every time a rung is added, and
-- the one thing this must not be is a value the ladder can hold but the column
-- refuses.
--
-- Nothing here deletes or rewrites existing game data. Rows written under the
-- old constraint keep their 1100-1900 values, which are still on the ladder and
-- still played by Maia.
-- ###########################################################################

alter table public.games
  drop constraint if exists games_bot_rating_range;

alter table public.games
  add constraint games_bot_rating_range
  check (bot_rating is null or (bot_rating >= 300 and bot_rating <= 3800));