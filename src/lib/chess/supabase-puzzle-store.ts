import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'

/**
 * Server-side access to puzzle ratings and to which puzzles a player has played.
 *
 * The arithmetic itself is not here: the database computes it in
 * public.apply_puzzle_result, using the same Glicko-2 as the pure module in
 * src/lib/chess/puzzle-glicko.ts. This file exists only to talk to Supabase with
 * the service-role key and to give the route handlers a typed shape.
 */

export interface StoredPuzzleRating {
  rating: number
  deviation: number
  volatility: number
  solvedCount: number
  attemptCount: number
  streak: number
  bestStreak: number
  /** True while the deviation is wide enough that the number will still move. */
  provisional: boolean
}

/** What a new player reads, before the database has heard of them. */
export const DEFAULT_STORED_PUZZLE_RATING: StoredPuzzleRating = {
  rating: 1500,
  deviation: 150,
  volatility: 0.06,
  solvedCount: 0,
  attemptCount: 0,
  streak: 0,
  bestStreak: 0,
  provisional: true,
}

export interface RecordedPuzzleResult {
  /**
   * False when this puzzle had already been rated for this player, so the rating
   * deliberately did not move. Reported rather than thrown: the client shows the
   * same rating either way and only the explanation differs.
   */
  applied: boolean
  rating: number
  deviation: number
  delta: number
  /** What the rating predicted the solver would score on this puzzle. */
  expected: number
  /** What they actually scored: 1 for a clean solve, 0 for a miss or a hint. */
  score: number
  streak: number
  bestStreak: number
  solvedCount: number
  attemptCount: number
  provisional?: boolean
}

function requireAdmin() {
  const admin = getSupabaseAdmin()
  if (!admin) {
    throw new PuzzleStoreUnavailableError()
  }
  return admin
}

/**
 * Raised when there is no database to write to. Callers treat it as "ratings are
 * optional here" rather than as a failure: the puzzle tab still has to work on a
 * machine with no Supabase configured.
 */
export class PuzzleStoreUnavailableError extends Error {
  readonly code = 'PUZZLE_STORE_UNAVAILABLE'
  constructor() {
    super('Puzzle ratings are unavailable on this server.')
    this.name = 'PuzzleStoreUnavailableError'
  }
}

export async function readPuzzleRating(playerKey: string): Promise<StoredPuzzleRating> {
  const admin = requireAdmin()
  const { data, error } = await admin.rpc('get_puzzle_rating', { p_player_key: playerKey })
  if (error) throw new Error(error.message)

  const row = (data ?? null) as Partial<StoredPuzzleRating> | null
  if (!row) return DEFAULT_STORED_PUZZLE_RATING

  // The RPC returns jsonb with camelCase keys, but the fallbacks are per field:
  // a column added later must not read the whole rating as undefined.
  return {
    rating: row.rating ?? DEFAULT_STORED_PUZZLE_RATING.rating,
    deviation: row.deviation ?? DEFAULT_STORED_PUZZLE_RATING.deviation,
    volatility: row.volatility ?? DEFAULT_STORED_PUZZLE_RATING.volatility,
    solvedCount: row.solvedCount ?? 0,
    attemptCount: row.attemptCount ?? 0,
    streak: row.streak ?? 0,
    bestStreak: row.bestStreak ?? 0,
    provisional: row.provisional ?? true,
  }
}

export async function readSeenPuzzleIds(playerKey: string): Promise<string[]> {
  const admin = requireAdmin()
  const { data, error } = await admin.rpc('puzzle_seen_ids', { p_player_key: playerKey })
  if (error) throw new Error(error.message)
  return Array.isArray(data) ? (data as string[]) : []
}

export async function recordPuzzleResult(input: {
  playerKey: string
  puzzleId: string
  puzzleRating: number
  puzzleDeviation: number
  solved: boolean
  hintUsed: boolean
}): Promise<RecordedPuzzleResult> {
  const admin = requireAdmin()
  const { data, error } = await admin.rpc('apply_puzzle_result', {
    p_player_key: input.playerKey,
    p_puzzle_id: input.puzzleId,
    p_puzzle_rating: input.puzzleRating,
    p_puzzle_deviation: input.puzzleDeviation,
    p_solved: input.solved,
    p_hint_used: input.hintUsed,
  })
  if (error) throw new Error(error.message)

  const row = (data ?? null) as Partial<RecordedPuzzleResult> | null
  return {
    applied: row?.applied ?? false,
    rating: row?.rating ?? DEFAULT_STORED_PUZZLE_RATING.rating,
    deviation: row?.deviation ?? DEFAULT_STORED_PUZZLE_RATING.deviation,
    delta: row?.delta ?? 0,
    expected: row?.expected ?? 0.5,
    score: row?.score ?? 0,
    streak: row?.streak ?? 0,
    bestStreak: row?.bestStreak ?? 0,
    solvedCount: row?.solvedCount ?? 0,
    attemptCount: row?.attemptCount ?? 0,
    provisional: row?.provisional,
  }
}
