import { cookies } from 'next/headers'
import { ChessApiError } from '@/lib/chess/api-error'
import { asApiError, jsonResponse, parseJson } from '@/lib/chess/http'
import { isTokenEncryptionAvailable } from '@/lib/sync/crypto'
import { refreshProfile, runImport } from '@/lib/sync/import'
import { enqueueImportJob } from '@/lib/sync/job-store'
import {
  assertLinkChangeAllowed,
  clampImportCount,
  DEFAULT_IMPORT_GAMES,
  getLinkWithToken,
  listLinkedAccounts,
  listLinkedAccountsWithRatingHistory,
  setAutoSync,
  setMergeHistory,
  unlinkAccount,
  upsertLinkedAccount,
} from '@/lib/sync/link-store'
import { invalidateMergedRatingGames } from '@/lib/sync/merged-ratings'
import { recomputeMergedRatings } from '@/lib/sync/rating-merge'
import { resolveOwner, type SyncOwner } from '@/lib/sync/owner'
import { requireSyncPlan, resolveViewer, type Viewer } from '@/lib/plans/entitlements'
import { toPersianDigits } from '@/lib/news/format'
import { resolveSyncOrigin } from '@/lib/sync/origin'
import { createPkceAttempt, savePkceAttempt } from '@/lib/sync/oauth-state'
import { normalizeSyncReturnTo, type SyncReturnTo } from '@/lib/sync/return-to'
import {
  assertChesscomUsername,
  chesscomFieldHasCode,
  createChesscomVerificationCode,
  stripChesscomCode,
  fetchChesscomProfile,
  fetchChesscomStats,
} from '@/lib/sync/providers/chesscom'
import { buildLichessAuthorizeUrl, lichessClientId } from '@/lib/sync/providers/lichess'
import type { ImportLimit, SyncProvider } from '@/lib/sync/types'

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
 * Where a chess.com ownership challenge waits between the two requests.
 *
 * A cookie rather than a table because the challenge belongs to one browser and to the
 * next fifteen minutes, the same lifetime and the same reasoning as the lichess OAuth
 * attempt. It carries no access token and is useless once the profile field is gone.
 */
const CHESSCOM_CHALLENGE_COOKIE = 'sync-chesscom-challenge'
const CHESSCOM_CHALLENGE_TTL_MS = 15 * 60 * 1000

interface ChesscomChallenge {
  ownerUsername: string
  ownerKind: 'account' | 'guest'
  username: string
  playerId: string
  code: string
  expiresAt: string
}

async function saveChesscomChallenge(challenge: ChesscomChallenge): Promise<void> {
  (await cookies()).set(CHESSCOM_CHALLENGE_COOKIE, JSON.stringify(challenge), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/api/sync',
    maxAge: CHESSCOM_CHALLENGE_TTL_MS / 1000,
  })
}

async function clearChesscomChallenge(): Promise<void> {
  (await cookies()).set(CHESSCOM_CHALLENGE_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/api/sync',
    maxAge: 0,
  })
}

