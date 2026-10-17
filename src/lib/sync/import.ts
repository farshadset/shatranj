import { asApiError, ChessApiError } from '@/lib/chess/http'
import {
  clampImportCount,
  getLinkWithToken,
  listImportedGames,
  recordImportFinished,
  recordLinkFailure,
  refreshLinkedAccount,
  upsertImportedGames,
} from './link-store'
import { fetchLichessAccount, fetchLichessGames } from './providers/lichess'
import {
  fetchChesscomGames,
  fetchChesscomProfile,
  fetchChesscomStats,
  MAX_IMPORT_MONTHS,
} from './providers/chesscom'
import type { ImportSummary, ImportedGame, LinkedRating, SyncProvider, TimeClass } from './types'

/**
 * Pulling a player's history in and putting it where this site can use it.
 *
 * Both providers are read the same way round: refresh the profile first, so the ratings on
 * screen are current before any games are claimed, then fetch, then write. Games are
 * upserted rather than inserted, so running this twice over the same history is an update
 * and not a doubled record.
 */

/**
 * How many rows go to the database in one request.
 *
 * A single upsert sends every game at once, which a large month's worth turns into a
 * request body of several megabytes and a PostgREST query that takes longer than its own
 * timeout. Batched, the same work is a few hundred short requests, each of which either
 * lands or is retried without losing the ones before it.
 */
const WRITE_BATCH_SIZE = 100

/** The game ids already stored against a link, so a run can say what was new. */
async function countExisting(linkId: string): Promise<Set<string>> {
  const known = new Set<string>()
  // Read in pages because a link may hold more rows than one response will carry.
  const PAGE = 500
  for (let offset = 0; ; offset += PAGE) {
    const page = await listImportedGames(linkId, { limit: PAGE, offset })
    for (const game of page.games) {
      known.add(game.externalGameId)
    }
    if (page.games.length < PAGE) break
  }
  return known
}

/**
 * Turns an imported game into the columns the table holds.
 *
 * The PGN is deliberately left out. It is on `ImportedGame` because both providers send it
 * and the parsers read the clock, the result, the ECO and the opening out of its headers —
 * but it is not written, and the column does not exist. Storing it measured 1583 bytes a
 * game against 491 without it, which is the difference between the free tier filling up
 * at 640 accounts and at 2060.
 *
 * The cost of leaving it out is zero for anything that only reads a history, because
 * neither platform requires a token to publish a game's text again. The cost is real for
 * anything that needs the *moves*, which is why the extraction that does — turning a
 * player's own games into puzzles — has to happen on the game object right here, before it
 * goes out of scope, and store what it produced.
 */
function toRow(game: ImportedGame, linkId: string) {
  return {
    link_id: linkId,
    provider: game.provider,
    external_game_id: game.externalGameId,
    played_at: game.playedAt,
    rated: game.rated,
    time_class: game.timeClass,
    time_control: game.timeControl,
    rules: 'chess',
    result: game.result,
    owner_color: game.ownerColor,
    opponent_username: game.opponentUsername,
    opponent_rating: game.opponentRating,
    owner_rating: game.ownerRating,
    opening: game.opening,
    eco: game.eco,
    accuracy: game.accuracy,
    move_count: game.moveCount,
    url: game.url,
  }
}

/**
 * The record behind each rating, counted from what was just imported.
 *
 * Neither provider gives a per-speed win/loss/draw breakdown on the same call the rating
 * comes from — chess.com does, lichess does not — so the numbers shown next to a lichess
 * rating are counted here from the imported games, which is what the reader would count by
 * hand. Left as zero where there is nothing imported yet rather than guessed.
 */
function recordsFromGames(
  games: ImportedGame[]
): Partial<Record<TimeClass, { win: number; loss: number; draw: number }>> {
  const records: Partial<Record<TimeClass, { win: number; loss: number; draw: number }>> = {}
  for (const game of games) {
    if (!game.timeClass || game.result === 'unknown') continue
    const record = (records[game.timeClass] ??= { win: 0, loss: 0, draw: 0 })
    record[game.result] += 1
  }
  return records
}

/** The provider's ratings with the counted record folded into each of them. */
function withRecords(
  ratings: Partial<Record<TimeClass, LinkedRating>>,
  records: Partial<Record<TimeClass, { win: number; loss: number; draw: number }>>
): Partial<Record<TimeClass, LinkedRating>> {
  const merged: Partial<Record<TimeClass, LinkedRating>> = { ...ratings }
  for (const [timeClass, record] of Object.entries(records)) {
    const key = timeClass as TimeClass
    const existing = merged[key]
    if (!existing) continue
    merged[key] = { ...existing, record }
  }
  return merged
}

/** Writes the fetched games, in batches, and returns what the run did. */
async function writeGames(
  linkId: string,
  provider: SyncProvider,
  games: ImportedGame[],
  known: Set<string>,
  skipped: number,
  startedAt: string
): Promise<ImportSummary> {
  let inserted = 0
  for (const game of games) {
    if (!known.has(game.externalGameId)) inserted += 1
  }

  for (let index = 0; index < games.length; index += WRITE_BATCH_SIZE) {
    const batch = games.slice(index, index + WRITE_BATCH_SIZE)
    await upsertImportedGames(
      linkId,
      provider,
      batch.map((game) => toRow(game, linkId))
    )
  }

  return {
    provider,
    scanned: games.length,
    stored: games.length,
    inserted,
    updated: games.length - inserted,
    skipped,
    startedAt,
    finishedAt: new Date().toISOString(),
  }
}

