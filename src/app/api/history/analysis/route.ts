import { asApiError, jsonResponse } from '@/lib/chess/http'
import { getLinkedAccount } from '@/lib/sync/link-store'
import { resolveClientId, resolveOwnerFromQuery } from '@/lib/sync/owner'
import { loadGame } from '@/lib/history/game-loader'
import { findSiteGame, resolveSiteIdentities } from '@/lib/history/site-games'
import type { HistorySource } from '@/lib/history/types'
import type { GameForAnalysis } from '@/lib/chess/anti-cheat/types'
import { getGameAnalysis, PROVIDER_REVIEW_KEY_PREFIX } from '@/lib/chess/analysis/review-service'
import { effectiveReviewDepth, normalizeReviewDepth } from '@/lib/chess/review-depth'

/**
 * The move-by-move review of a finished game that is not one of ours.
 *
 * The room's own review endpoint keys on a room id, because a room is where our games
 * live. A provider game lives somewhere else, so the same review is built here from the
 * game the reader can already watch: the same loader, the same ownership rules and the
 * same engine pass that `/api/chess/rooms/:roomId/analysis` runs.
 *
 * `owner` travels in the query for the same reason it does on the game endpoint: the
 * reader's identity decides which rows may be read, and the identity is the same bucket
 * profile and history already use. A provider game is only ever served through a link
 * that reader actually holds.
 *
 * `force-dynamic` because it reaches a provider, exactly as the game endpoint does.
 */
export const dynamic = 'force-dynamic'

const SOURCES: HistorySource[] = ['site', 'lichess', 'chesscom']

/** The key a provider game's review is stored and served under. The prefix is the
 * store's own marker for "no room id": it decides which table the row can live on. */
function reviewKeyOf(source: string, gameId: string): string {
  return `${PROVIDER_REVIEW_KEY_PREFIX}${source}:${gameId}`
}

/** The seconds a PGN's TimeControl tag declares, read as the site's own minutes when short. */
function timeControlMsOf(control: string | null): number {
  if (!control) return 0
  const [base, increment] = control.split('+').map((part) => Number(part.trim()))
  if (!Number.isFinite(base) || base <= 0) return 0
  // A base above ninety can only be seconds: the site stores minutes, every PGN stores
  // seconds, and no playable clock is longer than an hour and a half in minutes.
  const baseSeconds = base > 90 ? base : base * 60
  return baseSeconds * 1000
}

export async function GET(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams
    const owner = resolveOwnerFromQuery(params)

    const source = params.get('source')
    if (!source || !SOURCES.includes(source as HistorySource)) {
      return jsonResponse({ error: { code: 'UNSUPPORTED_SOURCE', message: 'مبدأ نامعتبر است.' } }, 400)
    }
    const board = source as HistorySource

    const gameId = (params.get('id') ?? '').trim()
    if (gameId.length === 0 || gameId.length > 64) {
      return jsonResponse({ error: { code: 'INVALID_GAME_ID', message: 'شناسهٔ بازی نامعتبر است.' } }, 400)
    }

    let game: Awaited<ReturnType<typeof loadGame>>
    if (board === 'site') {
      // A game of ours is only reviewed by somebody who sat in it: the same check the
      // game endpoint makes, because the review says how well each of them played.
      const playerIds = await resolveSiteIdentities(owner, resolveClientId(params.get('clientId')))
      if (playerIds.length === 0) {
        return jsonResponse({ error: { code: 'LINK_NOT_FOUND', message: 'بازی‌ای ثبت نشده است.' } }, 404)
      }
      const entry = await findSiteGame({ playerIds }, gameId)
      if (!entry) {
        return jsonResponse({ error: { code: 'GAME_NOT_FOUND', message: 'این بازی پیدا نشد.' } }, 404)
      }
      game = await loadGame('site', { gameId })
    } else {
      const link = await getLinkedAccount(owner.username, board as 'lichess' | 'chesscom')
      if (!link) {
        return jsonResponse(
          { error: { code: 'LINK_NOT_FOUND', message: 'این حساب متصل نیست.' } },
          404
        )
      }
      game = await loadGame(board, {
        gameId,
        username: link.externalUsername,
        playedAt: params.get('playedAt'),
      })
    }
    if (game.moves.length === 0) {
      return jsonResponse(
        { error: { code: 'GAME_ABORTED', message: 'این بازی هیچ حرکتی ندارد و قابل تحلیل نیست.' } },
        409
      )
    }

    // The end of the game, worded the way the room's own review words it: the result
    // header is the record both providers and our own table leave behind, and the
    // draw case is the one whose reason matters.
    const result = game.header.result ?? ''
    const outcome =
      result === '1-0'
        ? { status: 'checkmate', winner: 'white' as const }
        : result === '0-1'
          ? { status: 'checkmate', winner: 'black' as const }
          : { status: 'draw', winner: null }

    const reviewDepthCandidate = normalizeReviewDepth(params.get('depth'))
    const reviewDepth = effectiveReviewDepth(reviewDepthCandidate, game.moves.length)

    const analysis = await getGameAnalysis(reviewKeyOf(board, gameId), {
      snapshot: outcome,
      engineDepth: reviewDepth,
      game: {
        roomId: reviewKeyOf(board, gameId),
        startFen: game.startFen,
        // The squares are left empty rather than guessed: the analyser replays the
        // SAN list itself, and a replayed move knows its own squares better than a
        // parse the loader never made.
        moves: game.moves.map((move, index) => ({
          ply: index + 1,
          san: move.san,
          fromSquare: '',
          toSquare: '',
          // A provider's PGN carries no per-move stamp, so every move borrows the
          // game's own date; the analyser reads the clocks first and this socket is
          // only a fallback.
          createdAt: game.header.date ? new Date(game.header.date) : new Date(),
          whiteTimeMs: move.whiteTimeMs ?? 0,
          blackTimeMs: move.blackTimeMs ?? 0,
        })),
        whiteKey: null,
        blackKey: null,
        whiteName: game.header.white,
        blackName: game.header.black,
        opponentIsBot: false,
        timeControlMs: timeControlMsOf(game.header.timeControl),
        incrementMs: 0,
      },
    })

    return jsonResponse({ analysis, cached: false, depth: reviewDepth }, 200)
  } catch (error) {
    const apiError = asApiError(error)
    return jsonResponse(
      { error: { code: apiError.code, message: apiError.message } },
      apiError.status
    )
  }
}
