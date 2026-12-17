import type { Square } from 'chess.js'

/**
 * The colours a coach can draw with. Green and blue are the two the reference
 * assigns to Shift and Alt; amber is the default so a mark made without a modifier
 * is still visible on both a light and a dark square.
 */
export type ClassroomDrawColor = 'amber' | 'green' | 'blue'

export interface ClassroomArrow {
  from: Square
  to: Square
  color: ClassroomDrawColor
  /** The participant who drew it; null or absent is the coach's own layer. */
  ownerId?: string | null
}

export interface ClassroomHighlight {
  square: Square
  color: ClassroomDrawColor
  ownerId?: string | null
}

/** What the coach has drawn on the current position. Cleared when the position moves. */
export interface ClassroomDrawing {
  arrows: ClassroomArrow[]
  highlights: ClassroomHighlight[]
}

/** One half-move, stored so the line can be replayed from any starting position. */
export interface ClassroomMove {
  from: Square
  to: Square
  san: string
  /** The piece that moved, as the board draws it: `wp`, `bn`. */
  piece: string
  color: 'white' | 'black'
  promotion?: 'q' | 'r' | 'b' | 'n'
}

/**
 * The coach's engine answer for one position, when they choose to share it.
 *
 * The host's browser is still the only place the engine runs. This is the answer it
 * agreed to publish, tagged with the FEN it belongs to so a student can tell whether
 * the position on their board has moved on since the answer arrived.
 */
export interface ClassroomAnalysis {
  fen: string
  /** The evaluation of the position in White's frame, as the bar reads it. */
  cp: number
  bestFrom: Square
  bestTo: Square
  bestSan?: string
}

/**
 * The board as the room sees it.
 *
 * `fen` and `pgn` are derived from `startFen`, `moves` and `ply` whenever a write
 * lands. They are stored anyway because the client and the server must agree on the
 * exact position a given version describes, and deriving it in two places is how a
 * board and its move list drift apart.
 */
export interface ClassroomState {
  startFen: string
  moves: ClassroomMove[]
  /** How many moves of the line are on the board: 0 is the start, `moves.length` the end. */
  ply: number
  fen: string
  pgn: string
  orientation: 'white' | 'black'
  /**
   * Whether the coach's screen draws the engine evaluation.
   *
   * Turning this off also stops sharing: an analysis the coach cannot see must not
   * stay on the students' boards.
   */
  onlyCoach: boolean
  /** When true, the coach's latest engine answer is sent to every student. */
  shareAnalysis: boolean
  /** The last answer the coach chose to share, for the position named by its FEN. */
  analysis: ClassroomAnalysis | null
  /** Every mark on the board: the coach's layer plus each student's shared layer. */
  drawing: ClassroomDrawing
  /**
   * When true, students' marks are shared with the room. When false a student still
   * draws, but only on their own screen until the coach opens access.
   */
  studentDrawing: boolean
  /**
   * Bumped whenever the board wipes every mark (move, reset, coach's eraser), so a
   * student's private layer knows to clear with everyone else's.
   */
  drawingEpoch: number
  /** The timed game currently played on the classroom board, if any. */
  match: ClassroomMatch | null
  updatedAt: number
}

export type ClassroomMatchStatus = 'active' | 'finished'
export type ClassroomMatchWinner = 'white' | 'black' | null
export type ClassroomMatchEndReason =
  | 'checkmate'
  | 'stalemate'
  | 'repetition'
  | 'material'
  | 'fifty'
  | 'draw'
  | 'timeout'
  | 'ended'

/**
 * A game started by the coach between two people in the class.
 *
 * The board is still the classroom board; this record tells it who owns each side,
 * when the running clock started and how the game ended. `turnStartedAt` is the
 * anchor for the side named by `fen`, so a reader can derive both clocks without a
 * write on every tick.
 */
