import { ChessApiError } from '@/lib/chess/api-error'
import { asApiError, jsonResponse } from '@/lib/chess/http'
import {
  findLinkId,
  listImportedGames,
  listTopOpenings,
  TIME_CLASSES,
} from '@/lib/sync/link-store'
import { resolveOwnerFromQuery } from '@/lib/sync/owner'
import type { TimeClass } from '@/lib/sync/types'

/**
 * The imported history, one page at a time.
 *
 * `force-dynamic` for the same reason as the rest of the feature, and one more: the count
 * and the list both change the moment an import finishes, so a page left in a cache would
 * disagree with the summary above it.
 */
export const dynamic = 'force-dynamic'

/** Games per page. Enough to scroll, few enough that the PGN does not dominate the payload. */
const MAX_PAGE_SIZE = 100
const DEFAULT_PAGE_SIZE = 25

function readInt(raw: string | null, fallback: number, min: number, max: number): number {
  const value = Number(raw)
  if (!Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.floor(value)))
}

export async function GET(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams
    const owner = resolveOwnerFromQuery(params)

    const provider = params.get('provider')
    if (provider !== 'lichess' && provider !== 'chesscom') {
      throw new ChessApiError(400, 'UNSUPPORTED_PROVIDER', 'این سرویس پشتیبانی نمی‌شود.')
    }

    const linkId = await findLinkId(owner.username, provider)
    if (!linkId) {
      throw new ChessApiError(404, 'LINK_NOT_FOUND', 'این حساب متصل نیست.')
    }

    const rawTimeClass = params.get('timeClass')
    let timeClass: TimeClass | null = null
    if (rawTimeClass) {
      const match = TIME_CLASSES.find((candidate) => candidate === rawTimeClass)
      if (!match) {
        throw new ChessApiError(400, 'INVALID_FILTER', 'دسته زمانی معتبر نیست.')
      }
      timeClass = match
    }

    const result = params.get('result')
    if (result && !['win', 'loss', 'draw'].includes(result)) {
      throw new ChessApiError(400, 'INVALID_FILTER', 'نتیجه معتبر نیست.')
    }

    const eco = params.get('eco')?.trim() || null

    const { games, total } = await listImportedGames(linkId, {
      limit: readInt(params.get('limit'), DEFAULT_PAGE_SIZE, 1, MAX_PAGE_SIZE),
      offset: readInt(params.get('offset'), 0, 0, 100_000),
      timeClass,
      eco,
      result,
    })

    // The opening breakdown is read once for the filters above the list and again for each
    // page of the list below it, and it is a count over rows this site already holds.
    const openings = await listTopOpenings(linkId)

    return jsonResponse({ provider, games, total, openings, timeClass, eco, result }, 200)
  } catch (error) {
    const apiError = asApiError(error)
    return jsonResponse({ error: { code: apiError.code, message: apiError.message } }, apiError.status)
  }
}