-- How many draw offers each seat has had refused in this game.
--
-- Declines count against the sender (three and the button is done), so the
-- counter has to live beside the board rather than inside `draw_offer`: the
-- offer column is cleared on exactly the event a counter exists to record,
-- both by the decline itself and by any move a standing offer stands in front
-- of.
alter table if not exists public.games
  add column if not exists draw_declines jsonb not null default '{"white": 0, "black": 0}'::jsonb;
