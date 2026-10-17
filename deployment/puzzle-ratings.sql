-- ============================================================================
-- Puzzle ratings and puzzle selection state
--
-- Deliberately a second, separate rating system from elo-ratings.sql:
--
--   profiles.rating / guest_ratings.rating   how well you PLAY
--   puzzle_ratings.rating                     how well you SOLVE puzzles
--
-- Lichess keeps these in separate "perfs" and Chess.com documents its Puzzle
-- rating as its own number, because tactical vision and playing strength are
-- different skills. Merging them would let a strong player's game rating drag
-- their puzzle rating around without a single puzzle being solved. Nothing in
-- this file reads or writes the online rating columns.
--
-- The arithmetic is Glicko-2, matching src/lib/chess/puzzle-glicko.ts, which is
-- pure and side-effect free. tests/e2e/puzzle-glicko-sql-parity.spec.ts proves
-- this SQL and that module produce identical ratings.
--
-- An attempt is treated as a rated game between the solver and the puzzle, as
-- Lichess does (modules/puzzle/src/main/PuzzleFinisher.scala): a solve is a win,
-- a failure is a loss, and the puzzle's own rating and rating deviation are the
-- opponent's. Only the FIRST attempt on a given puzzle moves the rating, so
-- replaying an easy puzzle cannot farm points.
--
-- Nothing here deletes existing data. The `puzzles`, `puzzle_progress`,
-- `puzzle_attempts` and `puzzle_player_stats` tables left over from an earlier
-- schema are untouched and unused: they are keyed by profiles.id, which cannot
-- represent a guest, and puzzle_progress cascades from a `puzzles` table that was
-- never populated.
-- ============================================================================


-- ###########################################################################
-- 1. Storage
--
-- Both tables are keyed by the same player key the online rating uses:
-- "u:<rating_key>" for a signed-in account, "g:<client id>" for a guest browser.
-- One convention everywhere means one identity, and no migration later.
-- ###########################################################################

create table if not exists public.puzzle_ratings (
  player_key    text primary key,
  -- Lichess's puzzle starting point: 1500. The deviation is deliberately
  -- narrower than Lichess's 350 for a new account, because one puzzle is a
  -- thinner sample than one game and a 100-point jump from a single position
  -- reads as broken. See src/lib/chess/puzzle-glicko.ts for the reasoning.
  rating        integer not null default 1500,
  deviation     double precision not null default 150,
  volatility    double precision not null default 0.06,
  solved_count  integer not null default 0,
  attempt_count integer not null default 0,
  streak        integer not null default 0,
  best_streak   integer not null default 0,
  last_played_at timestamptz,
  updated_at    timestamptz not null default now()
);

alter table public.puzzle_ratings enable row level security;
-- Reachable only through the functions below, never directly via PostgREST.
revoke all on public.puzzle_ratings from anon, authenticated;

-- Which puzzles a player has already been shown. This is what stops a repeat
-- being served, and it is keyed by player rather than by profile so guests get
-- the same protection as accounts.
create table if not exists public.puzzle_seen (
  player_key    text not null,
  puzzle_id     text not null,
  solved        boolean not null default false,
  attempts      smallint not null default 1,
  hint_used     boolean not null default false,
  -- The puzzle's own rating, recorded at the time so the history still reads
  -- correctly after the catalogue is regenerated.
  puzzle_rating integer,
  rating_at_time integer,
  rating_delta  integer,
  solved_at     timestamptz,
  first_seen_at timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  primary key (player_key, puzzle_id)
);

create index if not exists puzzle_seen_player_idx
  on public.puzzle_seen (player_key);

alter table public.puzzle_seen enable row level security;
revoke all on public.puzzle_seen from anon, authenticated;


-- ###########################################################################
-- 2. Glicko-2
--
-- Kept bit-comparable to src/lib/chess/puzzle-glicko.ts: same constants, same
-- iteration, same rounding. Anything that differs here shows up as a different
-- integer rating, which the parity test asserts against.
-- ###########################################################################

