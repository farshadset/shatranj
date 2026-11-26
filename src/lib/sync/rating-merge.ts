import { DEFAULT_STARTING_RATING } from '@/lib/chess/elo'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'

import { listLinkedAccounts } from './link-store'
import {
  PROFILE_CATEGORIES,
  mergeWithProvider,
  pickProviderCategory,
  pickProviderOverall,
  providerRatingHistory,
  type ProfileCategory,
  type ProviderLinkRatings,
} from './merged-rating-math'
import { readMergedRatingGames } from './merged-ratings'

/**
 * Writes the merged rating, so it is the number every part of the site reads.
 *
 * The merge is not a second calculation over imported results. The provider already
 * rated each of those games, so its current rating for the ladder is taken as-is and
 * the site's stored rating becomes that number. Our own Elo contributes only the
 * games played here: once the player has site games, their site-only rating above the
 * 1200 starting point is kept as an offset on top of the provider's number, so the
 * games that this site rated still count the way this site rates them.
 *
 * Turning the merge off restores the site-only row from `player_rating_merge_adjustments`
 * rather than guessing: the adjustment records exactly what was added, and it is
 * re-read before every recompute so repeated imports and toggles do not drift.
 */

interface BaseCategory {
  category: ProfileCategory
  rating: number
  gamesPlayed: number
}

interface Adjustment {
  delta: number
  extraGames: number
}

type AdjustmentCategory = ProfileCategory | 'global'

interface MergeAdjustmentPayload {
  category: AdjustmentCategory
  delta: number
  extraGames: number
}

interface ImportedHistoryPoint {
  category: ProfileCategory
  rating: number
  room_id: string
  recorded_at: string
}

const ADJUSTMENTS_TABLE = 'player_rating_merge_adjustments'

function asAdjustmentCategory(value: string): AdjustmentCategory | null {
  if (value === 'global') return 'global'
  if ((PROFILE_CATEGORIES as readonly string[]).includes(value)) return value as ProfileCategory
  return null
}

async function readAdjustments(
  admin: NonNullable<ReturnType<typeof getSupabaseAdmin>>,
  playerKey: string
): Promise<Map<AdjustmentCategory, Adjustment>> {
  const adjustments = new Map<AdjustmentCategory, Adjustment>()
  const { data, error } = await admin
    .from(ADJUSTMENTS_TABLE as never)
    .select('category, delta, extra_games')
    .eq('player_key', playerKey)
  if (error) {
    // Before the migration the table does not exist. The merge is then simply off,
    // which is the same state as a player who never turned it on.
    console.warn('[ratings] merge adjustments could not be read:', error.message)
    return adjustments
  }
  for (const row of ((data ?? []) as unknown) as Array<{
    category: string
    delta: number | null
    extra_games: number | null
  }>) {
    const category = asAdjustmentCategory(row.category)
    if (!category) continue
    adjustments.set(category, {
      delta: Number(row.delta) || 0,
      extraGames: Math.max(0, Number(row.extra_games) || 0),
    })
  }
  return adjustments
}

/**
 * Recomputes one owner's stored rating from their merge-enabled links.
 *
 * Safe to call after any event that changes either side: a toggle, an import finishing,
 * a catch-up, an unlink, a provider refresh. With no merge-enabled links it reverts,
 * which is why unlink and "merge off" do not need a separate code path.
 *
 * Returns whether anything was written. A failed read is logged and leaves the stored
 * rows alone — a rating that is a refresh behind is better than a cleared one.
 */
