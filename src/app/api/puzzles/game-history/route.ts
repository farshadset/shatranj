import { asApiError, jsonResponse } from '@/lib/chess/http'
import { ChessApiError } from '@/lib/chess/http'
import { gameIdFromUrl, movesToFen, plyOfFen } from '@/lib/chess/puzzle-game-history'

/**
 * The moves from the opening position to the position a puzzle was cut from.
 *
 * The catalogue ships the position and its solution but not the game it came from,
 * so rewinding a puzzle to the opening array means going and asking for that game.
 * Hence a route: the browser cannot read lichess cross-origin, and the puzzle id a
 * caller sends is not enough to find anything, so the game is named by its id and
 * the position it has to reach is checked before a single move is handed back.
 *
 * A game that is gone answers 404, which is a normal answer rather than a failure:
 * these puzzles come from years of real play and a share of the games behind them
 * are no longer public. The tab turns that into one line of text and leaves the
 * puzzle itself playable.
 */

export const dynamic = 'force-dynamic'

/** Lichess ids are short tokens; the longest games are a few hundred plies. */
const MAX_PLY = 400

/** How long a fetched game stays answerable from this instance, in milliseconds. */
const CACHE_TTL_MS = 24 * 60 * 60 * 1000

/**
 * Answered games, kept so a puzzle nobody can rewind does not cost a fetch every
 * time it is served. The negative answers are kept too, and for longer: a game that
 * is not there now is not going to be there in a minute, and the retry storm from
 * every player who opens the same missing game is exactly what this avoids.
 */
const cache = new Map<string, { moves: string[] | null; expires: number }>()

export async function GET(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams
    const gameUrl = (params.get('gameUrl') ?? '').trim()
    const fen = (params.get('fen') ?? '').trim()

    const gameId = gameIdFromUrl(gameUrl)
    if (!gameId) {
      throw new ChessApiError(400, 'INVALID_GAME_URL', 'gameUrl must name a lichess game.')
    }

    const ply = plyOfFen(fen)
    if (ply === null) {
      throw new ChessApiError(400, 'INVALID_FEN', 'fen must be a position in a game.')
    }
    // A position at the opening array needs no history to reach, and a position
    // deeper than any real game is a malformed request rather than a long one.
    if (ply === 0) {
      return jsonResponse({ moves: [], gameId }, 200)
    }
    if (ply > MAX_PLY) {
      throw new ChessApiError(400, 'INVALID_FEN', 'fen is further into a game than any real one.')
    }

    const key = `${gameId}:${ply}`
    const cached = cache.get(key)
    if (cached && cached.expires > Date.now()) {
      return historyResponse(cached.moves, gameId, cached.moves === null)
    }

    const moves = await fetchGameHistory(gameId, fen, ply)
    // A game that does not exist is worth remembering for a day; one that did is
    // worth remembering just as long, since a game's moves do not change either.
    cache.set(key, { moves, expires: Date.now() + CACHE_TTL_MS })

    return historyResponse(moves, gameId, moves === null)
  } catch (error) {
    const apiError = asApiError(error)
    return jsonResponse({ error: { code: apiError.code, message: apiError.message } }, apiError.status)
  }
}

/** 404 for a game that is not there, which is an answer rather than a failure. */
function historyResponse(moves: string[] | null, gameId: string, missing: boolean): Response {
  if (missing) {
    return jsonResponse({ error: { code: 'HISTORY_UNAVAILABLE', message: 'That game is no longer available.' } }, 404)
  }
  return jsonResponse({ moves, gameId }, 200)
}

/**
 * The game's own export, read and checked here rather than handed to the browser.
 *
 * The export endpoint is the one lichess serves without a key, and `literate` drops
 * the clock and evaluation noise from every move. A fetch that fails for any reason
 * — the game is private, deleted, or the network is having a day — is a missing
 * history rather than an error page, because from the tab's side they are the same
 * thing: there is nothing to rewind to.
 */
async function fetchGameHistory(gameId: string, fen: string, ply: number): Promise<string[] | null> {
  try {
    const response = await fetch(`https://lichess.org/game/export/${gameId}?literate=1`, {
      headers: { Accept: 'application/x-chess-pgn' },
      signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) return null
    const pgn = await response.text()
    return movesToFen(pgn, fen, ply)
  } catch {
    return null
  }
}