-- The function the volatility iteration converges on, split out so it can be
-- called from the while loop without a nested function definition.
create or replace function public.puzzle_glicko_f(
  p_x double precision,
  p_delta double precision,
  p_phi double precision,
  p_a double precision,
  p_v double precision
)
returns double precision
language sql
immutable
set search_path to 'public'
as $$
  select
    (exp(p_x) * (p_delta * p_delta - p_phi * p_phi - p_v - exp(p_x)))
      / (2 * power(p_phi * p_phi + p_v + exp(p_x), 2))
    - (p_x - p_a) / (0.75 * 0.75);
$$;

revoke all on function public.puzzle_glicko_f(
  double precision, double precision, double precision, double precision, double precision
) from anon, authenticated;

-- One attempt against one puzzle, which Glicko-2 treats as a single-game rating
-- period. Kept as its own function so the parity test can call the arithmetic on
-- its own, without a player or a puzzle row.
create or replace function public.puzzle_glicko_update(
  p_rating      double precision,
  p_deviation   double precision,
  p_volatility  double precision,
  p_puzzle_rating     double precision,
  p_puzzle_deviation  double precision,
  p_score       double precision,
  p_idle_periods double precision default 0
)
returns table (rating integer, deviation double precision, volatility double precision, expected double precision)
language plpgsql
immutable
set search_path to 'public'
as $$
declare
  v_scale      constant double precision := 173.7178;
  v_tau        constant double precision := 0.75;
  v_mu         double precision := (p_rating - 1500) / v_scale;
  v_phi        double precision := greatest(p_deviation, 1) / v_scale;
  v_mu_j       double precision := (p_puzzle_rating - 1500) / v_scale;
  v_phi_j      double precision := greatest(p_puzzle_deviation, 1) / v_scale;
  v_g          double precision;
  v_e          double precision;
  v_v          double precision;
  v_delta      double precision;
  v_sigma      double precision;
  v_phi_star   double precision;
  v_phi_new    double precision;
  v_mu_new     double precision;
  -- Volatility solve
  v_a          double precision := ln(p_volatility * p_volatility);
  v_big_a      double precision := v_a;
  v_big_b      double precision;
  v_f_a        double precision;
  v_f_b        double precision;
  v_c          double precision;
  v_f_c        double precision;
  v_k          integer;
begin
  -- g collapses to 1 as the puzzle becomes well determined, which is what makes
  -- E the plain logistic curve for a mature puzzle.
  v_g := 1 / sqrt(1 + 3 * v_phi_j * v_phi_j / (pi() * pi()));
  v_e := 1 / (1 + exp(-v_g * (v_mu - v_mu_j)));
  -- Clamped away from 0 and 1 for the same reason as in the TypeScript: a huge
  -- rating gap underflows the logistic curve to exactly 1 in double precision,
  -- and v below would divide by zero.
  v_e := least(1 - 1e-9, greatest(1e-9, v_e));

  -- v is the information this one result carried. It peaks at an expected score
  -- of 0.5 and vanishes for a result nobody was surprised by, which is exactly
  -- when a rating should not move.
  v_v := 1 / (v_g * v_g * v_e * (1 - v_e));
  v_delta := v_v * v_g * (p_score - v_e);

  -- Glickman's step 5: the volatility itself, solved by the bisection-then-
  -- secant iteration. The starting bracket differs by which side of the
  -- discriminant the answer lands on.
  if v_delta * v_delta > v_phi * v_phi + v_v then
    v_big_b := ln(v_delta * v_delta - v_phi * v_phi - v_v);
  else
    v_k := 1;
    v_big_b := v_a - v_k * abs(v_tau);
    while (
      select public.puzzle_glicko_f(v_big_b, v_delta, v_phi, v_a, v_v)
    ) < 0 loop
      v_k := v_k + 1;
      v_big_b := v_a - v_k * abs(v_tau);
    end loop;
  end if;

  v_f_a := public.puzzle_glicko_f(v_big_a, v_delta, v_phi, v_a, v_v);
  v_f_b := public.puzzle_glicko_f(v_big_b, v_delta, v_phi, v_a, v_v);
  while abs(v_big_a - v_big_b) > 1e-6 loop
    v_c := v_big_a + ((v_big_a - v_big_b) * v_f_a) / (v_f_b - v_f_a);
    v_f_c := public.puzzle_glicko_f(v_c, v_delta, v_phi, v_a, v_v);
    if v_f_c * v_f_b < 0 then
      v_big_a := v_big_b;
      v_f_a := v_f_b;
    else
      v_f_a := v_f_a / 2;
    end if;
    v_big_b := v_c;
    v_f_b := v_f_c;
  end loop;
  v_sigma := least(0.1, greatest(0.01, exp(v_big_a / 2)));

  -- Steps 6 to 8: the deviation grows with idle time and shrinks by the
  -- information the attempt carried.
  v_phi_star := sqrt(v_phi * v_phi + v_sigma * v_sigma * (1 + greatest(p_idle_periods, 0)));
  v_phi_new := 1 / sqrt(1 / (v_phi_star * v_phi_star) + 1 / v_v);
  v_mu_new := v_mu + v_phi_new * v_phi_new * v_g * (p_score - v_e);

  return query
  select
    greatest(600, least(3000, round(1500 + v_scale * v_mu_new)::integer))::integer,
    least(350, greatest(50, round(v_scale * v_phi_new)::integer))::double precision,
    v_sigma,
    v_e;