export interface ClassroomMatch {
  id: string
  whiteId: string
  blackId: string
  whiteName: string
  blackName: string
  timeControlMs: number
  incrementMs: number
  whiteTimeMs: number
  blackTimeMs: number
  turnStartedAt: number | null
  status: ClassroomMatchStatus
  winner: ClassroomMatchWinner
  endReason: ClassroomMatchEndReason | null
  startedAt: number
  finishedAt: number | null
}

export type ClassroomControl = 'none' | 'white' | 'black' | 'full'
export type ClassroomRole = 'host' | 'student'

export interface ClassroomParticipant {
  id: string
  name: string
  role: ClassroomRole
  control: ClassroomControl
  /** Each channel is closed independently by the coach. */
  chatMuted: boolean
  micMuted: boolean
  /** True while this participant holds an audio-call seat. */
  inCall: boolean
  joinedAt: number
  lastSeenAt: number
  /** True when the participant has reported in recently enough to be in the room. */
  online: boolean
}

export type ClassroomMode = 'online' | 'offline'

export interface ClassroomRoom {
  roomId: string
  title: string
  hostName: string
  mode: ClassroomMode
  openEnrollment: boolean
  state: ClassroomState
  version: number
  createdAt: number
  updatedAt: number
  /** Null means unlimited; a number is the total including the host. */
  maxParticipants: number | null
  participantCount: number
  myRole: ClassroomRole
  myControl: ClassroomControl
}

export type ClassroomEventKind = 'chat' | 'signal' | 'system'

export interface ClassroomEvent {
  id: number
  kind: ClassroomEventKind
  senderId: string | null
  senderName: string | null
  targetId: string | null
  payload: Record<string, unknown>
  createdAt: number
}

export interface ClassroomSession {
  room: ClassroomRoom
  participants: ClassroomParticipant[]
  events: ClassroomEvent[]
  me: ClassroomParticipant
}

export interface ClassroomJoinResult extends ClassroomSession {
  token: string
}

export interface ClassroomCreateResult extends ClassroomJoinResult {}

/**
 * The messages the two ends of a peer connection exchange.
 *
 * Kept as a discriminated union so a candidate cannot be mistaken for an offer and
 * so the receiver's `switch` is exhaustive. `sdp` is carried as text because that is
 * what `RTCSessionDescription` wants and what JSON can hold. ICE candidates are
 * batched: one row and one doorbell per few hundred milliseconds instead of one
 * per candidate.
 */
export type ClassroomSignal =
  | { type: 'offer'; sdp: string }
  | { type: 'answer'; sdp: string }
  | { type: 'ice'; candidates: RTCIceCandidateInit[] }
  | { type: 'media'; audio: boolean }
  | { type: 'hangup' }

export type ClassroomStateAction =
  | { type: 'move'; from: string; to: string; promotion?: 'q' | 'r' | 'b' | 'n' }
  | { type: 'navigate'; ply: number }
  | { type: 'load'; fen?: string; pgn?: string; startFen?: string; moves?: string[] }
  | {
      type: 'set'
      orientation?: 'white' | 'black'
      onlyCoach?: boolean
      shareAnalysis?: boolean
      openEnrollment?: boolean
      studentDrawing?: boolean
    }
  | { type: 'analysis'; analysis: ClassroomAnalysis }
  | { type: 'drawing'; drawing: ClassroomDrawing; fen?: string }
  | { type: 'clearDrawing' }
  | { type: 'reset' }
  | { type: 'control'; participantId: string; control: ClassroomControl }
  | {
      type: 'moderate'
      participantId: string
      chatMuted?: boolean
      micMuted?: boolean
    }
  | { type: 'kick'; participantId: string; durationMs?: number | null }
  | {
      type: 'startMatch'
      whiteId: string
      blackId: string
      timeControlMs: number
      incrementMs: number
    }
  | { type: 'endMatch' }

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

export const EMPTY_DRAWING: ClassroomDrawing = { arrows: [], highlights: [] }
