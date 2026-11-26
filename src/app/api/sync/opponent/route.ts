import { ChessApiError } from '@/lib/chess/api-error'
import { asApiError, jsonResponse } from '@/lib/chess/http'
import { findLinkId, readOpponentRecord } from '@/lib/sync/link-store'
import { resolveOwnerFromQuery } from '@/lib/sync/owner'
import {
  assertChesscomUsername,
  fetchChesscomProfile,
  fetchChesscomStats,
} from '@/lib/sync/providers/chesscom'
import { fetchLichessPublicProfile } from '@/lib/sync/providers/lichess'
import type {
  LinkedAccountProfile,
  LinkedRating,
  SyncProvider,
  TimeClass,
} from '@/lib/sync/types'

/**
 * What the opponent card needs about one name on the other side of a game.
 *
 * The record comes from the imported rows; the profile and current ratings come from the
 * provider's public API. They are kept together because the card reads them as one answer,
 * and a profile that is momentarily unavailable must not take the record down with it.
 */
export const dynamic = 'force-dynamic'

interface ProviderProfile {
  profile: LinkedAccountProfile
  ratings: Partial<Record<TimeClass, LinkedRating>>
  totalGames: number | null
  profileUrl: string
}

interface CachedProfile {
  expiresAt: number
  value: ProviderProfile
}

const PROFILE_CACHE_MS = 5 * 60 * 1000
const profileCache = new Map<string, CachedProfile>()

function fallbackProfileUrl(provider: SyncProvider, username: string): string {
  return provider === 'lichess'
    ? `https://lichess.org/@/${encodeURIComponent(username)}`
    : `https://www.chess.com/member/${encodeURIComponent(username)}`
}

async function readProviderProfile(
  provider: SyncProvider,
  rawUsername: string
): Promise<ProviderProfile> {
  const cacheKey = `${provider}:${rawUsername.trim().toLowerCase()}`
  const cached = profileCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value
  }

  let value: ProviderProfile
  if (provider === 'chesscom') {
    const username = assertChesscomUsername(rawUsername)
    const [{ profile }, stats] = await Promise.all([
      fetchChesscomProfile(username),
      fetchChesscomStats(username),
    ])
    value = {
      profile,
      ratings: stats.ratings,
      totalGames: stats.totalGames,
      profileUrl: `https://www.chess.com/member/${encodeURIComponent(profile.username)}`,
    }
  } else {
    value = await fetchLichessPublicProfile(rawUsername)
  }

  profileCache.set(cacheKey, { expiresAt: Date.now() + PROFILE_CACHE_MS, value })
  return value
}

export async function GET(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams
    const owner = resolveOwnerFromQuery(params)

    const provider = params.get('provider')
    if (provider !== 'lichess' && provider !== 'chesscom') {
      throw new ChessApiError(400, 'UNSUPPORTED_PROVIDER', 'این سرویس پشتیبانی نمی‌شود.')
    }

    const username = (params.get('username') ?? '').trim()
    if (!username) {
      throw new ChessApiError(400, 'INVALID_USERNAME', 'نام کاربری الزامی است.')
    }

    const linkId = await findLinkId(owner.username, provider)
    if (!linkId) {
      throw new ChessApiError(404, 'LINK_NOT_FOUND', 'این حساب متصل نیست.')
    }

    const record = await readOpponentRecord(linkId, username)
    let external: ProviderProfile | null = null
    let profileError: string | null = null
    try {
      external = await readProviderProfile(provider, username)
    } catch (error) {
      profileError = asApiError(error).message
    }

    return jsonResponse(
      {
        provider,
        username: external?.profile.username ?? username,
        profile: external?.profile ?? null,
        ratings: external?.ratings ?? {},
        totalGames: external?.totalGames ?? null,
        record,
        profileUrl: external?.profileUrl ?? fallbackProfileUrl(provider, username),
        profileError,
      },
      200
    )
  } catch (error) {
    const apiError = asApiError(error)
    return jsonResponse(
      { error: { code: apiError.code, message: apiError.message } },
      apiError.status
    )
  }
}
