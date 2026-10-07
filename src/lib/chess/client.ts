import { ChessApiError } from './api-error'
import { RoomSession, RoomSnapshot } from './types'

interface ApiErrorPayload {
  error?: {
    code?: string
    message?: string
  }
}

interface SessionResponse {
  snapshot: RoomSnapshot
  session: RoomSession
}

interface SnapshotResponse {
  snapshot: RoomSnapshot
}

const API_BASE_URL = (process.env.NEXT_PUBLIC_CHESS_API_BASE_URL ?? '').trim().replace(/\/$/, '')
const CLIENT_ID_STORAGE_KEY = 'realtime-chess-client-id'
const GUEST_NAME_STORAGE_KEY = 'realtime-chess-guest-name'

/**
 * Reads the client id, creating it on first use. This is the stable identity the
 * server uses to tell "this browser" apart from "this player", so a guest that
 * retries matchmaking can never be seated in a room it already owns.
 */
export function getClientId(): string {
  if (typeof window === 'undefined') {
    return ''
  }
  const existing = window.localStorage.getItem(CLIENT_ID_STORAGE_KEY)?.trim() ?? ''
  if (existing) {
    return existing
  }
  const generated = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  window.localStorage.setItem(CLIENT_ID_STORAGE_KEY, generated)
  return generated
}

/**
 * A short, human-readable code shown to opponents ("Guest-K7F2Q9"). Unlike a
 * per-mount random number this is generated once and persisted, so a guest keeps
 * one identity across reloads, tabs and retries instead of appearing as a
 * different person each time.
 */
export function getGuestName(): string {
  if (typeof window === 'undefined') {
    return ''
  }
  try {
    const existing = window.localStorage.getItem(GUEST_NAME_STORAGE_KEY)?.trim() ?? ''
    if (existing.length >= 2) {
      return existing
    }
  } catch {
    // Private browsing can reject writes; fall through to an ephemeral name.
  }

  // Use pure ASCII, no Persian or RTL glyphs, so the username always renders LTR.
  // I and O are dropped along with 0 and 1 so nobody has to guess which one was
  // meant when reading a code off a screen.
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const name = `Guest-${randomCode(alphabet, 6)}`
  try {
    window.localStorage.setItem(GUEST_NAME_STORAGE_KEY, name)
  } catch {
    // Keep the ephemeral name for this session.
  }
  return name
}

/**
 * Picks `length` characters out of `alphabet`.
 *
 * This uses the Web Crypto generator rather than Math.random because a guest name
 * is an identity, not decoration: Math.random is seeded per renderer process, so
 * two tabs or windows opened from the same browser produced the identical code and
 * two different people showed up as the same guest. The modulo bias is irrelevant
 * at this length but is rejected anyway so the alphabet stays uniform.
 */
function randomCode(alphabet: string, length: number): string {
  const limit = 256 - (256 % alphabet.length)
  let code = ''
  while (code.length < length) {
    const bytes = new Uint8Array(length)
    window.crypto.getRandomValues(bytes)
    for (const byte of bytes) {
      // Rejecting the tail of the byte range is what keeps the draw uniform.
      if (byte >= limit) continue
      code += alphabet[byte % alphabet.length]
      if (code.length === length) break
    }
  }
  return code
}

function getEffectiveApiBaseUrl(): string {
  if (!API_BASE_URL) {
    return ''
  }

  if (typeof window !== 'undefined') {
    try {
      const parsed = new URL(API_BASE_URL)
      // اگر localhost هست، از مسیر نسبی Next.js استفاده کن
      if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
        return ''
      }
      // اگر اسم دامنه "مثالی/آموزشی" هست (مثل your-domain.ir یا example.com)،
      // احتمالاً در محیط dev محلی هستیم. از مسیر نسبی استفاده کن.
      if (
        parsed.hostname.includes('your-domain') ||
        parsed.hostname.includes('example.com') ||
        parsed.hostname === 'example.com'
      ) {
        return ''
      }
    } catch {
      return ''
    }
  }

  return API_BASE_URL
}

