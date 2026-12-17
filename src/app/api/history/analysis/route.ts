import { asApiError, jsonResponse } from '@/lib/chess/http'
import { TaskLimitError } from '@/lib/server/task-limiter'
import { getLinkedAccount } from '@/lib/sync/link-store'
import { resolveClientId, resolveOwnerFromQuery } from '@/lib/sync/owner'
import { loadGame } from '@/lib/history/game-loader'
import { findSiteGame, resolveSiteIdentities } from '@/lib/history/site-games'
import type { HistorySource } from '@/lib/history/types'
import type { GameForAnalysis } from '@/lib/chess/anti-cheat/types'
import {
  getGameAnalysisCached,
  PROVIDER_REVIEW_KEY_PREFIX,
  type ReviewOutcome,
} from '@/lib/chess/analysis/review-service'
import { readGame } from '@/lib/chess/supabase-game-store'
import {
  autoReviewDepth,
  clampReviewDepth,
  normalizeReviewDepth,
  serverReviewRefusal,
} from '@/lib/chess/review-depth'
import { consumeQuota, resolveViewer } from '@/lib/plans/entitlements'
import {
  ENGINE_DAILY_BUDGET_SECONDS,
  engineSecondsRemaining,
  freeEngineBudgetSeconds,
} from '@/lib/chess/analysis/engine-budget'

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
export const maxDuration = 300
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
    const viewer = await resolveViewer(request, {
      username: owner.kind === 'account' ? owner.username : null,
      clientId: params.get('clientId'),
    })
    // The click's event id, so a browser review that already spent the quota and then
    // fell back to this route is one use rather than two. A direct call without one is
    // still spent, once, exactly as before.
    const rawEventId = (params.get('eventId') ?? '').trim()
    const eventId = rawEventId.length > 0 && rawEventId.length <= 80 ? rawEventId : null

    const source = params.get('source')
    if (!source || !SOURCES.includes(source as HistorySource)) {
      return jsonResponse({ error: { code: 'UNSUPPORTED_SOURCE', message: 'مبدأ نامعتبر است.' } }, 400)
    }
    const board = source as HistorySource

    const gameId = (params.get('id') ?? '').trim()
    if (gameId.length === 0 || gameId.length > 64) {
      return jsonResponse({ error: { code: 'INVALID_GAME_ID', message: 'شناسهٔ بازی نامعتبر است.' } }, 400)
    }

    const isSiteGame = board === 'site'

    // Who is asking, before any work: a review says how well each side played, so it is
    // only ever built for somebody who sat in the game.
    let providerLink: Awaited<ReturnType<typeof getLinkedAccount>> = null
    if (isSiteGame) {
      const playerIds = await resolveSiteIdentities(owner, resolveClientId(params.get('clientId')))
      if (playerIds.length === 0) {
        return jsonResponse({ error: { code: 'LINK_NOT_FOUND', message: 'بازی‌ای ثبت نشده است.' } }, 404)
      }
      const entry = await findSiteGame({ playerIds }, gameId)
      if (!entry) {
        return jsonResponse({ error: { code: 'GAME_NOT_FOUND', message: 'این بازی پیدا نشد.' } }, 404)
      }
    } else {
      providerLink = await getLinkedAccount(owner.username, board as 'lichess' | 'chesscom')
      if (!providerLink) {
        return jsonResponse(
          { error: { code: 'LINK_NOT_FOUND', message: 'این حساب متصل نیست.' } },
          404
        )
      }
    }

    // The server picks the depth: the plan's ceiling, stepped down until the
    // game's length and the day's remaining engine seconds both fit. An older
    // client may still send a depth; it is ignored on purpose.
    const budgetSeconds =
      viewer.plan === 'free'
        ? await freeEngineBudgetSeconds()
        : ENGINE_DAILY_BUDGET_SECONDS
    const remainingEngineSeconds = await engineSecondsRemaining(budgetSeconds)
    // A client hint can only make the review faster, never deeper than the server's
    // own choice from the plan, the game's length and the day's allowance.
    const depthHintParam = params.get('depth')
    const depthHint = depthHintParam === null ? null : normalizeReviewDepth(depthHintParam)

    /**
     * A game of ours is reviewed under its room id, whichever page asked.
     *
     * The room's own analysis endpoint already keys on the room id, and this route used
     * to give the same game a `game2:` key of its own — so a game analysed in the room
     * was analysed again the moment it was opened from history, and the two copies
     * could disagree about the result. Under one key both pages read one row.
     */
    if (isSiteGame) {
      // The row, not the loaded PGN: it carries the result the review is built from and
      // the ply count that decides the depth, and when the review is already stored that
      // is all this request has to read. Loading and parsing the game first made a cache
      // hit cost seconds of work whose only purpose was to be thrown away.
      const row = await readGame(gameId)
      if (!row) {
        return jsonResponse(
          { error: { code: 'GAME_NOT_FOUND', message: 'این بازی پیدا نشد.' } },
          404
        )
      }
      const plies = Number(row.move_count ?? 0)
      if (plies <= 0) {
        return jsonResponse(
          { error: { code: 'GAME_ABORTED', message: 'این بازی هیچ حرکتی ندارد و قابل تحلیل نیست.' } },
          409
        )
      }
      const autoDepth = autoReviewDepth({
        planMaxDepth: viewer.entitlements.maxServerReviewDepth,
        plies,
        remainingEngineSeconds,
      })
      const reviewDepth =
        depthHint === null ? autoDepth : clampReviewDepth(depthHint, autoDepth)
      // Same refusal as the room route, before the quota: too long for the server,
      // or too expensive for what is left of the day's engine seconds.
      const refusal = serverReviewRefusal({
        plies,
        depth: reviewDepth,
        plan: viewer.plan === 'free' ? 'free' : 'paid',
        remainingEngineSeconds,
      })
      if (refusal) {
        return jsonResponse(
          { error: { code: refusal.code, message: refusal.message } },
          refusal.status
        )
      }
      // Every click spends one, stored review or not: the page is the unit the plan
      // sells, not the engine pass. A browser review that already spent it under this
      // event id makes this call free instead of a second charge.
      await consumeQuota(viewer, 'analysis', { eventId })
      const { analysis, cached } = await getGameAnalysisCached(gameId, {
        snapshot: {
          status: row.status,
          // The column is text; only these two spellings mean a side won.
          winner: row.winner === 'white' || row.winner === 'black' ? row.winner : null,
          drawReason: row.draw_reason,
        },
        engineDepth: reviewDepth,
        priority: viewer.plan === 'free' ? 'low' : 'high',
        engineBudgetSeconds: budgetSeconds,
      })
      return jsonResponse({ analysis, cached, depth: reviewDepth }, 200)
    }

    // Narrowed here rather than asserted: a provider request already returned when the
    // link was missing, and this keeps that guarantee in the type.
    const link = providerLink
    if (!link) {
      return jsonResponse(
        { error: { code: 'LINK_NOT_FOUND', message: 'این حساب متصل نیست.' } },
        404
      )
    }
    const game = await loadGame(board, {
      gameId,
      username: link.externalUsername,
      playedAt: params.get('playedAt'),
    })
    if (game.moves.length === 0) {
      return jsonResponse(
        { error: { code: 'GAME_ABORTED', message: 'این بازی هیچ حرکتی ندارد و قابل تحلیل نیست.' } },
        409
      )
    }

    const autoDepth = autoReviewDepth({
      planMaxDepth: viewer.entitlements.maxServerReviewDepth,
      plies: game.moves.length,
      remainingEngineSeconds,
    })
    const reviewDepth =
      depthHint === null ? autoDepth : clampReviewDepth(depthHint, autoDepth)
    const reviewKey = reviewKeyOf(board, gameId)

    const identities = await resolveSiteIdentities(owner, resolveClientId(params.get('clientId')))
    const ownerKey = identities[0] ?? null
    const ownerName = link.externalUsername.trim().toLowerCase()
    const whiteName = (game.header.white ?? '').trim().toLowerCase()
    const blackName = (game.header.black ?? '').trim().toLowerCase()
    const ownerColor =
      ownerName && whiteName === ownerName
        ? ('white' as const)
        : ownerName && blackName === ownerName
          ? ('black' as const)
          : null
    const whiteKey = ownerColor === 'white' ? ownerKey : null
    const blackKey = ownerColor === 'black' ? ownerKey : null
    const gameUrl = board === 'lichess' ? `https://lichess.org/${gameId}` : null
    const analysisGame: GameForAnalysis = {
      roomId: reviewKey,
      startFen: game.startFen,
      // The squares are left empty rather than guessed: the analyser replays the SAN
      // list itself, and a replayed move knows its own squares better than a parse the
      // loader never made.
      moves: game.moves.map((move, index) => ({
        ply: index + 1,
        san: move.san,
        fromSquare: '',
        toSquare: '',
        // A provider's PGN carries no per-move stamp, so every move borrows the game's
        // own date; the analyser reads the clocks first and this socket is only a
        // fallback.
        createdAt: game.header.date ? new Date(game.header.date) : new Date(),
        whiteTimeMs: move.whiteTimeMs ?? 0,
        blackTimeMs: move.blackTimeMs ?? 0,
      })),
      whiteKey,
      blackKey,
      whiteName: game.header.white,
      blackName: game.header.black,
      opponentIsBot: false,
      timeControlMs: timeControlMsOf(game.header.timeControl),
      incrementMs: 0,
    }

    // Same refusal as the site branch: a provider game can be as long as its PGN says.
    const providerRefusal = serverReviewRefusal({
      plies: game.moves.length,
      depth: reviewDepth,
      plan: viewer.plan === 'free' ? 'free' : 'paid',
      remainingEngineSeconds,
    })
    if (providerRefusal) {
      return jsonResponse(
        { error: { code: providerRefusal.code, message: providerRefusal.message } },
        providerRefusal.status
      )
    }

    // A provider's PGN is all there is: its result header decides the outcome, and the
    // draw case is the one whose reason matters.
    const result = game.header.result ?? ''
    const outcome: ReviewOutcome =
      result === '1-0'
        ? { status: 'checkmate', winner: 'white' as const }
        : result === '0-1'
          ? { status: 'checkmate', winner: 'black' as const }
          : { status: 'draw', winner: null }

    // Same rule as the site branch: the page opening is the use, whether this review
    // is already stored or is about to be computed.
    await consumeQuota(viewer, 'analysis', { eventId })
    const { analysis, cached } = await getGameAnalysisCached(reviewKey, {
      snapshot: outcome,
      engineDepth: reviewDepth,
      // Paid requests go first when the engine pool is busy, and keep a reserved
      // share of the daily engine seconds.
      priority: viewer.plan === 'free' ? 'low' : 'high',
      engineBudgetSeconds: budgetSeconds,
      game: analysisGame,
      puzzleSource: { source: board, sourceGameId: gameId, gameUrl },
    })

    return jsonResponse({ analysis, cached, depth: reviewDepth }, 200)
  } catch (error) {
    if (error instanceof TaskLimitError) {
      return jsonResponse(
        {
          error: {
            code: error.code,
            message:
              'سرور در این لحظه شلوغ است؛ لطفاً چند لحظه بعد دوباره تلاش کنید. از صبر شما سپاسگزاریم.',
          },
        },
        error.status,
        { 'Retry-After': String(error.retryAfterSeconds) },
      )
    }
    const apiError = asApiError(error)
    return jsonResponse(
      {
        error: {
          code: apiError.code,
          message: apiError.message,
          ...(apiError.details ? { details: apiError.details } : {}),
        },
      },
      apiError.status
    )
  }
}