export async function recomputeMergedRatings(ownerUsername: string): Promise<boolean> {
  const admin = getSupabaseAdmin()
  if (!admin) return false

  const key = ownerUsername.trim().toLowerCase()
  if (!key) return false

  const { data: profileData, error: profileError } = await admin
    .from('profiles')
    .select('rating, games_played, rating_key')
    .eq('normalized_username', key)
    .maybeSingle()

  if (profileError) {
    console.warn('[ratings] profile could not be read for merge:', profileError.message)
    return false
  }

  const profile = profileData as {
    rating: number | null
    games_played: number | null
    rating_key: string | null
  } | null

  // Guests have no profile row to move; their Elo is not what the profile cards show.
  if (!profile?.rating_key) return false

  const playerKey = `u:${profile.rating_key}`

  let links
  try {
    links = (await listLinkedAccounts(key)).filter((link) => link.mergeHistory)
  } catch (cause) {
    console.warn('[ratings] merge links could not be read:', cause)
    return false
  }

  const sources: ProviderLinkRatings[] = links.map((link) => ({ ratings: link.ratings }))
  const adjustments = await readAdjustments(admin, playerKey)

  const globalAdjustment = adjustments.get('global')
  const baseGlobal = {
    rating: (profile.rating ?? DEFAULT_STARTING_RATING) - (globalAdjustment?.delta ?? 0),
    gamesPlayed: Math.max(0, (profile.games_played ?? 0) - (globalAdjustment?.extraGames ?? 0)),
  }

  const { data: categoryData, error: categoryError } = await admin
    .from('player_category_ratings' as never)
    .select('category, rating, games_played')
    .eq('player_key', playerKey)

  if (categoryError) {
    console.warn('[ratings] category rows could not be read for merge:', categoryError.message)
    return false
  }

  const storedCategories = new Map<string, { rating: number; gamesPlayed: number }>()
  for (const row of ((categoryData ?? []) as unknown) as Array<{
    category: string
    rating: number | null
    games_played: number | null
  }>) {
    storedCategories.set(row.category, {
      rating: Number(row.rating) || DEFAULT_STARTING_RATING,
      gamesPlayed: Math.max(0, Number(row.games_played) || 0),
    })
  }

  const baseCategories: BaseCategory[] = PROFILE_CATEGORIES.map((category) => {
    const stored = storedCategories.get(category)
    const adjustment = adjustments.get(category)
    return {
      category,
      rating: (stored?.rating ?? DEFAULT_STARTING_RATING) - (adjustment?.delta ?? 0),
      gamesPlayed: Math.max(0, (stored?.gamesPlayed ?? 0) - (adjustment?.extraGames ?? 0)),
    }
  })

  const overall = links.length > 0 ? pickProviderOverall(sources) : null
  const picks = links.length > 0
    ? baseCategories.map((base) => pickProviderCategory(sources, base.category))
    : []

  const anyProvider = overall !== null || picks.some((pick) => pick !== null)

  let mergedGlobal = { ...baseGlobal }
  const mergedCategories: BaseCategory[] = []
  const nextAdjustments: MergeAdjustmentPayload[] = []
  const importedPoints: ImportedHistoryPoint[] = []

  if (anyProvider) {
    const providerHistory = providerRatingHistory(await readMergedRatingGames(key))
    const historyByCategory = new Map(providerHistory.map((entry) => [entry.category, entry]))

    for (let index = 0; index < baseCategories.length; index += 1) {
      const base = baseCategories[index]
      const provider = picks[index]
      const merged = mergeWithProvider(base, provider, DEFAULT_STARTING_RATING)

      mergedCategories.push({
        category: base.category,
        rating: merged.rating,
        gamesPlayed: merged.gamesPlayed,
      })

      if (!provider) continue

      nextAdjustments.push({
        category: base.category,
        delta: merged.delta,
        extraGames: merged.extraGames,
      })

      const history = historyByCategory.get(base.category)
      if (!history) continue
      // The wave is the provider's own points, untouched. Our Elo never rated them.
      for (let point = 0; point < history.history.length; point += 1) {
        const recordedAt = history.historyDates[point]
        if (!recordedAt) continue
        importedPoints.push({
          category: base.category,
          rating: history.history[point],
          room_id: `imported:${base.category}`,
          recorded_at: recordedAt,
        })
      }
    }

    if (overall) {
      const merged = mergeWithProvider(
        baseGlobal,
        { rating: overall.rating, games: overall.gamesPlayed },
        DEFAULT_STARTING_RATING
      )
      mergedGlobal = { rating: merged.rating, gamesPlayed: merged.gamesPlayed }
      nextAdjustments.push({
        category: 'global',
        delta: merged.delta,
        extraGames: merged.extraGames,
      })
    }
  } else {
    // Merge off: write the restored rows even though nothing was merged this pass.
    // The global row is written unconditionally below; the categories need the same
    // treatment or they would keep the contribution that was just removed.
    mergedCategories.push(...baseCategories)
  }

  const { error: applyError } = await admin.rpc(
    'apply_rating_merge' as never,
    {
      p_player_key: playerKey,
      p_global_rating: mergedGlobal.rating,
      p_global_games: mergedGlobal.gamesPlayed,
      p_categories: mergedCategories.map((category) => ({
        category: category.category,
        rating: category.rating,
        games_played: category.gamesPlayed,
      })),
      p_adjustments: nextAdjustments.map((adjustment) => ({
        category: adjustment.category,
        delta: adjustment.delta,
        extra_games: adjustment.extraGames,
      })),
      p_imported_history: anyProvider ? importedPoints : [],
    } as never
  )

  if (applyError) {
    console.warn('[ratings] merged rating could not be written:', applyError.message)
    return false
  }

  return true
}
