import { asApiError, jsonResponse } from '@/lib/chess/http'
import { getLinkedAccount } from '@/lib/sync/link-store'
import { resolveClientId, resolveOwnerFromQuery } from '@/lib/sync/owner'
import { loadGame } from '@/lib/history/game-loader'
import { findSiteGame, resolveSiteIdentities } from '@/lib/history/site-games'
import type { HistorySource } from '@/lib/history/types'

/**
 * One game, in the form a board can be driven from.
 *
 * Every source is checked against the reader before anything is sent. A game of ours is
 * only shown to the two players who sat in it, and a provider's game is only shown
 * through a link the reader actually holds — otherwise this endpoint would be a way to
 * read anybody's history by guessing an id, which is the one thing an endpoint like this
 * must not be.
 *
 * `force-dynamic` because it reaches a provider. That is the whole cost of deciding not to
 * store the text: the answer is fetched when it is asked for and thrown away afterwards.
 */
export const dynamic = 'force-dynamic'

const SOURCES: HistorySource[] = ['site', 'lichess', 'chesscom']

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

    if (board === 'site') {
      const playerIds = await resolveSiteIdentities(owner, resolveClientId(params.get('clientId')))
      if (playerIds.length === 0) {
        return jsonResponse({ error: { code: 'LINK_NOT_FOUND', message: 'بازی‌ای ثبت نشده است.' } }, 404)
      }
      // The ownership check and the read are one step: the row is only returned when a
      // seat carries this reader's identity, so there is no separate "may I?" question to
      // get wrong.
      const entry = await findSiteGame({ playerIds }, gameId)
      if (!entry) {
        return jsonResponse({ error: { code: 'GAME_NOT_FOUND', message: 'این بازی پیدا نشد.' } }, 404)
      }
      return jsonResponse({ game: await loadGame('site', { gameId }), entry }, 200)
    }

    // A provider game is reached through the reader's own link. The username is taken
    // from the link rather than from the URL so the month asked for is always one this
    // reader is actually linked to.
    const link = await getLinkedAccount(owner.username, board as 'lichess' | 'chesscom')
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
    // The history row already knows which seat this account sat in, but the provider
    // game itself only names its players. The link is what ties the two together, so
    // the seat is answered here rather than guessed from the reader's site username.
    const ownerName = link.externalUsername.trim().toLowerCase()
    const whiteName = (game.header.white ?? '').trim().toLowerCase()
    const blackName = (game.header.black ?? '').trim().toLowerCase()
    const ownerColor =
      ownerName && whiteName === ownerName
        ? ('white' as const)
        : ownerName && blackName === ownerName
          ? ('black' as const)
          : null
    return jsonResponse({ game, ownerColor }, 200)
  } catch (error) {
    const apiError = asApiError(error)
    return jsonResponse(
      { error: { code: apiError.code, message: apiError.message } },
      apiError.status
    )
  }
}