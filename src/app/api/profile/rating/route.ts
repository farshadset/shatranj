import { asApiError, jsonResponse, parseJson } from '@/lib/chess/http'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { seedGuestRating } from '@/lib/chess/supabase-game-store'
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
    const body = await parseJson<{ clientId?: string; rating?: number }>(request)
    const clientId = (body.clientId ?? '').trim()
    const rating = Number(body.rating)

    if (clientId.length < 3) {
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

    await seedGuestRating(clientId, rating)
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
  return jsonResponse(
    {
      rating: row?.rating ?? null,
      gamesPlayed: row?.games_played ?? null,
      ratingKey: row?.rating_key ?? null,
    },
    200
  )
}