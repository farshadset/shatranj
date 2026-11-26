import { asApiError, ChessApiError } from '@/lib/chess/http'
import { newestGames } from './games'
import {
  ALL_GAMES,
  clampImportCount,
  getLinkWithToken,
  listImportedGames,
  recordImportFinished,
  recordLinkFailure,
  refreshLinkedAccount,
  upsertImportedGames,
} from './link-store'
import { LICHESS_RECONNECT_MESSAGE } from './messages'
import { fetchLichessAccount, fetchLichessGames, fetchLichessPublicProfile } from './providers/lichess'
import {
  fetchChesscomGames,
  fetchChesscomProfile,
  fetchChesscomStats,
  MAX_IMPORT_MONTHS,
} from './providers/chesscom'
import type {
  ImportLimit,
  ImportProgress,
  ImportSummary,
  ImportedGame,
  LinkedAccountProfile,
  LinkedRating,
  SyncProvider,
  TimeClass,
} from './types'

/**
 * Pulling a player's history in and putting it where this site can use it.
 *
 * Both providers are read the same way round: refresh the profile first, so the ratings on
 * screen are current before any games are claimed, then fetch, then write. A game already
 * stored against the link is left alone, so running this twice over the same history
 * writes only what is new.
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

/** The game ids already stored against a link: a run writes only the rest. */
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
 * The PGN is deliberately left out. It is on `ImportedGame` because chess.com's archive
 * sends it and its parser reads the clock, the result, the ECO and the opening out of its
 * headers — but it is not written, and the column does not exist. Storing it measured 1583
 * bytes a game against 491 without it, which is the difference between the free tier
 * filling up at 640 accounts and at 2060.
 *
 * The cost of leaving it out is zero for anything that only reads a history, because
 * neither platform requires a token to publish a game's text again. The cost is real for
 * anything that needs the *moves*, which is why such work has to happen on the game object
 * right here, before it goes out of scope, and store what it produced.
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

/**
 * Writes the fetched games that are not stored yet, in batches, and returns what the run
 * did.
 *
 * A game already on the link is left untouched. It was upserted back on every run for a
 * while, and a repeat import of a long history rewrote every row through PostgREST for
 * nothing the provider is likely to have changed — the same history is what the next run
 * asks for.
 */
async function writeGames(
  linkId: string,
  provider: SyncProvider,
  games: ImportedGame[],
  known: Set<string>,
  skipped: number,
  startedAt: string,
  onProgress?: (progress: ImportProgress) => void
): Promise<ImportSummary> {
  const fresh = games.filter((game) => !known.has(game.externalGameId))
  let stored = 0

  for (let index = 0; index < fresh.length; index += WRITE_BATCH_SIZE) {
    const batch = fresh.slice(index, index + WRITE_BATCH_SIZE)
    await upsertImportedGames(
      linkId,
      provider,
      batch.map((game) => toRow(game, linkId))
    )
    stored += batch.length
    onProgress?.({ scanned: games.length, stored, skipped })
  }

  return {
    provider,
    scanned: games.length,
    stored,
    inserted: stored,
    updated: 0,
    skipped,
    startedAt,
    finishedAt: new Date().toISOString(),
  }
}

/**
 * Reads a lichess link's account, using the token when it still works and the public
 * profile when it does not.
 *
 * The token is proof of ownership, not the only source of what this page shows: lichess
 * publishes the profile, the ratings and the whole game history by name. A token that has
 * expired or been revoked therefore stops being a reason to leave the link dead, and the
 * same fallback covers a token that will not decrypt after a secret rotation. Only a name
 * that no longer resolves needs the reader to authorise again.
 */
export async function readLichessAccount(
  link: { externalUsername: string },
  accessToken: string | null
): Promise<{
  account: {
    id: string
    username: string
    title: string | null
    profile: LinkedAccountProfile
    ratings: Partial<Record<TimeClass, LinkedRating>>
  }
  accessToken: string | null
}> {
  if (accessToken) {
    try {
      const account = await fetchLichessAccount(accessToken)
      return { account, accessToken }
    } catch (error) {
      const apiError = asApiError(error)
      if (apiError.code !== 'LICHESS_TOKEN_EXPIRED') throw apiError
      console.warn(
        '[sync/lichess] stored token was rejected; reading the public profile',
        link.externalUsername
      )
    }
  } else {
    console.warn('[sync/lichess] no stored token; reading the public profile', link.externalUsername)
  }

  let publicAccount
  try {
    publicAccount = await fetchLichessPublicProfile(link.externalUsername)
  } catch (error) {
    const apiError = asApiError(error)
    if (apiError.code === 'LICHESS_USER_NOT_FOUND') {
      throw new ChessApiError(404, 'LICHESS_RECONNECT_REQUIRED', LICHESS_RECONNECT_MESSAGE)
    }
    throw apiError
  }

  return {
    account: {
      id: publicAccount.id,
      username: publicAccount.profile.username,
      title: publicAccount.profile.title,
      profile: publicAccount.profile,
      ratings: publicAccount.ratings,
    },
    accessToken: null,
  }
}

