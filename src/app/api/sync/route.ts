import { ChessApiError } from '@/lib/chess/api-error'
import { asApiError, jsonResponse, parseJson } from '@/lib/chess/http'
import { isTokenEncryptionAvailable } from '@/lib/sync/crypto'
import { refreshProfile, runImport } from '@/lib/sync/import'
import {
  DEFAULT_IMPORT_GAMES,
  listLinkedAccounts,
  unlinkAccount,
  upsertLinkedAccount,
} from '@/lib/sync/link-store'
import { resolveOwner } from '@/lib/sync/owner'
import { createPkceAttempt, savePkceAttempt } from '@/lib/sync/oauth-state'
import {
  assertChesscomUsername,
  fetchChesscomProfile,
  fetchChesscomStats,
} from '@/lib/sync/providers/chesscom'
import { buildLichessAuthorizeUrl, lichessClientId } from '@/lib/sync/providers/lichess'
import type { SyncProvider } from '@/lib/sync/types'

/**
 * The account sync endpoint: what is linked, and the four things a reader can do about it.
 *
 * `force-dynamic` because every answer here is about somebody's live history. A cached
 * one would show a rating from yesterday and an import that never happened.
 */
export const dynamic = 'force-dynamic'

function assertProvider(value: unknown): SyncProvider {
  if (value === 'lichess' || value === 'chesscom') return value
  throw new ChessApiError(400, 'UNSUPPORTED_PROVIDER', 'این سرویس پشتیبانی نمی‌شود.')
}

/**
 * How much a background catch-up reads.
 *
 * A catch-up exists to fill the gap since the last one, and the gap is normally a handful
 * of games. Reading a few hundred costs about the same as reading ten and leaves room for
 * a reader who has not opened the page in a month, which is the case this endpoint exists
 * for.
 */
const CATCH_UP_GAMES = 100

/**
 * What the interface is allowed to promise before it offers either button.
 *
 * Reported rather than assumed, because the two platforms are not in the same state: a
 * lichess link needs a token encrypted at rest, and a chess.com link needs nothing but a
 * database to sit in.
 */
export async function GET(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams
    const owner = resolveOwner(params.get('owner'), params.get('ownerKind'))

    const links = await listLinkedAccounts(owner.username)

    return jsonResponse(
      {
        owner,
        links,
        capabilities: {
          lichess: {
            available: isTokenEncryptionAvailable(),
            clientId: lichessClientId(),
          },
          chesscom: { available: true },
        },
        defaults: { importGames: DEFAULT_IMPORT_GAMES },
      },
      200
    )
  } catch (error) {
    const apiError = asApiError(error)
    return jsonResponse({ error: { code: apiError.code, message: apiError.message } }, apiError.status)
  }
}

interface SyncRequestBody {
  action?: string
  owner?: string
  ownerKind?: string
  provider?: string
  username?: string
  maxGames?: number
}

/**
 * One endpoint, four actions.
 *
 * Split into four routes instead, because they share nothing but the owner and the
 * provider name — but a browser talking to one address is easier to reason about than
 * four, and the actions are mutually exclusive by construction here.
 */
export async function POST(request: Request): Promise<Response> {
  let body: SyncRequestBody
  try {
    body = await parseJson<SyncRequestBody>(request)
  } catch (error) {
    const apiError = asApiError(error)
    return jsonResponse({ error: { code: apiError.code, message: apiError.message } }, apiError.status)
  }

  try {
    const owner = resolveOwner(body.owner, body.ownerKind)

    switch (body.action) {
      case 'lichess-authorize':
        return startLichessAuthorize(request, owner.username, owner.kind)
      case 'link-chesscom':
        return jsonResponse(await linkChesscom(owner.username, owner.kind, body.username), 200)
      case 'refresh': {
        const provider = assertProvider(body.provider)
        await refreshProfile(owner.username, provider)
        return jsonResponse({ ok: true, provider }, 200)
      }
      case 'import': {
        const provider = assertProvider(body.provider)
        const summary = await runImport({
          ownerUsername: owner.username,
          provider,
          maxGames: body.maxGames,
        })
        return jsonResponse({ ok: true, summary }, 200)
      }
      case 'unlink': {
        const provider = assertProvider(body.provider)
        await unlinkAccount(owner.username, provider)
        return jsonResponse({ ok: true, provider }, 200)
      }
      /**
       * Brings one platform's history up to date, and nothing else.
       *
       * This is what the history screen calls when it notices a link has gone stale, so
       * the fetching is on the reader's timetable rather than on a schedule nobody chose.
       * It is the same code path as the import button; what changed is who decides to run
       * it, not what it does.
       */
      case 'catch-up': {
        const provider = assertProvider(body.provider)
        const summary = await runImport({
          ownerUsername: owner.username,
          provider,
          // Deliberately modest. A catch-up is asking for what has changed since the last
          // read, not another archive, and the day it wants a bigger one it can be asked
          // for a bigger one by the import button on the sync screen.
          maxGames: body.maxGames ?? CATCH_UP_GAMES,
        })
        return jsonResponse({ ok: true, summary }, 200)
      }
      default:
        throw new ChessApiError(400, 'UNKNOWN_ACTION', 'درخواست ناشناخته است.')
    }
  } catch (error) {
    const apiError = asApiError(error)
    return jsonResponse({ error: { code: apiError.code, message: apiError.message } }, apiError.status)
  }
}

/**
 * Builds the lichess consent URL and writes the attempt down.
 *
 * The address the token is later asked for is taken from this request's own origin rather
 * than configured, so a deployment on another hostname needs no second setting to be told
 * where it lives.
 */
function startLichessAuthorize(
  request: Request,
  ownerUsername: string,
  ownerKind: string | undefined
): Response {
  if (!isTokenEncryptionAvailable()) {
    return jsonResponse(
      {
        error: {
          code: 'SYNC_NOT_CONFIGURED',
          message: 'اتصال lichess روی این سرور پیکربندی نشده است.',
        },
      },
      503
    )
  }

  const origin = new URL(request.url).origin
  const attempt = createPkceAttempt()
  savePkceAttempt({
    verifier: attempt.verifier,
    state: attempt.state,
    ownerUsername,
    ownerKind: ownerKind ?? 'account',
  })

  return jsonResponse(
    {
      authorizationUrl: buildLichessAuthorizeUrl({
        origin,
        state: attempt.state,
        codeChallenge: attempt.challenge,
      }),
      owner: ownerUsername,
    },
    200
  )
}

/**
 * Attaches a chess.com profile from a username alone.
 *
 * The platform offers no way to check that the reader owns the account, and says so
 * plainly in its own terms; this is not a shortcut past a proof that exists. What is
 * checked is that the profile is there — a typed name that matches no account is caught
 * here rather than producing a link to nothing — and the row records that ownership was
 * asserted, so the interface can say which of the two it is.
 */
async function linkChesscom(ownerUsername: string, ownerKind: 'account' | 'guest', rawUsername: string | undefined) {
  const username = assertChesscomUsername(rawUsername ?? '')

  const [{ profile, playerId }, stats] = await Promise.all([
    fetchChesscomProfile(username),
    fetchChesscomStats(username),
  ])

  const link = await upsertLinkedAccount({
    provider: 'chesscom',
    ownerUsername,
    ownerKind,
    externalId: playerId,
    externalUsername: username,
    profile,
    ratings: stats.ratings,
    totalGames: stats.totalGames,
    verified: false,
    verificationMethod: 'username_only',
    accessToken: null,
  })

  return { ok: true, link }
}