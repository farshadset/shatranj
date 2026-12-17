import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import {
  DEFAULT_STORED_PUZZLE_RATING,
  PuzzleStoreUnavailableError,
  readPuzzleRating,
} from '@/lib/chess/supabase-puzzle-store'
export { PuzzleStoreUnavailableError } from '@/lib/chess/supabase-puzzle-store'

import {
  normalizeMyPuzzleDraft,
  type MyPuzzleDraft,
  type PlayerPuzzleSource,
} from '@/lib/chess/my-puzzles'

export { MIN_PLAYER_PUZZLES } from '@/lib/chess/my-puzzles'

export interface PlayerPuzzleAttempt {
  rating: number
  ratingDeviation: number
}

function admin() {
  const client = getSupabaseAdmin()
  if (!client) throw new PuzzleStoreUnavailableError()
  return client
}

function rowFromDraft(draft: MyPuzzleDraft, rating: number, ratingDeviation: number) {
  return {
    id: draft.id,
    player_key: draft.playerKey,
    source: draft.source,
    source_game_id: draft.sourceGameId,
    source_ply: draft.sourcePly,
    fen: draft.fen,
    moves: draft.moves as unknown as string[],
    solver_color: draft.solverColor,
    rating,
    rating_deviation: ratingDeviation,
    themes: draft.themes,
    setup_san: draft.setupSan,
    solution_san: draft.solutionSan,
    game_url: draft.gameUrl,
  }
}

function draftFromRow(row: {
  id: string
  player_key: string
  source: string
  source_game_id: string
  source_ply: number
  fen: string
  moves: string[]
  solver_color: string
  rating: number
  rating_deviation: number
  themes: string[]
  setup_san: string | null
  solution_san: string | null
  game_url: string | null
}): MyPuzzleDraft | null {
  const source = row.source as PlayerPuzzleSource
  if (row.moves.length !== 2) return null
  return {
    id: row.id,
    playerKey: row.player_key,
    source,
    sourceGameId: row.source_game_id,
    sourcePly: row.source_ply,
    fen: row.fen,
    moves: [row.moves[0], row.moves[1]],
    solverColor: row.solver_color === 'w' ? 'w' : 'b',
    rating: row.rating,
    ratingDeviation: row.rating_deviation,
    themes: Array.isArray(row.themes) ? row.themes : [],
    setupSan: row.setup_san ?? '',
    solutionSan: row.solution_san ?? '',
    gameUrl: row.game_url,
  }
}

export async function readPlayerPuzzleCount(playerKey: string): Promise<number> {
  const { count, error } = await admin()
    .from('player_puzzles')
    .select('id', { count: 'exact', head: true })
    .eq('player_key', playerKey)

  if (error) throw new Error(error.message)
  return count ?? 0
}

export async function readPlayerPuzzles(playerKey: string): Promise<MyPuzzleDraft[]> {
  const { data, error } = await admin()
    .from('player_puzzles')
    .select(
      'id, player_key, source, source_game_id, source_ply, fen, moves, solver_color, rating, rating_deviation, themes, setup_san, solution_san, game_url'
    )
    .eq('player_key', playerKey)
    .order('created_at', { ascending: false })
    .limit(500)

  if (error) throw new Error(error.message)
  return (data ?? [])
    .map((row) => draftFromRow(row as Parameters<typeof draftFromRow>[0]))
    .filter((draft): draft is MyPuzzleDraft => draft !== null)
}

/**
 * Reads the rating of one personal puzzle for the attempt route.
 *
 * The player key is part of the lookup, not decoration: a puzzle id is not a
 * secret, and without the owner in the query one player could rate another
 * player's generated position under their own history.
 */
export async function readPlayerPuzzleForAttempt(
  playerKey: string,
  puzzleId: string
): Promise<PlayerPuzzleAttempt | null> {
  const { data, error } = await admin()
    .from('player_puzzles')
    .select('rating, rating_deviation')
    .eq('player_key', playerKey)
    .eq('id', puzzleId)
    .maybeSingle()

  if (error) throw new Error(error.message)
  if (!data) return null
  return { rating: data.rating, ratingDeviation: data.rating_deviation }
}

/**
 * Writes puzzles for their owner, replacing any rating a browser may have put on
 * the draft with the player's stored puzzle rating.
 */
export async function savePlayerPuzzles(drafts: MyPuzzleDraft[]): Promise<number> {
  const normalized = drafts
    .map(normalizeMyPuzzleDraft)
    .filter((draft): draft is MyPuzzleDraft => draft !== null)

  if (normalized.length === 0) return 0

  const unique = new Map<string, MyPuzzleDraft>()
  for (const draft of normalized) unique.set(draft.id, draft)

  const ratings = new Map<string, { rating: number; deviation: number }>()
  for (const playerKey of new Set([...unique.values()].map((draft) => draft.playerKey))) {
    try {
      const rating = await readPuzzleRating(playerKey)
      ratings.set(playerKey, { rating: rating.rating, deviation: rating.deviation })
    } catch {
      ratings.set(playerKey, {
        rating: DEFAULT_STORED_PUZZLE_RATING.rating,
        deviation: DEFAULT_STORED_PUZZLE_RATING.deviation,
      })
    }
  }

  const rows = [...unique.values()].map((draft) => {
    const rating = ratings.get(draft.playerKey) ?? {
      rating: DEFAULT_STORED_PUZZLE_RATING.rating,
      deviation: DEFAULT_STORED_PUZZLE_RATING.deviation,
    }
    return rowFromDraft(draft, rating.rating, rating.deviation)
  })

  const { data, error } = await admin()
    .from('player_puzzles')
    .upsert(rows, {
      onConflict: 'player_key,source,source_game_id,source_ply',
      ignoreDuplicates: true,
    })
    .select('id')

  if (error) throw new Error(error.message)
  return data?.length ?? 0
}
