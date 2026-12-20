export type PlayerColor = 'white' | 'black'
export type RoomStatus = 'waiting' | 'active' | 'checkmate' | 'draw' | 'timeout'

/**
 * The opening countdown chess.com shows both players before anybody has moved.
 *
 * msLeft is null in every case where the banner should not be drawn: no window
 * was opened, the first move already happened, or the game was aborted. seconds
 * is the budget the room opened with, and aborted records that the window ran
 * out rather than simply having been cleared by a move.
 */
export interface FirstMoveSideTimer {
  msLeft: number | null
  seconds: number | null
  aborted: boolean
}

export interface FirstMoveTimer extends FirstMoveSideTimer {
  /** Per-colour windows, absent on snapshots from before they existed. */
  white?: FirstMoveSideTimer
  black?: FirstMoveSideTimer
}

export interface RoomPlayer {
  id: string
  name: string
  color: PlayerColor
  /**
   * True for the Maia bot. The client uses it to drive the bot's turns; the name is
   * shown with a bot marker so nobody can mistake it for a person.
   */
  isBot?: boolean
  /**
   * The strength the bot plays at, on the bot seat only.
   *
   * Read from the stored game rather than from the browser's own level
   * preference, so the number the player chose, the number shown on the board and
   * the number given to the model are all the same one. Absent on a human seat, and
   * on a bot game created before the strength was stored.
   */
  botRating?: number
}

export type PieceCode =
  | 'wp'
  | 'wn'
  | 'wb'
  | 'wr'
  | 'wq'
  | 'wk'
  | 'bp'
  | 'bn'
  | 'bb'
  | 'br'
  | 'bq'
  | 'bk'

export interface MoveHistoryEntry {
  from: string
  to: string
  san: string
  piece: PieceCode
  createdAt: number
  whiteTimeMs: number
  blackTimeMs: number
}

export interface LastMove {
  from: string
  to: string
  san: string
}

export type ChatMessageType = 'text' | 'sticker'

export interface ChatMessage {
  id: string
  senderColor: PlayerColor
  senderName: string
  type: ChatMessageType
  value: string
  createdAt: number
}

export type RoomChatMessage = ChatMessage

export interface RoomSnapshot {
  roomId: string
  /**
   * Monotonic counter of writes applied to this room. The client polls with the
   * version it holds and the server answers 304 when nothing has changed, so a
   * quiet room costs one row read instead of a full snapshot.
   */
  version?: number
  status: RoomStatus
  fen: string
  pgn: string
  turn: PlayerColor
  winner: PlayerColor | null
  drawReason: string | null
  lastMove: LastMove | null
  moves: MoveHistoryEntry[]
  chatMessages: ChatMessage[]
  players: {
    white: RoomPlayer | null
    black: RoomPlayer | null
  }
  spectatorCount: number
  timeControlMs: number
  incrementMs: number
  whiteTimeMs: number
  blackTimeMs: number
  activeSince: number | null
  /**
   * When this snapshot's clock values were computed, in the frame of whoever holds
   * it.
   *
   * The server sends `whiteTimeMs`/`blackTimeMs` already drained to the moment it
   * built the snapshot, so the room's own ticking needs no second clock: it counts
   * down from the values as received and re-bases on every snapshot. The browser's
   * clock is only ever compared against itself, which is what keeps a device a few
   * seconds off the server from painting seconds that do not exist next to a
   * verdict that says they are gone.
   *
   * Absent on a snapshot straight from the wire — the room stamps it when it adopts
   * one — and set explicitly by an optimistic move, which computes its clocks in
   * the browser and anchors them at that moment.
   */
  clocksTakenAt?: number
  /**
   * What the game did to each seat's rating, when it was rated.
   *
   * Written to the row by `apply_rated_result` and reported here so the page can say
   * what the result was worth: a draw between unequal ratings moves a point from the
   * higher-rated seat to the lower one, and that number is the only thing on screen
   * that tells the player it happened. Null until the rating is applied, and null for
   * a game that was never rated.
   */
  ratingWhiteDelta?: number | null
  ratingBlackDelta?: number | null
  /** Whether a rating was applied to this game at all. */
  ratedApplied?: boolean
  createdAt: number
  updatedAt: number
  /**
   * Milliseconds left on this room's matchmaking ticket, or null when it carries
   * none.
   *
   * A ticket is the room's right to be matched with a stranger, and it is bought
   * and spent on the server. This is how much of it is left, measured by the same
   * clock that will refuse to redeem it, which is why it is a duration and not a
   * deadline the client is expected to compare against its own.
   *
   * Null means there was never a ticket — a private room reached by a shared link,
   * or a game already running — and is not the same answer as zero. Zero means the
   * ticket existed and has lapsed, and that the room is no longer in the queue
   * however long the holder keeps the page open.
   */
  matchmakingExpiresInMs?: number | null
  /**
   * Whether this waiting room is advertised in the public lobby.
   *
   * A lobby room is waiting for any visitor, not for one friend who was sent the
   * link: leaving it is withdrawing the advertisement, while leaving a private
   * link room only closes the panel. The client needs the difference to ask the
   * right question on the way out.
   */
  lobbyOpen?: boolean
  rematchOffer?: {
    fromPlayerId: string
    fromPlayerName: string
    timeControlMs: number
    incrementMs: number
    /** Server clock at the moment the offer was written. Absent on offers from before the ttl existed. */
    createdAtMs?: number
  }
  /**
   * The room a rematch moved this game into, once an offer was accepted.
   *
   * The finished room keeps this pointer so the player who offered — still
   * polling the old room — can follow to the new game. It is absent on a room
   * that was never rematched.
   */
  rematchRoomId?: string
  drawOffer?: {
    fromPlayerId: string
    fromPlayerName: string
  }
  /**
   * How many draw offers each colour has had refused in this game — what the
   * send button is spent against. Absent on snapshots from before counting.
   */
  drawDeclines?: { white: number; black: number }
  /** Opening countdown. Absent on snapshots from before this feature existed. */
  firstMove?: FirstMoveTimer
}

