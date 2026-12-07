import { asApiError, jsonResponse, parseJson } from '@/lib/chess/http'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import {
  seedGuestRating,
  seedProfileStartingRating,
} from '@/lib/chess/supabase-game-store'
import { DEFAULT_STARTING_RATING } from '@/lib/chess/elo'

/**
 * Reads or seeds a player's Elo rating.
 *
 * Seeding is only ever allowed once per guest, and only before their first rated
 * game; the database enforces that with `on conflict do nothing`, so this route
 * cannot be used to hand an established player a fresh rating. It answers 200
 * either way so a client can call it without caring whether it took effect.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await parseJson<{
      clientId?: string
      ratingKey?: string
      rating?: number
    }>(request)
    const clientId = (body.clientId ?? '').trim()
    const ratingKey = (body.ratingKey ?? '').trim()
    const rating = Number(body.rating)

    if (clientId.length < 3 && !ratingKey) {
      return jsonResponse({ ok: false, reason: 'INVALID_CLIENT' }, 400)
    }
    if (!Number.isFinite(rating) || rating < 100 || rating > 3000) {
      return jsonResponse({ ok: false, reason: 'INVALID_RATING' }, 400)
    }
    if (!getSupabaseAdmin()) {
      // Ratings are optional. Without a database there is nowhere to store one,
      // so the caller falls back to the default starting rating.
      return jsonResponse({ ok: false, reason: 'PERSISTENCE_UNAVAILABLE' }, 200)
    }

    // A signed-in account answers identically, but its rating lives on the
    // profile, keyed by the rating key, so the seed goes where the Elo it starts
    // actually sits. The seat the seed refuses is checked server-side: either
    // path can only take effect before a rated game.
    if (ratingKey) {
      await seedProfileStartingRating(ratingKey, rating)
    } else {
      await seedGuestRating(clientId, rating)
    }
    return jsonResponse({ ok: true }, 200)
  } catch (error: unknown) {
    const apiError = asApiError(error)
    return jsonResponse({ error: { code: apiError.code, message: apiError.message } }, apiError.status)
  }
}

/**
 * GET ?username=...  -> that profile's rating and its permanent rating key
 * GET                -> the rating a guest starts from if they never answer
 */
export async function GET(request: Request): Promise<Response> {
  const username = (new URL(request.url).searchParams.get('username') ?? '').trim()
  if (!username) {
    return jsonResponse({ defaultRating: DEFAULT_STARTING_RATING }, 200)
  }

  const admin = getSupabaseAdmin()
  if (!admin) {
    return jsonResponse({ error: { code: 'PERSISTENCE_UNAVAILABLE', message: 'Ratings are unavailable.' } }, 200)
  }

  const { data, error } = await admin
    .from('profiles')
    .select('rating, games_played, rating_key')
    .eq('normalized_username', username.toLowerCase())
    .maybeSingle()
  if (error) {
    // Before the migration the columns do not exist; the caller treats this as
    // "no rating yet" rather than an error.
    return jsonResponse({ rating: null, ratingKey: null }, 200)
  }

  const row = data as { rating: number; games_played: number; rating_key: string | null } | null

  // Per-category Elo series (bullet/blitz/rapid/daily) for the profile cards.
  // The rows already contain the merge when it is on: recomputeMergedRatings writes
  // them, and imported chart points live in the history table beside our own.
  let categories: Array<{
    category: string
    rating: number
    gamesPlayed: number
    change: number
    history: number[]
    historyDates: string[]
  }> = []
  let views = 0
  // True once the anti-cheat system has formally warned this account. The same
  // definition containment uses to stop its games moving rating, so a public mark
  // and a private restriction can never disagree.
  let flagged = false
  const ratingKey = row?.rating_key ?? null
  if (ratingKey) {
    const playerKey = `u:${ratingKey}`
    // These reads depend only on the rating key. Awaiting them one by one
    // made the hottest public route several sequential database round trips.
    const [categoryResult, historyResult, viewResult, strengthResult] = await Promise.all([
      admin.rpc('get_category_ratings', { p_player_key: playerKey }),
      // Every recorded rating point per category, oldest first — the sparkline input.
      // The RPC filters by age; a century is its "all" (the history starts with the site).
      admin.rpc('get_category_rating_history', {
        p_player_key: playerKey,
        p_days: 36500,
      }),
      // How many times other users have looked at this profile.
      admin.rpc('get_profile_views', { p_player_key: playerKey }),
      // Fair-play standing for the mark beside the rating. A missing row is an
      // unmarked player, not an error; a failed read leaves the player unmarked
      // rather than showing a question mark nobody earned.
      admin
        .from('player_strength_profiles')
        .select('warnings_issued')
        .eq('player_key', playerKey)
        .maybeSingle(),
    ])
    if (!strengthResult.error) {
      const warnings =
        ((strengthResult.data as { warnings_issued?: number } | null)?.warnings_issued ?? 0)
      flagged = warnings > 0
    }
    const { data: categoryRows, error: categoryError } = categoryResult
    const { data: historyRows, error: historyError } = historyResult
    const history = new Map<string, number[]>()
    const historyDates = new Map<string, string[]>()
    if (!historyError && Array.isArray(historyRows)) {
      for (const historyRow of historyRows) {
        const points = history.get(historyRow.category) ?? []
        const dates = historyDates.get(historyRow.category) ?? []
        points.push(historyRow.rating)
        dates.push(historyRow.recorded_at)
        history.set(historyRow.category, points)
        historyDates.set(historyRow.category, dates)
      }
    }
    if (!categoryError && Array.isArray(categoryRows)) {
      categories = categoryRows.map((entry) => {
        const points = history.get(entry.category) ?? []
        const dates = historyDates.get(entry.category) ?? []
        const change = points.length >= 2 ? points[points.length - 1] - points[0] : 0
        return {
          category: entry.category,
          rating: typeof entry.rating === 'number' ? entry.rating : 1200,
          gamesPlayed: typeof entry.games_played === 'number' ? entry.games_played : 0,
          change: Number.isFinite(change) ? change : 0,
          history: points,
          historyDates: dates,
        }
      })
    }

    const { data: viewCount, error: viewsError } = viewResult
    if (!viewsError && typeof viewCount === 'number' && Number.isFinite(viewCount)) {
      views = viewCount
    }
  }

  return jsonResponse(
    {
      rating: row?.rating ?? null,
      gamesPlayed: row?.games_played ?? null,
      ratingKey,
      views,
      flagged,
      categories,
    },
    200
  )
}