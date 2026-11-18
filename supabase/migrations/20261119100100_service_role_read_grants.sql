-- The same missing-grant problem as admin_passkeys, on the tables the admin panel reads
-- with the service role. These tables were created by older migrations that relied on
-- RLS alone; the service role bypasses RLS but still needs the table privilege, so the
-- reads came back "permission denied" and the panel degraded to zeros or an error card.
--
-- SELECT is all the panel needs here: writes to the puzzle tables go through the
-- SECURITY DEFINER RPCs, which carry their own grants.
grant select on table
  public.feature_usage,
  public.game_first_move,
  public.guest_ratings,
  public.puzzle_attempts,
  public.puzzle_player_stats,
  public.puzzle_progress,
  public.puzzle_ratings,
  public.puzzle_seen,
  public.puzzles
to service_role;

revoke all on table
  public.feature_usage,
  public.game_first_move,
  public.guest_ratings,
  public.puzzle_attempts,
  public.puzzle_player_stats,
  public.puzzle_progress,
  public.puzzle_ratings,
  public.puzzle_seen,
  public.puzzles
from anon, authenticated;

notify pgrst, 'reload schema';