end;
$$;

revoke all on function public.puzzle_glicko_update(
  double precision, double precision, double precision,
  double precision, double precision, double precision, double precision
) from anon, authenticated;

-- ###########################################################################
-- 3. Reading a player's puzzle rating
--
-- ###########################################################################

-- Normalises an identity to the form the tables are keyed by. Accepts
-- "u:<key>", "g:<id>" or a bare id, matching what the client sends and matching
-- get_rating in elo-ratings.sql. A bare id is a guest, which is the same
-- assumption apply_rated_result makes.
create or replace function public.puzzle_player_key(
  p_player_key text
)
returns text
language sql
immutable
set search_path to 'public'
as $$
  select case
    when p_player_key is null then null
    when p_player_key like 'u:%' or p_player_key like 'g:%' then p_player_key
    else 'g:' || p_player_key
  end;
$$;

revoke all on function public.puzzle_player_key(text) from anon, authenticated;

-- A player who has never solved a puzzle gets the Lichess starting point rather
-- than no row, so the client has one code path instead of two.
create or replace function public.get_puzzle_rating(
  p_player_key text
)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $$
  select jsonb_build_object(
    'rating', coalesce(s.rating, 1500),
    'deviation', coalesce(s.deviation, 150),
    'volatility', coalesce(s.volatility, 0.06),
    'solvedCount', coalesce(s.solved_count, 0),
    'attemptCount', coalesce(s.attempt_count, 0),
    'streak', coalesce(s.streak, 0),
    'bestStreak', coalesce(s.best_streak, 0),
    'lastPlayedAt', s.last_played_at,
    -- True while the number is still moving enough to be worth not trusting.
    'provisional', coalesce(s.deviation, 150) > 80
  )
  from (select 1) as _
  left join public.puzzle_ratings s
    on s.player_key = public.puzzle_player_key(p_player_key);
$$;

revoke all on function public.get_puzzle_rating(text) from anon, authenticated;

-- Every puzzle id this player has already been shown. The client uses it to keep
-- the catalogue from serving a repeat; the list is bounded by the catalogue
-- size, so this stays small.
create or replace function public.puzzle_seen_ids(
  p_player_key text
)
returns text[]
language sql
stable
security definer
set search_path to 'public'
as $$
  select coalesce(array_agg(puzzle_id), '{}'::text[])
  from public.puzzle_seen
  where player_key = public.puzzle_player_key(p_player_key);
$$;

revoke all on function public.puzzle_seen_ids(text) from anon, authenticated;