async function readChesscomChallenge(): Promise<ChesscomChallenge | null> {
  const raw = (await cookies()).get(CHESSCOM_CHALLENGE_COOKIE)?.value
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<ChesscomChallenge>
    if (
      typeof parsed.ownerUsername !== 'string' ||
      (parsed.ownerKind !== 'account' && parsed.ownerKind !== 'guest') ||
      typeof parsed.username !== 'string' ||
      typeof parsed.playerId !== 'string' ||
      typeof parsed.code !== 'string' ||
      typeof parsed.expiresAt !== 'string' ||
      !Number.isFinite(Date.parse(parsed.expiresAt))
    ) {
      return null
    }
    return parsed as ChesscomChallenge
  } catch {
    return null
  }
}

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
    const viewer = await resolveViewer(request, {
      username: owner.kind === 'account' ? owner.username : null,
      clientId: params.get('clientId'),
    })

    const links = await listLinkedAccountsWithRatingHistory(owner.username)

    // A challenge survives a reload only in this browser, so returning it here is enough
    // to keep the instructions on screen without putting the code in any other store.
    const challenge = await readChesscomChallenge()
    const activeChallenge =
      challenge &&
      challenge.ownerUsername === owner.username &&
      challenge.ownerKind === owner.kind &&
      Date.now() <= Date.parse(challenge.expiresAt)
        ? {
            username: challenge.username,
            code: challenge.code,
            expiresAt: challenge.expiresAt,
          }
        : null

    return jsonResponse(
      {
        owner,
        links,
        chesscomChallenge: activeChallenge,
        capabilities: {
          lichess: {
            available: isTokenEncryptionAvailable(),
            clientId: lichessClientId(),
          },
          chesscom: { available: true },
        },
        defaults: { importGames: viewer.entitlements.importGames },
        plan: {
          id: viewer.plan,
          label: viewer.entitlements.label,
          syncAccounts: viewer.entitlements.syncAccounts,
          autoSync: viewer.entitlements.autoSync,
        },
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
  maxGames?: number | 'all'
  autoSync?: boolean
  mergeHistory?: boolean
  clientId?: string
  returnTo?: string
}

/**
 * One endpoint, one action per request.
 *
 * Split into separate routes instead, because they share nothing but the owner and the
 * provider name — but a browser talking to one address is easier to reason about than
 * several, and the actions are mutually exclusive by construction here.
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
    const viewer = await resolveViewer(request, {
      username: owner.kind === 'account' ? owner.username : null,
      clientId: body.clientId,
    })

    switch (body.action) {
      case 'lichess-authorize':
        requireSyncPlan(viewer)
        await assertCanAddLink(owner.username, 'lichess', viewer)
        return startLichessAuthorize(
          request,
          owner.username,
          owner.kind,
          normalizeSyncReturnTo(body.returnTo)
        )
      case 'start-chesscom-verification':
        requireSyncPlan(viewer)
        await assertCanAddLink(owner.username, 'chesscom', viewer)
        return jsonResponse(
          await startChesscomVerification(owner.username, owner.kind, body.username),
          200
        )
      case 'verify-chesscom': {
        requireSyncPlan(viewer)
        const result = await verifyChesscom(owner.username, owner.kind, viewer)
        invalidateMergedRatingGames(owner.username)
        await recomputeMergedRatings(owner.username)
        return jsonResponse(result, 200)
      }
      case 'refresh': {
        requireSyncPlan(viewer)
        const provider = assertProvider(body.provider)
        await refreshProfile(owner.username, provider)
        invalidateMergedRatingGames(owner.username)
        await recomputeMergedRatings(owner.username)
        return jsonResponse({ ok: true, provider }, 200)
      }
      case 'import': {
        requireSyncPlan(viewer)
        const provider = assertProvider(body.provider)
        // Reading a long history is minutes of provider traffic, longer than the request
        // that asked for it should be held open. It goes through the queue and the screen
        // polls `/api/sync/jobs` for its counters. An unlimited plan's manual import is
        // the whole history by definition; finite plans are held to their ceiling.
        const planCeiling = viewer.entitlements.importGames
        const maxGames: ImportLimit =
          planCeiling === 'all'
            ? 'all'
            : clampImportCount(body.maxGames, {
                ceiling: planCeiling,
                fallback: planCeiling || DEFAULT_IMPORT_GAMES,
              })
        return jsonResponse(await enqueueImport(owner, provider, maxGames), 202)
      }
      case 'unlink': {
        const provider = assertProvider(body.provider)
        await unlinkAccount(owner.username, provider)
        invalidateMergedRatingGames(owner.username)
        await recomputeMergedRatings(owner.username)
        return jsonResponse({ ok: true, provider }, 200)
      }
      case 'set-auto-sync': {
        requireSyncPlan(viewer)
        const provider = assertProvider(body.provider)
        if (typeof body.autoSync !== 'boolean') {
          throw new ChessApiError(400, 'INVALID_REQUEST', 'وضعیت همگام‌سازی خودکار مشخص نیست.')
        }
        if (body.autoSync && !viewer.entitlements.autoSync) {
          throw new ChessApiError(
            403,
            'PLAN_REQUIRED',
            'همگام‌سازی خودکار برای طرح شما فعال نیست. اشتراک نقره‌ای یا طلایی لازم است.'
          )
        }
        const autoSync = await setAutoSync(owner.username, provider, body.autoSync)
        return jsonResponse({ ok: true, provider, autoSync }, 200)
      }
      case 'set-merge-history': {
        const provider = assertProvider(body.provider)
        if (typeof body.mergeHistory !== 'boolean') {
          throw new ChessApiError(400, 'INVALID_REQUEST', 'وضعیت ادغام با پروفایل مشخص نیست.')
        }
        const mergeHistory = await setMergeHistory(owner.username, provider, body.mergeHistory)
        invalidateMergedRatingGames(owner.username)
        await recomputeMergedRatings(owner.username)
        return jsonResponse({ ok: true, provider, mergeHistory }, 200)
      }
      /**
       * Brings one platform's history up to date, and nothing else.
       *
       * This is what the history screen calls when it notices a link has gone stale, so
       * the fetching is on the reader's timetable rather than on a schedule nobody chose.
       * It is the same code path as every other import; what changed is who decides to
       * run it, not what it does.
       */
      case 'catch-up': {
        requireSyncPlan(viewer)
        const provider = assertProvider(body.provider)
        const summary = await runImport({
          ownerUsername: owner.username,
          provider,
          // Deliberately modest. A catch-up is asking for what has changed since the
          // last read, not another archive, so even an all-history plan stays at this
          // ceiling here.
          maxGames: clampImportCount(body.maxGames ?? CATCH_UP_GAMES, {
            ceiling: CATCH_UP_GAMES,
            fallback: CATCH_UP_GAMES,
          }),
        })
        invalidateMergedRatingGames(owner.username)
        await recomputeMergedRatings(owner.username)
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
 * Queues a link's latest games, after the same checks the worker would make.
 *
 * The checks belong here as well as in the worker: a reader who cannot import at all —
 * an unverified chess.com link — should be told now rather than find out from a job that
 * fails a minute later. A second request returns the job that is already waiting (or
 * running) instead of queueing another reader of the same history.
 */
async function enqueueImport(
  owner: SyncOwner,
  provider: SyncProvider,
  maxGames: ImportLimit
): Promise<{ ok: true; job: Awaited<ReturnType<typeof enqueueImportJob>> }> {
  const found = await getLinkWithToken(owner.username, provider)
  if (!found) {
    throw new ChessApiError(404, 'LINK_NOT_FOUND', 'این حساب متصل نیست.')
  }
  if (provider === 'chesscom' && !found.link.verified) {
    throw new ChessApiError(
      403,
      'CHESSCOM_VERIFICATION_REQUIRED',
      'برای وارد کردن بازی‌های chess.com ابتدا مالکیت حساب را تأیید کنید.'
    )
  }

  const job = await enqueueImportJob({
    linkId: found.link.id,
    ownerUsername: owner.username,
    ownerKind: owner.kind,
    provider,
    maxGames,
  })
  return { ok: true, job }
}

/**
 * Builds the lichess consent URL and writes the attempt down.
 *
 * The address the token is later asked for comes from `SYNC_PUBLIC_ORIGIN`, because the
 * process's own origin is the container's `http://0.0.0.0:3000` when it sits behind nginx.
 */
async function startLichessAuthorize(
  request: Request,
  ownerUsername: string,
  ownerKind: string | undefined,
  returnTo: SyncReturnTo
): Promise<Response> {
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

  const origin = resolveSyncOrigin(request)
  const attempt = createPkceAttempt()
  await savePkceAttempt({
    verifier: attempt.verifier,
    state: attempt.state,
    ownerUsername,
    ownerKind: ownerKind ?? 'account',
    returnTo,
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
 * Whether this plan may attach one more provider.
 *
 * Re-authorizing a provider that is already linked is always allowed: it is a refresh of
 * the same account, not a second one. The limit counts distinct providers, which is the
 * same thing the screen calls an account.
 */
async function assertCanAddLink(
  ownerUsername: string,
  provider: SyncProvider,
  viewer: Viewer
): Promise<void> {
  const links = await listLinkedAccounts(ownerUsername)
  if (links.some((link) => link.provider === provider)) return
  if (links.length >= viewer.entitlements.syncAccounts) {
    throw new ChessApiError(
      403,
      'PLAN_LIMIT',
      `طرح ${viewer.entitlements.label} اجازه اتصال بیش از ${toPersianDigits(
        String(viewer.entitlements.syncAccounts)
      )} حساب را ندارد.`
    )
  }
}

/**
 * Starts a chess.com ownership proof.
 *
 * The username is checked against the public API first, so a typo is caught before the
 * reader is sent to edit their profile. The cooldown is checked here as well as on the
 * write, so a reader who cannot attach this account this month is told before they edit
 * a public profile for nothing. The challenge itself is not stored on the link: a link
 * only exists after the code has been read back, so an abandoned attempt leaves no
 * half-connected account behind.
 */
async function startChesscomVerification(
  ownerUsername: string,
  ownerKind: 'account' | 'guest',
  rawUsername: string | undefined
) {
  const username = assertChesscomUsername(rawUsername ?? '')
  const { playerId } = await fetchChesscomProfile(username)
  await assertLinkChangeAllowed({
    ownerUsername,
    provider: 'chesscom',
    externalId: playerId,
    externalUsername: username,
  })
  const code = createChesscomVerificationCode()
  const expiresAt = new Date(Date.now() + CHESSCOM_CHALLENGE_TTL_MS).toISOString()

  await saveChesscomChallenge({
    ownerUsername,
    ownerKind,
    username,
    playerId,
    code,
    expiresAt,
  })

  return {
    ok: true,
    challenge: { username, code, expiresAt },
  }
}

/**
 * Reads the code back from the public profile and, if it is there, attaches the account.
 *
 * The profile is fetched again rather than trusted from the first request: a username can
 * change, and the code has to be found in the profile that will be linked. A mismatch
 * keeps the challenge alive so the reader can save the field and try again; an expired or
 * missing challenge is cleared and has to be started over.
 */
async function verifyChesscom(
  ownerUsername: string,
  ownerKind: 'account' | 'guest',
  viewer: Viewer
) {
  const challenge = await readChesscomChallenge()
  if (!challenge) {
    throw new ChessApiError(
      400,
      'CHESSCOM_CHALLENGE_EXPIRED',
      'کد تأیید پیدا نشد یا منقضی شده است. دوباره کد بگیرید.'
    )
  }

  if (challenge.ownerUsername !== ownerUsername || challenge.ownerKind !== ownerKind) {
    await clearChesscomChallenge()
    throw new ChessApiError(
      400,
      'CHESSCOM_CHALLENGE_OWNER_MISMATCH',
      'این کد تأیید برای حساب فعلی ساخته نشده است. دوباره کد بگیرید.'
    )
  }

  if (Date.now() > Date.parse(challenge.expiresAt)) {
    await clearChesscomChallenge()
    throw new ChessApiError(
      400,
      'CHESSCOM_CHALLENGE_EXPIRED',
      'کد تأیید منقضی شده است. دوباره کد بگیرید.'
    )
  }

  const { profile, playerId, location } = await fetchChesscomProfile(challenge.username)
  if (playerId !== challenge.playerId) {
    await clearChesscomChallenge()
    throw new ChessApiError(
      400,
      'CHESSCOM_PROFILE_CHANGED',
      'پروفایل chess.com عوض شده است. دوباره کد بگیرید.'
    )
  }

  const codeInLocation = chesscomFieldHasCode(location, challenge.code)
  const codeInName = chesscomFieldHasCode(profile.displayName, challenge.code)
  if (!codeInLocation && !codeInName) {
    throw new ChessApiError(
      400,
      'CHESSCOM_CODE_NOT_FOUND',
      'کد تأیید در فیلد Location یا Name پروفایل chess.com پیدا نشد. کد را ذخیره کنید، چند دقیقه صبر کنید و دوباره تلاش کنید.'
    )
  }

  // The name is part of the link; the location is not. If the proof was made by
  // temporarily putting the code in the name, do not keep the code as a display name.
  const linkedProfile =
    codeInName && profile.displayName
      ? { ...profile, displayName: stripChesscomCode(profile.displayName, challenge.code) || null }
      : profile

  const stats = await fetchChesscomStats(challenge.username)
  const link = await upsertLinkedAccount({
    provider: 'chesscom',
    ownerUsername,
    ownerKind,
    externalId: playerId,
    externalUsername: challenge.username,
    profile: linkedProfile,
    ratings: stats.ratings,
    totalGames: stats.totalGames,
    verified: true,
    verificationMethod: 'profile_token',
    accessToken: null,
    maxLinks: viewer.entitlements.syncAccounts,
  })

  // The connect itself brings the latest games in, so the reader never has to find a
  // button for it. Queueing rather than importing here keeps the verification request
  // short; the screen polls the job and the cron worker drains it.
  let job: Awaited<ReturnType<typeof enqueueImportJob>> | null = null
  try {
    if (viewer.entitlements.importGames !== 0) {
      job = await enqueueImportJob({
        linkId: link.id,
        ownerUsername,
        ownerKind,
        provider: 'chesscom',
        maxGames: viewer.entitlements.importGames,
      })
    }
  } catch (error) {
    console.warn(
      '[sync/chesscom] link saved but its first import could not be queued',
      error instanceof Error ? error.message : error
    )
  }

  await clearChesscomChallenge()
  return { ok: true, link, job }
}