/**
 * Refreshes a link's profile from its provider, without importing anything.
 *
 * Separated from the import because the ratings on screen should be current whether or not
 * the reader also pressed the button that fetches games, and because a profile refresh
 * that fails is a smaller failure than an import that fails.
 */
export async function refreshProfile(
  ownerUsername: string,
  provider: SyncProvider
): Promise<Partial<Record<TimeClass, LinkedRating>>> {
  const found = await getLinkWithToken(ownerUsername, provider)
  if (!found) {
    throw new ChessApiError(404, 'LINK_NOT_FOUND', 'این حساب متصل نیست.')
  }

  if (provider === 'lichess') {
    // Without a token there is no way to ask who the link belongs to any more, but the
    // public profile is still readable by name, so the ratings refresh and the ownership
    // flag simply stays as it was.
    if (!found.accessToken) {
      throw new ChessApiError(
        401,
        'LICHESS_TOKEN_EXPIRED',
        'توکن lichess معتبر نیست. اتصال را دوباره برقرار کنید.'
      )
    }
    const account = await fetchLichessAccount(found.accessToken)
    await refreshLinkedAccount(ownerUsername, 'lichess', {
      externalId: account.id,
      externalUsername: account.username,
      profile: account.profile,
      ratings: account.ratings,
    })
    return account.ratings
  }

  const [{ profile, playerId }, stats] = await Promise.all([
    fetchChesscomProfile(found.link.externalUsername),
    fetchChesscomStats(found.link.externalUsername),
  ])

  await refreshLinkedAccount(ownerUsername, 'chesscom', {
    externalId: playerId,
    profile,
    ratings: stats.ratings,
    totalGames: stats.totalGames,
  })
  return stats.ratings
}

/**
 * Refreshes the profile and brings the games in.
 *
 * The whole run is one request, and the row it writes at the end is how the interface
 * knows whether it worked. A failure is recorded against the link rather than only
 * returned, so a profile whose last import broke says so when it is next opened rather
 * than showing a quiet, stale history.
 */
export async function runImport(params: {
  ownerUsername: string
  provider: SyncProvider
  maxGames?: unknown
}): Promise<ImportSummary> {
  const startedAt = new Date().toISOString()
  const { ownerUsername, provider } = params
  const maxGames = clampImportCount(params.maxGames)

  const found = await getLinkWithToken(ownerUsername, provider)
  if (!found) {
    throw new ChessApiError(404, 'LINK_NOT_FOUND', 'این حساب متصل نیست.')
  }
  const linkId = found.link.id

  try {
    let fetched: { games: ImportedGame[]; skipped: number }

    if (provider === 'lichess') {
      if (!found.accessToken) {
        throw new ChessApiError(
          401,
          'LICHESS_TOKEN_EXPIRED',
          'توکن lichess معتبر نیست. اتصال را دوباره برقرار کنید.'
        )
      }

      // Read as the owner, so the ratings on the link come from the token rather than
      // from a public call that a rate limit would eventually throttle.
      const account = await fetchLichessAccount(found.accessToken)
      fetched = await fetchLichessGames({
        username: account.username,
        max: maxGames,
        accessToken: found.accessToken,
      })

      // The games carry a per-speed record that the account endpoint does not, so the two
      // are combined rather than either replacing the other.
      const ratings = withRecords(account.ratings, recordsFromGames(fetched.games))

      await refreshLinkedAccount(ownerUsername, 'lichess', {
        externalId: account.id,
        externalUsername: account.username,
        profile: account.profile,
        ratings,
      })
    } else {
      const username = found.link.externalUsername
      const [{ profile, playerId }, stats] = await Promise.all([
        fetchChesscomProfile(username),
        fetchChesscomStats(username),
      ])

      // chess.com's monthly archives are a whole month at a time, so the requested game
      // count becomes a month count and the ceiling applies to months.
      const months = Math.min(MAX_IMPORT_MONTHS, Math.max(1, Math.ceil(maxGames / 200)))
      fetched = await fetchChesscomGames({ username, months })

      const records = recordsFromGames(fetched.games)

      await refreshLinkedAccount(ownerUsername, 'chesscom', {
        externalId: playerId,
        profile,
        ratings: withRecords(stats.ratings, records),
        totalGames: stats.totalGames,
      })
    }

    const known = await countExisting(linkId)
    const summary = await writeGames(
      linkId,
      provider,
      fetched.games,
      known,
      fetched.skipped,
      startedAt
    )

    const { total } = await listImportedGames(linkId, { limit: 1, offset: 0 })
    await recordImportFinished(ownerUsername, provider, total)

    return summary
  } catch (error) {
    // The reader gets the error either way; writing it to the link is what makes the next
    // visit to the page say what happened instead of showing an unchanged, undated list.
    const apiError = asApiError(error)
    await recordLinkFailure(ownerUsername, provider, apiError.message).catch(() => undefined)
    throw apiError
  }
}