-- ###########################################################################
-- 4. Recording an attempt
--
-- The whole update is one transaction: the seen row, the attempt counters and
-- the rating move together or not at all.
--
-- The first attempt on a puzzle is the rated one. Later attempts are recorded so
-- the history stays honest, but they return applied = false and leave the rating
-- alone, which is what stops a solver from replaying the same 800-rated puzzle
-- for points.
--
-- A hint scores as a miss even when the puzzle is then solved, following
-- Chess.com's documented rule.
-- ###########################################################################
create or replace function public.apply_puzzle_result(
  p_player_key       text,
  p_puzzle_id        text,
  p_puzzle_rating    double precision,
  p_puzzle_deviation double precision,
  p_solved           boolean,
  p_hint_used        boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_key        text;
  v_stats      public.puzzle_ratings%rowtype;
  v_seen       public.puzzle_seen%rowtype;
  v_update     record;
  v_score      double precision;
  v_idle       double precision;
  v_rating_before integer;
  v_delta      integer;
  v_streak     integer;
  v_best_streak integer;
begin
  v_key := public.puzzle_player_key(p_player_key);
  if v_key is null or length(v_key) < 4 then
    raise exception 'INVALID_PLAYER_KEY';
  end if;

  insert into public.puzzle_ratings (player_key)
  values (v_key)
  on conflict (player_key) do nothing;

  select * into v_stats
  from public.puzzle_ratings
  where player_key = v_key
  for update;

  select * into v_seen
  from public.puzzle_seen
  where player_key = v_key and puzzle_id = p_puzzle_id;

  -- Already rated: record the attempt, change nothing else.
  if found then
    update public.puzzle_seen
       set attempts = least(attempts + 1, 32767),
           hint_used = hint_used or p_hint_used,
           solved = solved or p_solved,
           solved_at = case
             when p_solved and solved_at is null then now()
             else solved_at
           end,
           updated_at = now()
     where player_key = v_key and puzzle_id = p_puzzle_id;

    return jsonb_build_object(
      'applied', false,
      'reason', 'ALREADY_PLAYED',
      'rating', v_stats.rating,
      'deviation', v_stats.deviation,
      'delta', 0,
      'streak', v_stats.streak,
      'bestStreak', v_stats.best_streak,
      'solvedCount', v_stats.solved_count,
      'attemptCount', v_stats.attempt_count
    );
  end if;

  v_rating_before := v_stats.rating;
  v_score := case when p_solved and not p_hint_used then 1 else 0 end;

  -- Idle time as rating periods, so a solver returning after months is treated
  -- as less certain of their rating than one who just played.
  v_idle := case
    when v_stats.last_played_at is null then 0
    else least(30,
      greatest(0, extract(epoch from (now() - v_stats.last_played_at)) / 86400) * 0.21436)
  end;

  select * into v_update
  from public.puzzle_glicko_update(
    v_stats.rating, v_stats.deviation, v_stats.volatility,
    p_puzzle_rating, p_puzzle_deviation, v_score, v_idle
  );

  v_delta := (v_update.rating - v_rating_before)::integer;
  v_streak := case when v_score = 1 then v_stats.streak + 1 else 0 end;
  v_best_streak := greatest(v_stats.best_streak, v_streak);

  insert into public.puzzle_seen (
    player_key, puzzle_id, solved, attempts, hint_used,
    puzzle_rating, rating_at_time, rating_delta, solved_at
  )
  values (
    v_key, p_puzzle_id, p_solved, 1, p_hint_used,
    round(p_puzzle_rating)::integer, v_rating_before, v_delta,
    case when p_solved then now() else null end
  )
  on conflict (player_key, puzzle_id) do nothing;

  update public.puzzle_ratings
     set rating = v_update.rating,
         deviation = v_update.deviation,
         volatility = v_update.volatility,
         solved_count = solved_count + case when p_solved then 1 else 0 end,
         attempt_count = attempt_count + 1,
         streak = v_streak,
         best_streak = v_best_streak,
         last_played_at = now(),
         updated_at = now()
   where player_key = v_key;

  return jsonb_build_object(
    'applied', true,
    'rating', v_update.rating,
    'deviation', v_update.deviation,
    'volatility', v_update.volatility,
    'delta', v_delta,
    'expected', round(v_update.expected::numeric, 6),
    'score', v_score,
    'ratingBefore', v_rating_before,
    'streak', v_streak,
    'bestStreak', v_best_streak,
    'solvedCount', v_stats.solved_count + case when p_solved then 1 else 0 end,
    'attemptCount', v_stats.attempt_count + 1,
    'provisional', v_update.deviation > 80
  );
end;
$$;

revoke all on function public.apply_puzzle_result(
  text, text, double precision, double precision, boolean, boolean
) from anon, authenticated;
