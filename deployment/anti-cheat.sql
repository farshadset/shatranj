-- ###########################################################################
-- Anti-cheat: per-player strength baselines, per-game analyses, and player
-- reports.
--
-- The design is driven by one constraint: a single game must never be able to
-- convict a player. Barnes & Hernandez-Castro ("On the limits of engine analysis
-- for cheating detection", 2015) showed that comparing one game against an
-- engine yields a high false-positive rate and is not authoritative on its own.
-- So nothing here records a verdict as fact. Every table stores measurements,
-- and the decision of whether to warn is made from a player's own history
-- rather than from one game.
--
-- Row level security is enabled with no policies, matching the rest of this
-- schema: the server reaches these tables with the service role key only.
-- ###########################################################################

-- -----------------------------------------------------------------------
-- games.start_fen
--
-- games.fen is the *current* position and is overwritten by every move, so
-- once a game ends it no longer tells us where the game began. Replaying a
-- game to reach the position of each ply therefore needs the starting
-- position, and games.pgn cannot be trusted for it: chess.js writes an
-- incremental PGN whose FEN header is the position at the start of the
-- movetext, not at the start of the game (a game whose only recorded move is
-- 1...e5 stores the FEN for Black to move after 1.e4).
--
-- New games record their real start position. Existing rows are backfilled
-- with the standard starting position, which is what create_game was always
-- called with, so old games replay correctly.
-- -----------------------------------------------------------------------
alter table public.games
  add column if not exists start_fen text;

update public.games
   set start_fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
 where start_fen is null;

alter table public.games
  alter column start_fen set default 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  alter column start_fen set not null;

create or replace function public.create_game(
  p_room_id text,
  p_fen text,
  p_time_control_ms integer,
  p_increment_ms integer,
  p_status text default 'waiting'::text,
  p_white_player jsonb default null::jsonb,
  p_black_player jsonb default null::jsonb,
  p_white_player_id text default null::text,
  p_black_player_id text default null::text,
  p_matchmaking_open boolean default false,
  p_start_fen text default null::text,
  p_opponent_is_bot boolean default false
) returns games
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_game public.games;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_room_id, 0));

  insert into public.games (
    room_id, status, fen, time_control_ms, increment_ms,
    white_time_ms, black_time_ms,
    white_player, black_player, white_player_id, black_player_id,
    active_since, matchmaking_open, start_fen, opponent_is_bot
  )
  values (
    p_room_id, p_status, p_fen, p_time_control_ms, p_increment_ms,
    p_time_control_ms, p_time_control_ms,
    p_white_player, p_black_player, p_white_player_id, p_black_player_id,
    case when p_status = 'active' then now() else null end,
    coalesce(p_matchmaking_open, false),
    coalesce(p_start_fen, p_fen),
    coalesce(p_opponent_is_bot, false)
  )
  on conflict (room_id) do update
    set updated_at = now(),
        -- Also refreshed here: create_game is re-run for rematches, and a room
        -- that was open must not silently stay open if it is recreated private.
        matchmaking_open = coalesce(excluded.matchmaking_open, false)
  returning * into v_game;

  return v_game;
end;
$$;

