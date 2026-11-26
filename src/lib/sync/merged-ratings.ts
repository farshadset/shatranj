import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'

import { listLinkedAccounts } from './link-store'
import type { MergeableGame } from './merged-rating-math'
import type { TimeClass } from './types'

/**
 * The imported games of every link whose owner asked for them to count.
 *
 * Cached briefly because writing a merged rating reads the whole imported history, and a
 * burst of recomputes (an import finishing while the page refreshes) should not repeat it.
 * Thirty seconds is short enough that the next explicit action sees fresh rows, and the
 * invalidations below make the cache a convenience rather than a source of truth.
 */
const CACHE_TTL_MS = 30_000
const gamesCache = new Map<string, { at: number; games: MergeableGame[] }>()

/** Forgotten when what it reads changes underneath it: a toggle, an import, an unlink. */
export function invalidateMergedRatingGames(ownerUsername: string): void {
  gamesCache.delete(ownerUsername.toLowerCase())
}

/** One page of PostgREST's row cap, not a judgment about anyone's history. */
const READ_PAGE = 1000
const MAX_PAGES = 50

export async function readMergedRatingGames(ownerUsername: string): Promise<MergeableGame[]> {
  const key = ownerUsername.toLowerCase()
  const cached = gamesCache.get(key)
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.games

  const admin = getSupabaseAdmin()
  if (!admin) return []

  let links
  try {
    links = (await listLinkedAccounts(key)).filter((link) => link.mergeHistory)
  } catch (cause) {
    // The card still has the site-only rating to show; failing the whole profile read
    // over an optional enrichment would take the number away instead of leaving it.
    console.warn('[ratings] merged links could not be read:', cause)
    return []
  }

  const games: MergeableGame[] = []
  for (const link of links) {
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const { data, error } = await admin
        .from('imported_games')
        .select('played_at, time_class, result, rated, owner_rating')
        .eq('link_id', link.id)
        .not('played_at', 'is', null)
        .order('played_at', { ascending: true })
        .range(page * READ_PAGE, (page + 1) * READ_PAGE - 1)
      if (error) {
        console.warn('[ratings] imported games could not be read:', error.message)
        break
      }
      for (const row of data ?? []) {
        games.push({
          playedAt: row.played_at,
          timeClass: (row.time_class as TimeClass | null) ?? null,
          result: (row.result as MergeableGame['result']) ?? 'unknown',
          rated: row.rated,
          ownerRating: row.owner_rating,
        })
      }
      if (!data || data.length < READ_PAGE) break
      if (page === MAX_PAGES - 1) {
        console.warn(
          '[ratings] merged history stopped at',
          MAX_PAGES * READ_PAGE,
          'games for',
          link.provider,
        )
      }
    }
  }

  gamesCache.set(key, { at: Date.now(), games })
  return games
}
