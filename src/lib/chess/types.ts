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
export interface FirstMoveTimer {
  msLeft: number | null
  seconds: number | null
  aborted: boolean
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
  createdAt: number
  updatedAt: number
  rematchOffer?: {
    fromPlayerId: string
    fromPlayerName: string
    timeControlMs: number
    incrementMs: number
  }
  drawOffer?: {
    fromPlayerId: string
    fromPlayerName: string
  }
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
