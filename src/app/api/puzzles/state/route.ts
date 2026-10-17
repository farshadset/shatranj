import { asApiError, jsonResponse, parseJson } from '@/lib/chess/http'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import {
  DEFAULT_STORED_PUZZLE_RATING,
  PuzzleStoreUnavailableError,
  readPuzzleRating,
  readSeenPuzzleIds,
  recordPuzzleResult,
} from '@/lib/chess/supabase-puzzle-store'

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
 * Records the outcome of one puzzle and returns the rating that resulted.
 *
 * The database decides whether the rating actually moves: only the first attempt
 * on a given puzzle is rated, so a client that retries this call cannot inflate
 * anything. The response therefore carries `applied`, which the client uses to
 * decide whether to announce a change.
 *
 * The puzzle's own rating and deviation are sent by the client because the
 * catalogue is a static JSON bundle shipped to the browser, not a table. That
 * means a determined caller could claim a puzzle is 600-rated, so this route
 * bounds both values to the range the catalogue actually spans. Being able to
 * understate your own difficulty is not worth a second source of truth for a
 * casual rating.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await parseJson<{
      playerKey?: string
      puzzleId?: string
      puzzleRating?: number
      puzzleDeviation?: number
      solved?: boolean
      hintUsed?: boolean
    }>(request)

    const playerKey = (body.playerKey ?? '').trim()
    const puzzleId = (body.puzzleId ?? '').trim()
    const puzzleRating = Number(body.puzzleRating)
    const puzzleDeviation = Number(body.puzzleDeviation)

    if (playerKey.length < 3) {
      return jsonResponse({ error: { code: 'INVALID_PLAYER_KEY', message: 'playerKey is required.' } }, 400)
    }
    if (puzzleId.length < 2 || puzzleId.length > 32) {
      return jsonResponse({ error: { code: 'INVALID_PUZZLE', message: 'puzzleId is required.' } }, 400)
    }
    // The catalogue spans 610 to 2796. Allowing a little more on each side means a
    // regenerated catalogue cannot be rejected for being slightly wider, while a
    // caller claiming an absurd difficulty still is.
    if (!Number.isFinite(puzzleRating) || puzzleRating < 400 || puzzleRating > 3200) {
      return jsonResponse({ error: { code: 'INVALID_PUZZLE_RATING', message: 'puzzleRating is out of range.' } }, 400)
    }
    if (!Number.isFinite(puzzleDeviation) || puzzleDeviation < 20 || puzzleDeviation > 400) {
      return jsonResponse({ error: { code: 'INVALID_PUZZLE_DEVIATION', message: 'puzzleDeviation is out of range.' } }, 400)
    }

    if (!getSupabaseAdmin()) {
      return jsonResponse({ ok: false, reason: 'PERSISTENCE_UNAVAILABLE' }, 200)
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