/**
 * Refreshes a link's profile from its provider, without importing anything.
 *
 * Separated from the import because the ratings on screen should be current whether or not
 * an import has run, and because a profile refresh that fails is a smaller failure than an
 * import that fails.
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
    const { account } = await readLichessAccount(found.link, found.accessToken)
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
 * Refreshes the profile and brings the latest games in.
 *
 * Called directly by the history screen's catch-up, and by the queue worker for the
 * connect-time and daily imports. Finite runs are capped by `clampImportCount`; the
 * `'all'` sentinel means a silver or gold plan asked for the whole history. The row it
 * writes at the end is how the interface knows whether it worked. A failure is recorded
 * against the link rather than only returned, so a profile whose last import broke says
 * so when it is next opened rather than showing a quiet, stale history.
 */
export async function runImport(params: {
  ownerUsername: string
  provider: SyncProvider
  maxGames?: unknown
  /** Called as the run gets on, so a background job can show its counters. */
  onProgress?: (progress: ImportProgress) => void
}): Promise<ImportSummary> {
  const startedAt = new Date().toISOString()
  const { ownerUsername, provider } = params
  const maxGames: ImportLimit =
    params.maxGames === 'all' || Number(params.maxGames) >= ALL_GAMES
      ? 'all'
      : clampImportCount(params.maxGames)

  const found = await getLinkWithToken(ownerUsername, provider)
  if (!found) {
    throw new ChessApiError(404, 'LINK_NOT_FOUND', 'این حساب متصل نیست.')
  }
  if (provider === 'chesscom' && !found.link.verified) {
    throw new ChessApiError(
      403,
      'CHESSCOM_VERIFICATION_REQUIRED',
      'برای وارد کردن بازی‌های chess.com ابتدا مالکیت حساب را تأیید کنید.'
    )
  }
  const linkId = found.link.id

  try {
    let fetched: { games: ImportedGame[]; skipped: number }

    if (provider === 'lichess') {
      const { account, accessToken } = await readLichessAccount(found.link, found.accessToken)

      // The token is used when it still opens, because it names the account after a
      // rename and lichess serves its owner's export faster. When it does not, the public
      // profile and the public export carry the run.
      fetched = await fetchLichessGames({
        username: account.username,
        max: maxGames === 'all' ? 'all' : maxGames,
        accessToken,
        onProgress: (read, skipped) =>
          params.onProgress?.({ scanned: read, stored: 0, skipped }),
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

      // chess.com's monthly archives are a whole month at a time, so a finite game count
      // becomes a month count. At 200 games a month, the 2000-game ceiling asks for ten
      // of them. `all` reads every archive, one at a time. A finite month's games are cut
      // to the requested count below: reading a month is unavoidable, but storing all of
      // it makes a "100 games" request write 436 rows and report a number the reader
      // never chose.
      const months =
        maxGames === 'all'
          ? 'all'
          : Math.min(MAX_IMPORT_MONTHS, Math.max(1, Math.ceil(maxGames / 200)))
      fetched = await fetchChesscomGames({
        username,
        months,
        onProgress: (read, skipped) =>
          params.onProgress?.({ scanned: read, stored: 0, skipped }),
      })

      const records = recordsFromGames(fetched.games)

      await refreshLinkedAccount(ownerUsername, 'chesscom', {
        externalId: playerId,
        profile,
        ratings: withRecords(stats.ratings, records),
        totalGames: stats.totalGames,
      })
    }

    const known = await countExisting(linkId)
    // lichess already respects `max`; chess.com returns whole months, so the newest
    // games in those months are the ones a finite request actually asked for. An
    // all-history run keeps every month whole.
    const gamesToWrite =
      provider === 'chesscom' && maxGames !== 'all'
        ? newestGames(fetched.games, maxGames)
        : fetched.games
    const summary = await writeGames(
      linkId,
      provider,
      gamesToWrite,
      known,
      fetched.skipped,
      startedAt,
      params.onProgress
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