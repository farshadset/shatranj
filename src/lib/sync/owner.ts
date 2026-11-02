import { ChessApiError } from '@/lib/chess/http'

/**
 * Who a sync belongs to.
 *
 * Two identities reach this feature, and they are the two the rest of the site already
 * has: a signed-in player's username, and a browser that has never signed in and is
 * playing as a guest. Ratings already key on exactly this pair, and a sync that used
 * something else would mean a player who signs in loses the history they built up.
 *
 * The username is not proof of anything — this application has no password-based session
 * and never had one — so an owner here is a bucket a player keeps their own things in,
 * and the routes narrow every query to it rather than trusting a link id alone.
 */

/** The same shape a username is stored under: lowercase, no spaces. */
const USERNAME_PATTERN = /^[a-z0-9_]{3,24}$/
/** What a generated guest key looks like, so a guest cannot pose as an account. */
const GUEST_PATTERN = /^guest-[a-z0-9]{8,32}$/

export interface SyncOwner {
  username: string
  kind: 'account' | 'guest'
}

/**
 * Reads the owner out of a request.
 *
 * Both halves are checked rather than trimmed: a guest key is generated here and an
 * account name is chosen there, so neither can be anything else. The kind is not taken on
 * trust either — an owner string that says `guest-` but claims to be an account is not a
 * shape this application ever produced.
 */
export function resolveOwner(rawOwner: unknown, rawKind: unknown): SyncOwner {
  const username = typeof rawOwner === 'string' ? rawOwner.trim().toLowerCase() : ''
  const kind = rawKind === 'guest' ? 'guest' : 'account'

  if (kind === 'guest') {
    if (!GUEST_PATTERN.test(username)) {
      throw new ChessApiError(400, 'INVALID_OWNER', 'شناسه مهمان معتبر نیست.')
    }
    return { username, kind }
  }

  if (!USERNAME_PATTERN.test(username)) {
    throw new ChessApiError(400, 'INVALID_OWNER', 'نام کاربری معتبر نیست.')
  }
  return { username, kind }
}

/** The same reading, from a query string. */
export function resolveOwnerFromQuery(params: URLSearchParams): SyncOwner {
  return resolveOwner(params.get('owner'), params.get('ownerKind'))
}

/**
 * The browser's own id, as `getClientId` writes it.
 *
 * Sent alongside a history query so that a signed-in reader still sees the games they
 * played in this browser before registering. A guest's `guest-…` owner key was never the
 * identity the seats carry — that is this id — so without it a guest's history is empty
 * and a new account starts with nothing.
 */
export function resolveClientId(raw: unknown): string | null {
  const value = typeof raw === 'string' ? raw.trim() : ''
  const bare = value.startsWith('g:') ? value.slice(2) : value
  return /^[A-Za-z0-9_-]{6,64}$/.test(bare) ? bare : null
}