function apiUrl(path: string): string {
  if (!path.startsWith('/')) {
    throw new Error('API path must start with "/".')
  }
  const baseUrl = getEffectiveApiBaseUrl()
  return `${baseUrl}${path}`
}

/**
 * Room tokens authorise reading a snapshot, so they are sent as a header rather
 * than a query parameter. Query strings end up in access logs and history.
 */
function tokenHeader(token: string): Record<string, string> {
  return { 'x-room-token': token }
}

async function parseApiResponse<T>(response: Response): Promise<T> {
  const payload = (await response.json()) as T & ApiErrorPayload
  if (!response.ok) {
    const error = new ChessApiError(
      response.status,
      payload.error?.code ?? 'REQUEST_FAILED',
      payload.error?.message ?? 'Request failed.'
    )
    // Some rejections still changed game state (a recorded timeout on an
    // otherwise-rejected move). Keeping the snapshot lets the caller adopt it.
    const snapshot = (payload as { snapshot?: RoomSnapshot }).snapshot
    if (snapshot) {
      error.snapshot = snapshot
    }
    throw error
  }
  return payload
}

/**
 * Builds the identity stored on a game seat.
 *
 * It serves two purposes at once: the matchmaking query compares it to decide
 * whether a room is the caller's own, and the rating function parses the prefix
 * to decide whether to update a profile or a guest row.
 *
 *   "u:<rating_key>"  a signed-in player, keyed by their permanent rating key so
 *                     renaming the account keeps its history
 *   "g:<client id>"   a guest, keyed by this browser
 */
export function buildPlayerIdentity(ratingKey?: string | null): string {
  const key = ratingKey?.trim()
  return key ? `u:${key}` : `g:${getClientId()}`
}

/** The bare guest id, without the "g:" prefix the database stores. */
export function getGuestClientId(): string {
  return getClientId()
}

export async function createRoom(input: {
  name: string
  timeControlMinutes: number
  incrementSeconds: number
  quickMatch?: boolean
  excludeRoomId?: string
  /**
   * A waiting room this client created and is now giving up. The server releases
   * the seat only if the caller actually owns it, so retrying matchmaking does
   * not leave a trail of rooms the same player could later be matched into.
   */
  abandonRoomId?: string
  ratingKey?: string | null
  /**
   * Seats the Maia bot instead of a human. The game is unrated and the bot is
   * labelled on the board, so this is a practice opponent rather than a rival.
   */
  botLevelId?: string
}): Promise<SessionResponse> {
  const clientId = buildPlayerIdentity(input.ratingKey)
  const response = await fetch(apiUrl('/api/chess/rooms'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...input,
      ratingKey: undefined,
      clientId,
    }),
  })
  return parseApiResponse<SessionResponse>(response)
}

export async function joinRoom(input: {
  roomId: string
  name: string
  ratingKey?: string | null
}): Promise<SessionResponse> {
  const clientId = buildPlayerIdentity(input.ratingKey)
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/join`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: input.name,
      clientId,
    }),
  })
  return parseApiResponse<SessionResponse>(response)
}

export async function fetchRoom(roomId: string, token = ''): Promise<SnapshotResponse> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${roomId}`), {
    method: 'GET',
    cache: 'no-store',
    headers: token ? tokenHeader(token) : undefined,
  })
  return parseApiResponse<SnapshotResponse>(response)
}

export interface RatingSummary {
  rating: number
  gamesPlayed: number
  /**
   * True when this player has been warned about cheating.
   *
   * Public, because the opponent's rating is public in the room. It only becomes
   * true once a warning has actually been issued, which the calibration gate
   * prevents until the detector is measured.
   */
  flagged?: boolean
  /** How many warnings have been issued, which drives the marker's detail text. */
  warningsIssued?: number
}

