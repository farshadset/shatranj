import { asApiError, jsonResponse, parseJson } from '@/lib/chess/http'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import type { MyPuzzleDraft } from '@/lib/chess/my-puzzles'
import {
  MIN_PLAYER_PUZZLES,
  PuzzleStoreUnavailableError,
  readPlayerPuzzleCount,
  readPlayerPuzzles,
  savePlayerPuzzles,
} from '@/lib/chess/player-puzzle-store'

export const dynamic = 'force-dynamic'

const EMPTY = {
  count: 0,
  puzzles: [] as MyPuzzleDraft[],
  unlocked: false,
  persisted: false,
}

function playerKeyOf(value: string | null): string | null {
  const playerKey = (value ?? '').trim()
  return playerKey.length >= 3 && playerKey.length <= 100 ? playerKey : null
}

/** The player's own puzzle pool, and whether it has reached the unlock size. */
export async function GET(request: Request): Promise<Response> {
  const playerKey = playerKeyOf(new URL(request.url).searchParams.get('playerKey'))
  if (!playerKey) {
    return jsonResponse({ error: { code: 'INVALID_PLAYER_KEY', message: 'playerKey is required.' } }, 400)
  }

  if (!getSupabaseAdmin()) return jsonResponse(EMPTY, 200)

  try {
    const count = await readPlayerPuzzleCount(playerKey)
    const unlocked = count >= MIN_PLAYER_PUZZLES
    const puzzles = unlocked ? await readPlayerPuzzles(playerKey) : []
    return jsonResponse({ count, puzzles, unlocked, persisted: true }, 200)
  } catch (error) {
    console.warn('[puzzles] personal puzzle read failed', error)
    return jsonResponse(EMPTY, 200)
  }
}

/**
 * Saves puzzles generated from a browser-built review.
 *
 * The drafts carry the position and the solution; the rating is read from the
 * player's stored puzzle state on the server, so a caller cannot choose the
 * difficulty of the puzzles filed under their name.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await parseJson<{
      playerKey?: string
      puzzles?: unknown
    }>(request)

    const playerKey = playerKeyOf(body.playerKey ?? null)
    if (!playerKey) {
      return jsonResponse({ error: { code: 'INVALID_PLAYER_KEY', message: 'playerKey is required.' } }, 400)
    }
    if (!Array.isArray(body.puzzles) || body.puzzles.length === 0 || body.puzzles.length > 100) {
      return jsonResponse({ error: { code: 'INVALID_PUZZLES', message: 'puzzles are required.' } }, 400)
    }

    if (!getSupabaseAdmin()) {
      return jsonResponse({ ...EMPTY, saved: 0 }, 200)
    }

    const drafts = body.puzzles
      .filter((puzzle): puzzle is Record<string, unknown> => Boolean(puzzle && typeof puzzle === 'object'))
      .map((puzzle) => ({ ...puzzle, playerKey }) as unknown as MyPuzzleDraft)

    const saved = await savePlayerPuzzles(drafts)
    const count = await readPlayerPuzzleCount(playerKey)
    return jsonResponse(
      {
        ok: true,
        saved,
        count,
        unlocked: count >= MIN_PLAYER_PUZZLES,
        persisted: true,
      },
      200
    )
  } catch (error) {
    if (error instanceof PuzzleStoreUnavailableError) {
      return jsonResponse({ ...EMPTY, saved: 0 }, 200)
    }
    console.warn('[puzzles] personal puzzle write failed', error)
    const apiError = asApiError(error)
    return jsonResponse(
      { error: { code: apiError.code, message: apiError.message } },
      apiError.status
    )
  }
}
