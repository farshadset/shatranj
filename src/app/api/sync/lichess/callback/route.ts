import { ChessApiError } from '@/lib/chess/api-error'
import { asApiError } from '@/lib/chess/http'
import { consumePkceAttempt, peekPkceReturnTo } from '@/lib/sync/oauth-state'
import { resolveOwner } from '@/lib/sync/owner'
import { resolveSyncOrigin } from '@/lib/sync/origin'
import { buildSyncReturnUrl, type SyncReturnTo } from '@/lib/sync/return-to'
import { exchangeLichessCode, fetchLichessAccount } from '@/lib/sync/providers/lichess'
import { invalidateMergedRatingGames } from '@/lib/sync/merged-ratings'
import { recomputeMergedRatings } from '@/lib/sync/rating-merge'
import { enqueueImportJob } from '@/lib/sync/job-store'
import { upsertLinkedAccount } from '@/lib/sync/link-store'
import { resolveViewer } from '@/lib/plans/entitlements'

/**
 * Where lichess sends the browser back to after the reader approves the link.
 *
 * A top-level navigation from lichess.org, so it is a page rather than a fetch: the reader
 * should see something at the end of it, not a blank response in a window they cannot
 * find. Every outcome — approved, declined, too slow — is answered the same way, by
 * sending them back to the sync screen with a message in the address.
 *
 * `force-dynamic` for the obvious reason: this is the only page in the feature that
 * writes anything, and it runs in a browser with a cookie, never from a cache.
 */
export const dynamic = 'force-dynamic'

/** The screen the reader lands on, with the reason spelled out in the address. */
function backToSync(
  origin: string,
  returnTo: SyncReturnTo,
  params: Record<string, string>
): Response {
  return Response.redirect(buildSyncReturnUrl(origin, returnTo, params), 302)
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const origin = resolveSyncOrigin(request)
  const code = url.searchParams.get('code')
  const state = url.searchParams.get('state') ?? ''
  const providerError = url.searchParams.get('error')
  let returnTo = await peekPkceReturnTo()

  // A denial arrives with no code at all, and the reader did nothing wrong by clicking
  // "cancel", so it goes back with a sentence rather than a failure.
  if (providerError) {
    return backToSync(origin, returnTo, { linked: 'denied', provider: 'lichess' })
  }
  if (!code) {
    return backToSync(origin, returnTo, {
      linked: 'failed',
      reason: 'NO_CODE',
      provider: 'lichess',
    })
  }

  try {
    // The attempt cookie carries who started it, which is how this callback knows which
    // local account the link belongs to without either value appearing in the URL.
    const attempt = await consumePkceAttempt(state)
    returnTo = attempt.returnTo
    const owner = resolveOwner(attempt.ownerUsername, attempt.ownerKind)
    const viewer = await resolveViewer(request, {
      username: owner.kind === 'account' ? owner.username : null,
    })

    const { accessToken } = await exchangeLichessCode({
      code,
      codeVerifier: attempt.verifier,
      origin,
    })

    // The token identifies the account, and reading `/api/account` with it is the whole
    // of the proof: nothing below this line trusts a username that arrived on the URL.
    const account = await fetchLichessAccount(accessToken)

    const link = await upsertLinkedAccount({
      provider: 'lichess',
      ownerUsername: owner.username,
      ownerKind: owner.kind,
      externalId: account.id,
      externalUsername: account.username,
      profile: account.profile,
      ratings: account.ratings,
      totalGames: null,
      verified: true,
      verificationMethod: 'oauth',
      accessToken,
      maxLinks: viewer.entitlements.syncAccounts,
    })
    invalidateMergedRatingGames(owner.username)
    await recomputeMergedRatings(owner.username)

    // The connect brings the latest games in by itself; the reader is not sent to a
    // second button after the consent screen. The job is queued rather than awaited so
    // the redirect lands on the sync screen immediately, where its progress is shown.
    try {
      if (viewer.entitlements.importGames !== 0) {
        await enqueueImportJob({
          linkId: link.id,
          ownerUsername: owner.username,
          ownerKind: owner.kind,
          provider: 'lichess',
          maxGames: viewer.entitlements.importGames,
        })
      }
    } catch (error) {
      console.warn(
        '[sync/lichess] link saved but its first import could not be queued',
        error instanceof Error ? error.message : error
      )
    }

    return backToSync(origin, returnTo, { linked: 'lichess', account: account.username })
  } catch (error) {
    const apiError = asApiError(error)
    console.warn('[sync/lichess] callback failed', apiError.code, apiError.message)
    return backToSync(origin, returnTo, {
      linked: 'failed',
      reason: apiError.code,
      provider: 'lichess',
    })
  }
}

/** lichess only ever calls this address with a GET; anything else is not an approval. */
export async function POST(): Promise<Response> {
  throw new ChessApiError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed.')
}