import { asApiError, jsonResponse, parseJson } from '@/lib/chess/http'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import puzzles from '@/data/puzzles.json'
import {
  DEFAULT_STORED_PUZZLE_RATING,
  PuzzleStoreUnavailableError,
  readPuzzleRating,
  readSeenPuzzleIds,
  recordPuzzleResult,
} from '@/lib/chess/supabase-puzzle-store'
import { readPlayerPuzzleForAttempt } from '@/lib/chess/player-puzzle-store'

// A rating moves the moment a puzzle is finished, so this must never be cached.
export const dynamic = 'force-dynamic'

/**
 * The caller's puzzle rating and the puzzles they have already played.
 *
 * Two different things for the tab to load once on open:
 *   - the rating, which decides which puzzles are at their level
 *   - the seen ids, which decide which puzzles must not be served again
 *
 * Both are optional. Without a database the tab still works: the client falls
 * back to the Lichess starting rating and an empty seen set, which means
 * puzzles are served but nothing persists between visits. That is strictly better
 * than showing an error, so a missing Supabase answers 200 with the defaults.
 */
export async function GET(request: Request): Promise<Response> {
  const playerKey = (new URL(request.url).searchParams.get('playerKey') ?? '').trim()
  if (playerKey.length < 3) {
    return jsonResponse({ error: { code: 'INVALID_PLAYER_KEY', message: 'playerKey is required.' } }, 400)
  }

  if (!getSupabaseAdmin()) {
    return jsonResponse(
      { rating: DEFAULT_STORED_PUZZLE_RATING, seenIds: [], persisted: false },
      200
    )
  }

  try {
    const [rating, seenIds] = await Promise.all([readPuzzleRating(playerKey), readSeenPuzzleIds(playerKey)])
    return jsonResponse({ rating, seenIds, persisted: true }, 200)
  } catch (error) {
    // A missing function (migration not applied yet) must not take the puzzle tab
    // down with it, so degrade to the defaults and let the client carry on.
    console.warn('[puzzles] state read failed', error)
    return jsonResponse(
      { rating: DEFAULT_STORED_PUZZLE_RATING, seenIds: [], persisted: false },
      200
    )
  }
}

/**
 * The catalogue, by id, as the server knows it.
 *
 * The same JSON the browser loads, read here so the puzzle's own rating and
 * deviation come from the catalogue rather than from the caller. A client could
 * otherwise claim an easy puzzle was a hard one, or the reverse.
 */
interface CatalogueEntry {
  id: string
  rating: number
  ratingDeviation?: number
}

const CATALOGUE_BY_ID = new Map<string, CatalogueEntry>(
  (puzzles as { puzzles: CatalogueEntry[] }).puzzles.map((entry) => [entry.id, entry])
)

/** Used when a catalogue entry carries no deviation of its own. */
const FALLBACK_PUZZLE_DEVIATION = 80

/**
 * Records the outcome of one puzzle and returns the rating that resulted.
 *
 * The database decides whether the rating actually moves: only the first attempt
 * on a given puzzle is rated, so a client that retries this call cannot inflate
 * anything. The response therefore carries `applied`, which the client uses to
 * decide whether to announce a change.
 *
 * The puzzle's rating and deviation are read from the catalogue by id on the
 * server: what the caller sends about the puzzle's difficulty is ignored.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await parseJson<{
      playerKey?: string
      puzzleId?: string
      solved?: boolean
      hintUsed?: boolean
    }>(request)

    const playerKey = (body.playerKey ?? '').trim()
    const puzzleId = (body.puzzleId ?? '').trim()

    if (playerKey.length < 3) {
      return jsonResponse({ error: { code: 'INVALID_PLAYER_KEY', message: 'playerKey is required.' } }, 400)
    }
    if (puzzleId.length < 2 || puzzleId.length > 32) {
      return jsonResponse({ error: { code: 'INVALID_PUZZLE', message: 'puzzleId is required.' } }, 400)
    }
    if (!getSupabaseAdmin()) {
      return jsonResponse({ ok: false, reason: 'PERSISTENCE_UNAVAILABLE' }, 200)
    }

    // Catalog ids keep their existing source of truth. A personal id is read
    // through the owner's key, so one player's generated puzzle cannot be rated
    // by another or have its difficulty supplied by the caller.
    let puzzleRating: number
    let puzzleDeviation: number
    const cataloguePuzzle = CATALOGUE_BY_ID.get(puzzleId)
    if (cataloguePuzzle) {
      puzzleRating = cataloguePuzzle.rating
      puzzleDeviation = cataloguePuzzle.ratingDeviation ?? FALLBACK_PUZZLE_DEVIATION
    } else {
      const personal = await readPlayerPuzzleForAttempt(playerKey, puzzleId)
      if (!personal) {
        return jsonResponse({ error: { code: 'INVALID_PUZZLE', message: 'unknown puzzle id.' } }, 400)
      }
      puzzleRating = personal.rating
      puzzleDeviation = personal.ratingDeviation
    }

    const result = await recordPuzzleResult({
      playerKey,
      puzzleId,
      puzzleRating,
      puzzleDeviation,
      solved: body.solved === true,
      hintUsed: body.hintUsed === true,
    })
    return jsonResponse({ ok: true, result }, 200)
  } catch (error) {
    if (error instanceof PuzzleStoreUnavailableError) {
      return jsonResponse({ ok: false, reason: 'PERSISTENCE_UNAVAILABLE' }, 200)
    }
    const apiError = asApiError(error)
    return jsonResponse({ error: { code: apiError.code, message: apiError.message } }, apiError.status)
  }
}