-- -----------------------------------------------------------------------
-- player_strength_profiles
--
-- This table is the answer to the circularity problem. Measuring how well a
-- player plays and comparing that to a rating they chose themselves does not
-- work: a cheater's average move quality is inflated by the moves they took
-- from the engine, so the average says they are strong and nothing is
-- flagged, while a player who genuinely improved offline is flagged for the
-- same reason from the other direction.
--
-- So a player's true level is estimated from the *lower mode* of their own
-- distribution of per-ply ratings rather than from its mean. A cheater is
-- documented to keep the number of engine-assisted moves low precisely
-- because detection keys off many suspiciously good moves (Keren, IEEE CoG
-- 2026, arXiv:2601.05386), which means the bulk of their moves still play at
-- their real level. The lower mode reads that bulk; the upper tail is the
-- evidence.
--
-- player_key is the same identity readRating uses, so guests and registered
-- players are both addressable.
-- -----------------------------------------------------------------------
create table if not exists public.player_strength_profiles (
  player_key text primary key,

  -- The player's own estimate, from the lower mode of their per-ply ratings.
  -- Null until there is enough data to mean anything: a baseline fitted to two
  -- games is noise, and comparing against noise produces false accusations.
  baseline_elo integer,
  baseline_samples integer not null default 0,
  baseline_updated_at timestamptz,

  -- Wider of the two spread estimates, kept so a single huge game cannot drag
  -- the baseline as far as a consistent one.
  baseline_mad real not null default 0,

  -- Games split by whether this player showed a tail, so the count is a
  -- running tally rather than something recomputed from scratch each time.
  clean_plays integer not null default 0,
  flagged_plays integer not null default 0,
  reports_received integer not null default 0,

  -- Rate limit for warnings. Set when a warning is issued and checked before
  -- the next one, so a detector cannot spam a single account with notices.
  last_warned_at timestamptz,
  warnings_issued integer not null default 0,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.player_strength_profiles enable row level security;

create index if not exists player_strength_profiles_flagged_idx
  on public.player_strength_profiles (flagged_plays)
  where flagged_plays > 0;

-- -----------------------------------------------------------------------
-- game_strength_analyses
--
-- One row per analysed game, holding the measurements behind the score. Kept
-- even when a game looks clean: the clean games are the reference
-- distribution, and discarding them would leave nothing to calibrate against
-- later. analyzer_version is recorded because the scoring constants are
-- calibrated, and a calibration is meaningless without the version that
-- produced it.
-- -----------------------------------------------------------------------
create table if not exists public.game_strength_analyses (
  room_id text primary key references public.games(room_id) on delete cascade,

  white_key text,
  black_key text,

  -- Lower mode and spread of each side's per-ply ratings.
  white_p25_elo integer,
  white_p50_elo integer,
  black_p25_elo integer,
  black_p50_elo integer,

  -- How far this side's *best* moves sit above its own lower mode. This is the
  -- signal that separates "played above their level" from "is good", and it
  -- is deliberately measured against the player rather than a fixed rating.
  white_tail_gap integer,
  black_tail_gap integer,

  -- Timing evidence. think_cv is the coefficient of variation of think time:
  -- humans are irregular, and so is everyone copying from an engine. It is the
  -- cheapest signal here because it needs no engine at all.
  white_think_cv real,
  black_think_cv real,
  -- Think time on forced moves, where only one legal move existed. A human
  -- plays these almost instantly; someone copying an engine still pauses.
  white_forced_move_ms real,
  black_forced_move_ms real,
  -- Think time on positions with real branching, the opposite comparison.
  white_branching_move_ms real,
  black_branching_move_ms real,

  -- Share of moves equal to the engine's first choice. Roughly 40-50% for a
  -- club player and 95%+ for an engine-assisted one, but it is only meaningful
  -- alongside the rating gap, so both are stored.
  white_top_move_rate real,
  black_top_move_rate real,
  white_mean_cp_loss real,
  black_mean_cp_loss real,

  -- 0..100 suspicion, and what it was built from.
  white_score real,
  black_score real,
  verdict text not null default 'clean' check (verdict in ('clean', 'watch', 'flagged')),

  -- Full per-move detail for a human reviewing a report.
  detail jsonb not null default '{}'::jsonb,
  analyzer_version text not null,
  analyzed_at timestamptz not null default now()
);

alter table public.game_strength_analyses enable row level security;

create index if not exists game_strength_analyses_verdict_idx
  on public.game_strength_analyses (verdict)
  where verdict <> 'clean';

-- -----------------------------------------------------------------------
-- cheat_reports
--
-- One report per player per game. A report is not proof and never changes a
-- verdict by itself; it is a third independent signal, which is the only
-- thing that can corroborate the two automated ones. The unique constraint is
-- what stops a bored player from inflating the count.
-- -----------------------------------------------------------------------
create table if not exists public.cheat_reports (
  id bigint generated always as identity primary key,
  room_id text not null references public.games(room_id) on delete cascade,
  reporter_key text not null,
  reported_key text not null,
  reason text,
  created_at timestamptz not null default now(),
  unique (room_id, reporter_key)
);

alter table public.cheat_reports enable row level security;

create index if not exists cheat_reports_reported_idx
  on public.cheat_reports (reported_key, created_at desc);

-- -----------------------------------------------------------------------
-- game_analysis_queue
--
-- Analysis must never sit in the request path. finish_game commits the result
-- and the winner is told immediately; engine analysis of a full game takes
-- seconds and belongs on a background worker. On the pm2/deployment setup that
-- worker is an in-process queue drained by the Node server, which is why
-- nothing waits on this table. A row also acts as the durable record of a
-- pending job, so a restart mid-analysis loses nothing.
-- -----------------------------------------------------------------------
create table if not exists public.game_analysis_queue (
  room_id text primary key references public.games(room_id) on delete cascade,
  enqueued_at timestamptz not null default now(),
  attempts integer not null default 0,
  last_error text
);

alter table public.game_analysis_queue enable row level security;

-- A partial index on the rows a worker still has to claim. Without the
-- predicate the index grows with every finished game forever.
create index if not exists game_analysis_queue_pending_idx
  on public.game_analysis_queue (enqueued_at)
  where attempts < 5;

-- -----------------------------------------------------------------------
-- Settings
--
-- The thresholds are deliberately armed=false. There are 17 decided games in
-- this database, and a score fitted to 17 games is not a calibration. The
-- pipeline measures and stores everything from the first deployment onward;
-- issuing warnings is a separate, deliberate switch that stays off until the
-- clean-game reference distribution is large enough to justify it.
-- -----------------------------------------------------------------------
create table if not exists public.anti_cheat_settings (
  id boolean primary key default true check (id),
  armed boolean not null default false,

  -- Independent signals that must agree before anything is said to a player.
  min_agreeing_signals integer not null default 3,
  min_games_flagged integer not null default 5,
  min_baseline_samples integer not null default 5,

  -- How long to wait between warnings to the same account.
  warning_cooldown_days integer not null default 30,

  -- Games shorter than this are not judged: too few moves means a wide spread
  -- and no way to separate a tail from noise.
  min_plies integer not null default 16,
  -- Opening plies are played from theory, by everyone, fast.
  skip_opening_plies integer not null default 8,

  -- Depth the engine runs at. Kept low deliberately: the question being asked
  -- is "is this move better than a strong human finds it", which saturates
  -- early, and every ply is a cost paid by the background worker.
  engine_depth integer not null default 8,

  updated_at timestamptz not null default now()
);

insert into public.anti_cheat_settings (id) values (true)
on conflict (id) do nothing;

alter table public.anti_cheat_settings enable row level security;