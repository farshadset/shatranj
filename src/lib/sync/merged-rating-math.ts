import type { TimeClass } from './types'

/**
 * Counting a player's imported games in the profile without re-rating them.
 *
 * chess.com and lichess already rated every imported game. Replaying those results
 * through this site's Elo would invent a second number for games that already have
 * one, and the player would see two different ratings for the same bullet history.
 * So this module takes the provider's own rating at face value: the current rating
 * from the link, the per-game points the provider recorded for the wave, and the
 * provider's game count. Our Elo is left for the games actually played here.
 *
 * The provider categories that have a card here are merged (`correspondence` lands
 * on Daily, which this site treats as correspondence). Classical has no card, so its
 * games stay in the imported list and its rating is not grafted onto Rapid.
 *
 * Pure and database-free so the arithmetic can be tested on its own.
 */

export const PROFILE_CATEGORIES = ['bullet', 'blitz', 'rapid', 'daily'] as const

export type ProfileCategory = (typeof PROFILE_CATEGORIES)[number]

export interface MergeableGame {
  playedAt: string | null
  timeClass: TimeClass | null
  result: 'win' | 'loss' | 'draw' | 'unknown'
  rated: boolean | null
  /** The rating the provider gave this player around that game. */
  ownerRating: number | null
}

/** A link's current provider ratings, as stored on `account_links.ratings`. */
export interface ProviderLinkRatings {
  ratings: Partial<Record<TimeClass, { rating: number; games: number }>>
}

export interface ProviderCategoryHistory {
  category: ProfileCategory
  history: number[]
  historyDates: string[]
}

/**
 * The card a provider clock belongs to here. Correspondence is Daily, because that
 * is what this site's Daily is; classical is deliberately absent (no card exists).
 */
export function landingCategory(timeClass: TimeClass | null): ProfileCategory | null {
  if (timeClass === 'bullet' || timeClass === 'blitz' || timeClass === 'rapid') return timeClass
  if (timeClass === 'daily' || timeClass === 'correspondence') return 'daily'
  return null
}

function isRatedGame(game: MergeableGame): boolean {
  if (game.rated !== true) return false
  if (game.result === 'unknown') return false
  if (!game.playedAt || !Number.isFinite(Date.parse(game.playedAt))) return false
  return game.timeClass != null && landingCategory(game.timeClass) != null
}

/**
 * The provider's own per-game rating points, grouped by the card they belong to.
 *
 * The last point is the rating the provider recorded around the player's latest
 * imported game in that category, not a number computed here. Games without a
 * provider rating add nothing to the wave; they are still counted by the provider's
 * own game count.
 */
export function providerRatingHistory(games: MergeableGame[]): ProviderCategoryHistory[] {
  const buckets = new Map<ProfileCategory, Array<{ at: number; rating: number; date: string }>>()

  for (const game of games) {
    if (!isRatedGame(game)) continue
    const category = landingCategory(game.timeClass)
    if (!category) continue
    if (game.ownerRating === null || !Number.isFinite(game.ownerRating)) continue
    const at = Date.parse(game.playedAt ?? '')
    if (!Number.isFinite(at)) continue
    const point = {
      at,
      rating: Math.max(1, Math.round(game.ownerRating)),
      date: new Date(at).toISOString(),
    }
    const bucket = buckets.get(category)
    if (bucket) bucket.push(point)
    else buckets.set(category, [point])
  }

  return PROFILE_CATEGORIES.flatMap((category) => {
    const bucket = buckets.get(category)
    if (!bucket || bucket.length === 0) return []
    bucket.sort((a, b) => a.at - b.at)
    return [
      {
        category,
        history: bucket.map((point) => point.rating),
        historyDates: bucket.map((point) => point.date),
      },
    ]
  })
}

/**
 * One card after the provider's number is put on top of the site's own games.
 *
 * With no games played here the answer is exactly the provider's rating: there is no
 * site result to rate, so there is nothing to add. Once there are site games, the
 * amount those moved the player above the 1200 start is kept as an offset, which is
 * the part our Elo is responsible for. `delta` and `extraGames` are what the stored
 * row gained, so removing the merge can restore the site-only row exactly.
 */
export function mergeWithProvider(
  site: { rating: number; gamesPlayed: number },
  provider: { rating: number; games: number } | null,
  startingRating: number
): { rating: number; gamesPlayed: number; delta: number; extraGames: number } {
  if (!provider) {
    return { ...site, delta: 0, extraGames: 0 }
  }

  const siteOffset = site.gamesPlayed > 0 ? site.rating - startingRating : 0
  const rating = Math.max(1, Math.round(provider.rating + siteOffset))

  return {
    rating,
    gamesPlayed: provider.games + site.gamesPlayed,
    delta: rating - site.rating,
    extraGames: provider.games,
  }
}

/**
 * The provider's current rating for one card, and every rated game behind it.
 *
 * Daily falls back to correspondence when the provider has no daily ladder. When
 * several linked providers rate the same category, the rating belongs to the one with
 * more games — it is still a provider's own number, and the more active history is the
 * better description of the player's level — while the count includes every provider's
 * games, because they are all games the player actually played.
 */
export function pickProviderCategory(
  sources: ProviderLinkRatings[],
  category: ProfileCategory
): { rating: number; games: number } | null {
  const candidates: Array<{ rating: number; games: number }> = []

  for (const source of sources) {
    const exact = source.ratings[category]
    if (exact && exact.games > 0 && Number.isFinite(exact.rating)) {
      candidates.push({ rating: exact.rating, games: exact.games })
    }
    if (category === 'daily') {
      const correspondence = source.ratings.correspondence
      if (correspondence && correspondence.games > 0 && Number.isFinite(correspondence.rating)) {
        candidates.push({ rating: correspondence.rating, games: correspondence.games })
      }
    }
  }

  if (candidates.length === 0) return null

  const anchor = candidates.reduce((best, entry) => (entry.games > best.games ? entry : best))
  return {
    rating: anchor.rating,
    games: candidates.reduce((sum, entry) => sum + entry.games, 0),
  }
}

/**
 * The single number matchmaking reads.
 *
 * There is no provider-wide rating — every number belongs to a ladder. The card the
 * player has played most on is used as the anchor, so the site's global rating
 * follows the pool they actually live in. The game count is the sum of every merged
 * ladder, which is the total number of games the providers rated.
 */
export function pickProviderOverall(
  sources: ProviderLinkRatings[]
): { rating: number; gamesPlayed: number } | null {
  const picked = PROFILE_CATEGORIES.map((category) => pickProviderCategory(sources, category))
    .filter((entry): entry is { rating: number; games: number } => entry !== null)

  if (picked.length === 0) return null

  const anchor = picked.reduce((best, entry) => (entry.games > best.games ? entry : best))
  return {
    rating: anchor.rating,
    gamesPlayed: picked.reduce((sum, entry) => sum + entry.games, 0),
  }
}
