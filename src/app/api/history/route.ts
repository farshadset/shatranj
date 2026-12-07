import { asApiError, jsonResponse } from '@/lib/chess/http'
import { playerSessionUsername } from '@/lib/auth/player-session-guard'
import { hydrateProfileStore } from '@/lib/profile/persistence'
import { getUserStore } from '@/lib/profile/user-store'
import { resolveClientId, resolveOwnerFromQuery } from '@/lib/sync/owner'
import { readHistory } from '@/lib/history/merge'
import { resolveViewer, type Viewer } from '@/lib/plans/entitlements'

/**
 * Everything the reader has played, on every board, newest first.
 *
 * `force-dynamic` because it is a reading of a live account rather than a page: the
 * interface asks for it whenever it is opened, and a cached answer would show a history
 * that stopped where the cache stopped.
 */
export const dynamic = 'force-dynamic'

const MAX_PAGE_SIZE = 100
const DEFAULT_PAGE_SIZE = 25

export async function GET(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams
    const owner = resolveOwnerFromQuery(params)
    const clientId = resolveClientId(params.get('clientId'))

    let viewer: Viewer
    if (owner.kind === 'account') {
      const [hydrationError, sessionUsername, resolvedViewer] = await Promise.all([
        hydrateProfileStore(),
        playerSessionUsername(request),
        resolveViewer(request, { username: owner.username, clientId }),
      ])
      if (hydrationError) {
        return hydrationError
      }
      if (
        !getUserStore().canViewGameHistory({
          username: owner.username,
          viewer: sessionUsername,
        })
      ) {
        return jsonResponse(
          {
            error: {
              code: 'GAME_HISTORY_PRIVATE',
              message: 'تاریخچه بازی‌های این کاربر برای شما قابل مشاهده نیست.',
            },
          },
          403
        )
      }
      viewer = resolvedViewer
    } else {
      viewer = await resolveViewer(request, { username: null, clientId })
    }

    const rawSource = params.get('source')
    const source =
      rawSource === 'site' || rawSource === 'lichess' || rawSource === 'chesscom' ? rawSource : null

    const rawResult = params.get('result')
    if (rawResult && !['win', 'loss', 'draw'].includes(rawResult)) {
      return jsonResponse({ error: { code: 'INVALID_FILTER', message: 'نتیجه معتبر نیست.' } }, 400)
    }

    const limit = clamp(params.get('limit'), DEFAULT_PAGE_SIZE, 1, MAX_PAGE_SIZE)
    const offset = clamp(params.get('offset'), 0, 0, 100_000)
    const since = historySince(viewer.entitlements.historyMonths)

    const history = await readHistory({
      owner,
      limit,
      offset,
      clientId,
      source,
      result: rawResult,
      since,
    })

    return jsonResponse(
      {
        owner,
        ...history,
        limit,
        offset,
        source,
        result: rawResult,
        since,
        plan: viewer.plan,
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

function clamp(raw: string | null, fallback: number, min: number, max: number): number {
  const value = Number(raw)
  if (!Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.floor(value)))
}

/** The first date a plan may show, or null when it may show everything. */
function historySince(months: number | null): string | null {
  if (months === null) return null
  const date = new Date()
  date.setUTCMonth(date.getUTCMonth() - months)
  return date.toISOString()
}