/** Both seats' ratings and this browser's result, for the online room UI. */
export async function fetchRoomRatings(roomId: string): Promise<{
  white: RatingSummary | null
  black: RatingSummary | null
}> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${roomId}/ratings`), {
    method: 'GET',
    cache: 'no-store',
  })
  return parseApiResponse(response)
}

/**
 * Records the answer to the one-off "how strong are you" question for a guest.
 * Rejected by the server once the guest has played a rated game.
 */
export async function seedGuestRating(clientId: string, rating: number): Promise<void> {
  const response = await fetch(apiUrl('/api/profile/rating'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId, rating }),
  })
  await parseApiResponse(response)
}

/**
 * Submits the bot's move.
 *
 * Kept separate from makeMove so the intent is visible at the call site, and so the
 * server can tell a bot move from a human one and refuse it in a game that has no bot.
 */
export async function makeBotMove(input: {
  roomId: string
  token: string
  from: string
  to: string
  promotion?: 'q' | 'r' | 'b' | 'n'
}): Promise<SnapshotResponse> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/bot-move`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      token: input.token,
      from: input.from,
      to: input.to,
      promotion: input.promotion,
    }),
  })
  return parseApiResponse<SnapshotResponse>(response)
}

export async function makeMove(input: {
  roomId: string
  token: string
  from: string
  to: string
  promotion?: 'q' | 'r' | 'b' | 'n'
}): Promise<SnapshotResponse> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/move`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      token: input.token,
      from: input.from,
      to: input.to,
      promotion: input.promotion,
    }),
  })
  return parseApiResponse<SnapshotResponse>(response)
}

export async function resign(input: { roomId: string; token: string }): Promise<SnapshotResponse> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/resign`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: input.token }),
  })
  return parseApiResponse<SnapshotResponse>(response)
}

export async function sendChatMessage(input: {
  roomId: string
  token: string
  kind: 'text' | 'sticker'
  value: string
}): Promise<SnapshotResponse> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/chat`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      token: input.token,
      kind: input.kind,
      value: input.value,
    }),
  })
  return parseApiResponse<SnapshotResponse>(response)
}

/** Reasons offered on the report control, matching the server's accepted set. */
export const REPORT_REASONS = [
  { id: 'moves_too_fast', label: 'حرکات خیلی سریع بود' },
  { id: 'moves_too_accurate', label: 'حرکات غیرعادی دقیق بود' },
  { id: 'account_shared', label: 'احتمالاً اکانت را به اشتراک گذاشته' },
  { id: 'other', label: 'موارد دیگر' },
] as const

export type ReportReasonId = (typeof REPORT_REASONS)[number]['id']

/**
 * Reports that the opponent used an engine.
 *
 * The response deliberately carries no information about the opponent or about
 * what the analysis found: a report that reported back would tell a cheater they
 * had been noticed, and saying what tripped the detector would teach them how to
 * avoid it.
 */
export async function reportOpponent(input: {
  roomId: string
  token: string
  reason?: ReportReasonId
}): Promise<{ ok: boolean }> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/report`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: input.token, reason: input.reason }),
  })
  return parseApiResponse<{ ok: boolean }>(response)
}

export interface WarningState {
  warned: boolean
  acknowledged: boolean
  message: string | null
}

/** Reads the caller's own warning for a room. Never returns another player's. */
export async function fetchMyWarning(input: {
  roomId: string
  token: string
}): Promise<WarningState> {
  const query = new URLSearchParams({ token: input.token })
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/warning?${query}`))
  return parseApiResponse<WarningState>(response)
}

/** Dismisses the warning banner. Separate from reading it so a poll cannot do it. */
export async function acknowledgeMyWarning(input: {
  roomId: string
  token: string
}): Promise<void> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/warning`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: input.token }),
  })
  if (!response.ok) {
    throw new Error('Could not dismiss the warning.')
  }
}

export async function offerDraw(
  input: { roomId: string; token: string; accept?: boolean }
): Promise<SnapshotResponse> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/draw`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: input.token, accept: input.accept === true }),
  })
  return parseApiResponse<SnapshotResponse>(response)
}

export async function offerRematch(input: { roomId: string; token: string }): Promise<SnapshotResponse> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/rematch`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: input.token }),
  })
  return parseApiResponse<SnapshotResponse>(response)
}