export interface PlayerSession {
  playerId: string
  color: PlayerColor | null
}

export interface RoomSession {
  token: string
  playerId: string
  color: PlayerColor | null
  name: string
}

/**
 * One waiting game in the public lobby.
 *
 * Enough to render a row and take the seat: who opened it, how long a side has, and
 * which room to join. Deliberately not a snapshot — the list is public, so it carries
 * nothing about a game beyond what the row shows to anybody who walks in.
 */
export interface LobbyGame {
  roomId: string
  /** The creator's display name. */
  playerName: string
  timeControlMs: number
  incrementMs: number
  /** When the game was opened, used for the "waiting since" column and the ordering. */
  createdAt: string
  /**
   * Whether the reader opened this game, decided from their own seat on the server.
   *
   * A creator cannot join their own game, and this is what the row uses to say so
   * rather than offering a seat that would fail.
   */
  isOwn: boolean
}

/**
 * How long a rematch offer stays answerable.
 *
 * Sent from the server clock (`createdAtMs` on the offer) so both sides are
 * measuring the same dead line, and only ever ended by an answer: a silently
 * expired offer is not a decline — the offered player read it, did nothing,
 * and the prompt simply went away.
 */
export const REMATCH_OFFER_TTL_MS = 15_000

/**
 * How many draw offers one seat may have refused by the opponent before the
 * button stops asking. The count is declined offers, not sends.
 */
export const DRAW_OFFER_DECLINE_LIMIT = 3

/** When an offer stops being answerable, in the same clock that stamped it. */
export function rematchOfferExpiresAt(
  offer: { createdAtMs?: unknown } | null | undefined,
  now = Date.now(),
): number {
  return (
    (typeof offer?.createdAtMs === "number" ? offer.createdAtMs : now) +
    REMATCH_OFFER_TTL_MS
  )
}

/** Whether an offer has outlived its validity window and must go unanswered. */
export function isRematchOfferExpired(
  offer: { createdAtMs?: unknown } | null | undefined,
  now = Date.now(),
): boolean {
  // Offers from before the ttl existed carried no stamp; answering them was always
  // possible, so they are treated as fresh rather than as already dead.
  return (
    typeof offer?.createdAtMs === "number" &&
    offer.createdAtMs + REMATCH_OFFER_TTL_MS <= now
  )
}
