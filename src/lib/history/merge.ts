import { ChessApiError } from '@/lib/chess/http'
import { listImportedGames, listLinkedAccounts } from '@/lib/sync/link-store'
import type { SyncOwner } from '@/lib/sync/owner'
import type { ImportedGame } from '@/lib/sync/types'
import { listSiteHeadToHead, listSiteHistory, resolveSiteIdentities } from './site-games'
import { isStale, mergeHistory, type HistoryEntry, type HistoryTotals } from './types'
import { formatPgnTimeControl } from './site-games'

/**
 * A player's whole chess life in one list: the boards they play here and the two they
 * play elsewhere, interleaved by date.
 *
 * The merge is done here rather than in the interface because the two sources have
 * different ways of paging and filtering, and a browser cannot merge a page of one with a
 * page of the other into a list that is genuinely sorted. Merging per source and then
 * combining is what makes "the twenty most recent games across everything" mean what it
 * says.
 */

/** One provider's cached game, in the list's own shape. */
function toEntry(game: ImportedGame): HistoryEntry {
  return {
    id: game.externalGameId,
    source: game.provider,
    playedAt: game.playedAt,
    result: game.result,
    playerColor: game.ownerColor,
    opponentUsername: game.opponentUsername,
    opponentRating: game.opponentRating,
    playerRating: game.ownerRating,
    // The providers' archives do not carry per-game rating changes.
    opponentRatingDelta: null,
    playerRatingDelta: null,
    timeClass: game.timeClass,
    // Seconds are what the providers' own export spells, minutes are what this
    // history shows; the raw string is kept out of the row rather than out of the table.
    timeControl: formatPgnTimeControl(game.timeControl),
    rated: game.rated,
    url: game.url,
    opening: game.opening,
    eco: game.eco,
    accuracy: game.accuracy,
    moveCount: game.moveCount,
    // The providers' rows keep no ending method — their PGN held it only at
    // import time and there is no column for it.
    termination: null,
    // The imported caches keep metadata only — no plies, no position — so the
    // preview panel has nothing to draw until a read asks the provider again.
    lastFen: null,
  }
}

export interface HistoryQuery {
  owner: SyncOwner
  limit: number
  offset: number
  /** The browser's own id, so guest games made here survive a later sign-up. */
  clientId?: string | null
  /** Set to keep one board and drop the rest. */
  source?: 'site' | SyncProviderFilter | null
  result?: string | null
  /** The earliest date the plan may show; null for the whole record. */
  since?: string | null
}

type SyncProviderFilter = 'lichess' | 'chesscom'

export interface HistoryResult {
  entries: HistoryEntry[]
  totals: HistoryTotals
  /**
   * The life score against each opponent per clock, from our board's own games.
   * Providers keep no such scoreboard, so this is a site-only record; the
   * interface hides a pair whose two sides never met more than once.
   */
  headToHead: Array<{
    opponent: string
    timeClass: string
    playerPoints: number
    opponentPoints: number
    games: number
  }>
  /**
   * Which links could be brought further up to date, and when they were last read.
   *
   * Reported so the interface can offer a refresh and say why, rather than deciding to
   * spend somebody else's bandwidth on a page load without telling anybody.
   */
  staleness: Array<{ provider: SyncProviderFilter; lastImportedAt: string | null; stale: boolean }>
}

/**
 * A page of the merged history.
 *
 * Each source is read with the same limit and offset it would have been read with alone,
 * then the three are merged and cut. Over-reading is deliberate: a source whose twenty
 * newest games are all older than another source's does not need to be walked further
 * than that, and asking each one for `limit + offset` is what lets the merged page be
 * correct without reading anybody's whole history.
 */
export async function readHistory(query: HistoryQuery): Promise<HistoryResult> {
  const wanted = Math.max(1, query.limit)
  const perSource = query.offset + wanted

  // Only links their owner chose to count. The sync screen still shows everything each
  // link has imported; what is gated here is the claim that those games are this player's
  // own record, which the checkbox on that screen turns on per link.
  const [allLinks, playerIds] = await Promise.all([
    listLinkedAccounts(query.owner.username),
    resolveSiteIdentities(query.owner, query.clientId ?? null),
  ])
  const links = allLinks.filter((link) => link.mergeHistory)

  const sitePromise =
    playerIds.length > 0
      ? listSiteHistory({ playerIds }, perSource, 0, query.result, query.since)
      : Promise.resolve({ entries: [] as HistoryEntry[], total: 0 })

  const headPromise =
    playerIds.length > 0
      ? listSiteHeadToHead({ playerIds }, query.since)
      : Promise.resolve([])

  // Every linked platform is counted whatever `source` says. The tiles above the list say
  // how much is on each board, and a tile that changed its number because it had just been
  // clicked would be a tile reporting on the filter rather than on the history.
  const providerReads = links.map(async (link) => ({
    provider: link.provider,
    lastImportedAt: link.lastImportedAt,
    stale: isStale(link.lastImportedAt),
    read: await listImportedGames(link.id, {
      // One row rather than none: a limit of zero would ask PostgREST for an empty range,
      // and the row thrown away here costs nothing next to the count that comes with it.
      limit: query.source && query.source !== link.provider ? 1 : perSource,
      offset: 0,
      result: query.result,
      since: query.since,
    }),
  }))

  const [site, providers, headToHead] = await Promise.all([
    sitePromise,
    Promise.all(providerReads),
    headPromise,
  ])

  const visible = (source: HistoryEntry['source']) => !query.source || query.source === source

  const merged = mergeHistory(
    visible('site') ? site.entries : [],
    providers.flatMap((provider) =>
      provider.read.games.filter((game) => visible(provider.provider)).map(toEntry)
    )
  )

  return {
    entries: merged.slice(query.offset, query.offset + wanted),
    totals: countTotals(
      {
        site: site.total,
        ...Object.fromEntries(providers.map((p) => [p.provider, p.read.total])),
      },
      query.source
    ),
    headToHead,
    staleness: providers.map((provider) => ({
      provider: provider.provider,
      lastImportedAt: provider.lastImportedAt,
      stale: provider.stale,
    })),
  }
}

function countTotals(
  counts: Partial<Record<HistoryEntry['source'], number>>,
  source?: HistoryQuery['source']
): HistoryTotals {
  const bySource: HistoryTotals['bySource'] = {
    site: counts.site ?? 0,
    lichess: counts.lichess ?? 0,
    chesscom: counts.chesscom ?? 0,
  }
  return {
    all: source ? bySource[source] : bySource.site + bySource.lichess + bySource.chesscom,
    bySource,
  }
}