export async function acceptRematch(input: { roomId: string; token: string }): Promise<SessionResponse> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/rematch/accept`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: input.token }),
  })
  return parseApiResponse<SessionResponse>(response)
}

/**
 * Live updates for a room.
 *
 * Server-Sent Events are not an option here: Vercel's Hobby plan closes idle
 * responses at 60 seconds, and each stream would hold a function instance open
 * for the whole game. Supabase Realtime private channels would be the better fit,
 * but their RLS policy authorizes on `auth.uid()` and chess guests are not signed
 * in yet, so a private channel would refuse every player.
 *
 * Polling the authenticated snapshot endpoint is therefore the honest interim
 * design: the room row carries a `version`, and the poll only spends a request
 * when the stored version differs from what the client already has. Once Supabase
 * Auth is wired into the chess routes, this function is the only place that needs
 * to change to push-based delivery.
 */
export function subscribeToRoom(input: {
  roomId: string
  token: string
  version: number
  onSnapshot: (snapshot: RoomSnapshot) => void
  onError?: (message: string) => void
}): () => void {
  let cancelled = false
  let currentVersion = input.version
  // Waiting rooms move rarely, so poll slowly; an active game needs to feel live.
  let delayMs = input.version === 0 ? 2_000 : 1_000
  let timer: number | null = null
  // Tracked from the last snapshot the server sent. A 304 carries no body, so this
  // is the only way to know whether the room being polled is one worth staying
  // close to.
  let lastStatus: RoomSnapshot['status'] | null = null

  const poll = async (): Promise<void> => {
    if (cancelled) return
    try {
      // The token travels in a header, not the query string, so it cannot leak into
      // server logs, browser history, or a Referer header.
      const response = await fetch(
        apiUrl(`/api/chess/rooms/${input.roomId}?version=${currentVersion}`),
        {
          method: 'GET',
          cache: 'no-store',
          headers: tokenHeader(input.token),
        }
      )

      if (response.status === 304) {
        // Nothing changed.
        //
        // Backing off is only safe for a room that is quiet by construction. In a
        // live game the quiet period is exactly the stretch before the opponent's
        // next move, so escalating here did not avoid wasted requests so much as
        // delay the moment they mattered: the old backoff grew to 4s, which meant a
        // move could sit unseen for up to four seconds plus a full poll. An active
        // room therefore holds its 1s cadence, and only waiting or finished rooms
        // relax.
        delayMs =
          lastStatus === 'active'
            ? 1_000
            : Math.min(4_000, Math.round(delayMs * 1.5))
        schedule()
        return
      }

      const payload = (await response.json()) as SnapshotResponse & ApiErrorPayload
      if (!response.ok) {
        input.onError?.(payload.error?.message ?? 'Live updates stopped.')
        // A rejected token will never start working again, so stop retrying.
        // Anything else is worth another attempt: a single failed poll should not
        // silently freeze the board for the rest of the game.
        if (response.status === 401 || response.status === 403) {
          cancelled = true
          return
        }
        delayMs = 3_000
        schedule()
        return
      }

      currentVersion = Number((payload.snapshot as unknown as { version?: number }).version ?? currentVersion)
      lastStatus = payload.snapshot.status
      delayMs = payload.snapshot.status === 'active' ? 1_000 : 3_000
      input.onSnapshot(payload.snapshot)
    } catch {
      // A dropped connection is normal on mobile networks; retry quietly.
      delayMs = 3_000
    }
    schedule()
  }

  const schedule = (): void => {
    if (cancelled) return
    timer = window.setTimeout(() => {
      void poll()
    }, delayMs)
  }

  void poll()

  return () => {
    cancelled = true
    if (timer !== null) {
      window.clearTimeout(timer)
      timer = null
    }
  }
}


export async function abortFirstMove(input: { roomId: string; token: string }): Promise<SnapshotResponse> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/abort-first-move`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: input.token }),
  })
  return parseApiResponse<SnapshotResponse>(response)
}
