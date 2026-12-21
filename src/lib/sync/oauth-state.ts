import { cookies } from 'next/headers'
import { createHash, randomBytes } from 'node:crypto'
import { ChessApiError } from '@/lib/chess/http'
import {
  normalizeSyncReturnTo,
  SYNC_RETURN_TO,
  type SyncReturnTo,
} from '@/lib/sync/return-to'

/**
 * Carrying one OAuth attempt across the trip to lichess and back.
 *
 * The verifier and the state cannot be sent to lichess, so they are held in cookies for
 * the ten minutes the round trip takes. Cookies rather than a row in the table because
 * the pair is worth nothing after the exchange and belongs to exactly one browser: it is
 * the verifier that proves the authorization came from a request this site started, and
 * holding it anywhere a second reader could reach it would defeat that.
 */

const STATE_COOKIE = 'sync-lichess-state'
const VERIFIER_COOKIE = 'sync-lichess-verifier'
const OWNER_COOKIE = 'sync-lichess-owner'

/**
 * Ten minutes. Long enough for a reader who has to find their password, short enough that
 * a cookie left behind on a shared machine is not a standing invitation.
 */
const ATTEMPT_TTL_SECONDS = 600

/**
 * The two halves of a PKCE attempt, freshly generated.
 *
 * `verifier` is the secret and never leaves the server; `challenge` is its SHA-256 and is
 * what lichess is given. S256 is the only method lichess accepts, so there is no
 * alternative worth keeping a flag for.
 */
export function createPkceAttempt(): {
  verifier: string
  challenge: string
  state: string
} {
  // 64 bytes of verifier, base64url encoded, which is the RFC 7636 minimum of 43
  // characters with room to spare. Random rather than derived: it must be unguessable
  // until it is spent.
  const verifier = randomBytes(64).toString('base64url')
  return {
    verifier,
    challenge: createHash('sha256').update(verifier).digest('base64url'),
    state: randomBytes(32).toString('base64url'),
  }
}

/** Writes the attempt down. `secure` follows the site, so this works on localhost too. */
export async function savePkceAttempt(attempt: {
  verifier: string
  state: string
  ownerUsername: string
  ownerKind: string
  returnTo: string
}): Promise<void> {
  const jar = await cookies()
  const options = {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/api/sync',
    maxAge: ATTEMPT_TTL_SECONDS,
  }
  jar.set(STATE_COOKIE, attempt.state, options)
  jar.set(VERIFIER_COOKIE, attempt.verifier, options)
  jar.set(
    OWNER_COOKIE,
    JSON.stringify([
      attempt.ownerUsername,
      attempt.ownerKind,
      normalizeSyncReturnTo(attempt.returnTo),
    ]),
    options
  )
}

export interface PendingAttempt {
  state: string
  verifier: string
  ownerUsername: string
  ownerKind: string
  returnTo: SyncReturnTo
}

/** The return address without spending the attempt, for a provider-side denial. */
export async function peekPkceReturnTo(): Promise<SyncReturnTo> {
  const raw = (await cookies()).get(OWNER_COOKIE)?.value
  if (!raw) return SYNC_RETURN_TO.page
  try {
    const parsed = JSON.parse(raw) as unknown
    if (Array.isArray(parsed) && parsed.length >= 3) {
      return normalizeSyncReturnTo(parsed[2])
    }
  } catch {
    // Falls through to the standalone screen below.
  }
  return SYNC_RETURN_TO.page
}

/**
 * Reads the attempt back and clears it in the same breath.
 *
 * Clearing on read is deliberate: an authorization code is single-use, and leaving the
 * verifier in place afterwards would let a second callback replay against it.
 *
 * A missing attempt is not an error worth a stack trace — the commonest cause is a reader
 * whose ten minutes ran out — but a `state` that does not match the one sent is, because
 * that is the case the parameter exists to catch.
 */
export async function consumePkceAttempt(receivedState: string): Promise<PendingAttempt> {
  const jar = await cookies()
  const state = jar.get(STATE_COOKIE)?.value ?? ''
  const verifier = jar.get(VERIFIER_COOKIE)?.value ?? ''
  const owner = jar.get(OWNER_COOKIE)?.value ?? ''

  const cleared = {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/api/sync',
    maxAge: 0,
  }
  jar.set(STATE_COOKIE, '', cleared)
  jar.set(VERIFIER_COOKIE, '', cleared)
  jar.set(OWNER_COOKIE, '', cleared)

  if (!state || !verifier) {
    throw new ChessApiError(
      400,
      'OAUTH_ATTEMPT_EXPIRED',
      'درخواست اتصال منقضی شده است. دوباره تلاش کنید.'
    )
  }
  if (state !== receivedState) {
    throw new ChessApiError(400, 'OAUTH_STATE_MISMATCH', 'درخواست اتصال معتبر نیست.')
  }

  // Written by this module and read back within minutes, so a value that does not parse
  // is a tampered cookie rather than an older format. Treated as missing, which lands the
  // reader in the same place an expired attempt would.
  let ownerUsername = ''
  let ownerKind = ''
  let returnTo: SyncReturnTo = SYNC_RETURN_TO.page
  try {
    const parsed = JSON.parse(owner) as unknown
    if (Array.isArray(parsed) && parsed.length >= 2) {
      ownerUsername = String(parsed[0] ?? '')
      ownerKind = String(parsed[1] ?? '')
      returnTo = normalizeSyncReturnTo(parsed[2])
    }
  } catch {
    // Falls through to the empty values below.
  }

  return { state, verifier, ownerUsername, ownerKind, returnTo }
}