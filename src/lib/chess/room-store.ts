import { Chess, Move } from 'chess.js'
import { randomUUID } from 'crypto'
import {
  ChatMessage,
  LastMove,
  MoveHistoryEntry,
  PieceCode,
  PlayerColor,
  RoomPlayer,
  RoomSession,
  RoomSnapshot,
  RoomStatus,
} from './types'
import { assertChessRuntimeSafety, getChessRuntimeConfig } from './runtime-config'
import { ChessApiError } from './api-error'
import { CHAT_BLOCKED_MESSAGE, filterChatText, NAME_BLOCKED_MESSAGE } from '@/lib/moderation/chat-filter'

type EventType = 'snapshot' | 'move' | 'room-created' | 'player-joined' | 'resigned' | 'game-over' | 'chat' | 'rematch-offer' | 'rematch-accepted'

interface RoomEvent {
  id: number
  type: EventType
  roomId: string
  at: number
  snapshot: RoomSnapshot
}

interface SessionRecord {
  token: string
  playerId: string
  color: PlayerColor | null
  name: string
  clientId: string
}

interface RoomState {
  id: string
  status: RoomStatus
  chess: Chess
  players: {
    white: RoomPlayer | null
    black: RoomPlayer | null
  }
  sessionsByToken: Map<string, SessionRecord>
  subscribers: Set<(event: RoomEvent) => void>
  sequence: number
  lastMove: LastMove | null
  moveHistory: MoveHistoryEntry[]
  chatMessages: ChatMessage[]
  winner: PlayerColor | null
  drawReason: string | null
  matchAnyTimeControl: boolean
  quickMatchQueue: boolean
  drawOffer: {
    fromPlayerId: string
    fromPlayerName: string
  } | null
  timeControlMs: number
  incrementMs: number
  whiteTimeMs: number
  blackTimeMs: number
  activeSince: number | null
  createdAt: number
  updatedAt: number
  rematchOffer: {
    fromPlayerId: string
    fromPlayerName: string
    timeControlMs: number
    incrementMs: number
  } | null
}

const ROOM_ID_LENGTH = 6
const runtimeConfig = getChessRuntimeConfig()
const MAX_ROOMS = runtimeConfig.roomStoreMaxRooms
const ROOM_TTL_MS = runtimeConfig.roomStoreTtlMs
const MATCH_ANY_FALLBACK_TIME_CONTROL_MS = 24 * 60 * 60_000
const MATCH_ANY_FALLBACK_INCREMENT_MS = 0
const ALLOWED_CHAT_TEXTS = new Set([
  'ایول',
  'عجب حرکتی بود',
  'دمت گرم',
  'نوبت تو',
  'آفرین',
  'حرکت خوبی بود',
  'خوبه!',
])
const ALLOWED_CHAT_STICKERS = new Set([
  '👍',
  '🔥',
  '👏',
  '😀',
  '😍',
  '✨',
  '🎯',
  '😮',
  '😅',
  '😎',
  '🤯',
  '🙏',
  '🙌',
  '💪',
  '😂',
  '🤝',
  '♔',
  '♕',
  '♖',
  '♗',
  '♘',
  '♙',
  '♚',
  '♛',
  '♜',
  '♝',
  '♞',
  '♟',
])


function randomRoomId(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let output = ''
  for (let i = 0; i < ROOM_ID_LENGTH; i += 1) {
    const idx = Math.floor(Math.random() * alphabet.length)
    output += alphabet[idx]
  }
  return output
}

function normalizeColor(turn: 'w' | 'b'): PlayerColor {
  return turn === 'w' ? 'white' : 'black'
}

function describeDraw(chess: Chess): string {
  if (chess.isStalemate()) return 'Stalemate'
  if (chess.isThreefoldRepetition()) return 'Threefold repetition'
  if (chess.isInsufficientMaterial()) return 'Insufficient material'
  if (chess.isDrawByFiftyMoves()) return 'Fifty-move rule'
  return 'Draw'
}

function clampMs(ms: number): number {
  return Math.max(0, Math.floor(ms))
}

export class RoomStore {
  private rooms = new Map<string, RoomState>()

  private findWaitingRoom(input: {
    name: string
    clientId?: string
    timeControlMs: number
    incrementMs: number
    matchAnyTimeControl: boolean
    excludeRoomId?: string
  }): RoomState | null {
    const excludedRoomId = input.excludeRoomId?.trim().toUpperCase()
    const waitingRooms = Array.from(this.rooms.values())
      .filter((room) => {
        if (room.status !== 'waiting' || room.players.black) {
          return false
        }
        if (!room.players.white) {
          return false
        }
        // private invite rooms are never auto-matched, only rooms from the quick match queue
        if (!room.quickMatchQueue) {
          return false
        }
        if (input.clientId) {
          const isSameClient = Array.from(room.sessionsByToken.values()).some(
            (session) => session.clientId === input.clientId
          )
          if (isSameClient) {
            return false
          }
        }
        if (excludedRoomId && room.id === excludedRoomId) {
          return false
        }
        if (input.matchAnyTimeControl || room.matchAnyTimeControl) {
          return true
        }
        return room.timeControlMs === input.timeControlMs && room.incrementMs === input.incrementMs
      })
      .sort((left, right) => left.createdAt - right.createdAt)

    return waitingRooms[0] ?? null
  }

  private cleanupExpiredRooms(): void {
    const now = Date.now()
    this.rooms.forEach((room, roomId) => {
      const isExpired = now - room.updatedAt > ROOM_TTL_MS
      if (isExpired && room.subscribers.size === 0) {
        this.rooms.delete(roomId)
      }
    })
    if (this.rooms.size <= MAX_ROOMS) return
    const sortedByAge = Array.from(this.rooms.values()).sort((a, b) => a.updatedAt - b.updatedAt)
    sortedByAge.forEach((room) => {
      if (this.rooms.size <= MAX_ROOMS) return
      if (room.subscribers.size === 0) {
        this.rooms.delete(room.id)
      }
    })
  }

  private getRoomOrThrow(roomId: string): RoomState {
    const normalizedRoomId = roomId.trim().toUpperCase()
    const room = this.rooms.get(normalizedRoomId)
    if (!room) {
      throw new ChessApiError(404, 'ROOM_NOT_FOUND', 'Room not found.')
    }
    return room
  }

  private applyTurnClock(room: RoomState, now: number): boolean {
    if (room.status !== 'active' || room.activeSince === null) return false
    const elapsed = now - room.activeSince
    if (elapsed <= 0) return false

    const currentTurn = normalizeColor(room.chess.turn())
    if (currentTurn === 'white') {
      room.whiteTimeMs = clampMs(room.whiteTimeMs - elapsed)
      if (room.whiteTimeMs <= 0) {
        room.whiteTimeMs = 0
        room.status = 'timeout'
        room.winner = 'black'
        room.drawReason = null
        room.activeSince = null
        return true
      }
    } else {
      room.blackTimeMs = clampMs(room.blackTimeMs - elapsed)
      if (room.blackTimeMs <= 0) {
        room.blackTimeMs = 0
        room.status = 'timeout'
        room.winner = 'white'
        room.drawReason = null
        room.activeSince = null
        return true
      }
    }
    // Advance the clock anchor so future ticks only subtract new elapsed time.
    room.activeSince = now
    return false
  }

  private snapshotFor(room: RoomState): RoomSnapshot {
    return {
      roomId: room.id,
      status: room.status,
      fen: room.chess.fen(),
      pgn: room.chess.pgn(),
      turn: normalizeColor(room.chess.turn()),
      winner: room.winner,
      drawReason: room.drawReason,
      lastMove: room.lastMove,
      chatMessages: room.chatMessages,
      moves: room.moveHistory,
      players: {
        white: room.players.white,
        black: room.players.black,
      },
      spectatorCount: Array.from(room.sessionsByToken.values()).filter((session) => session.color === null).length,
      timeControlMs: room.timeControlMs,
      incrementMs: room.incrementMs,
      whiteTimeMs: room.whiteTimeMs,
      blackTimeMs: room.blackTimeMs,
      activeSince: room.activeSince,
      createdAt: room.createdAt,
      updatedAt: room.updatedAt,
      rematchOffer: room.rematchOffer ?? undefined,
      drawOffer: room.drawOffer ?? undefined,
    }
  }

  private emit(room: RoomState, type: EventType): RoomSnapshot {
    const snapshot = this.snapshotFor(room)
    const event: RoomEvent = {
      id: room.sequence,
      type,
      roomId: room.id,
      at: Date.now(),
      snapshot,
    }
    room.sequence += 1
    room.subscribers.forEach((listener) => {
      listener(event)
    })
    return snapshot
  }

  private ensurePlayerToken(room: RoomState, token: string): SessionRecord {
    const session = room.sessionsByToken.get(token)
    if (!session) {
      throw new ChessApiError(401, 'INVALID_TOKEN', 'Invalid player session token.')
    }
    return session
  }

  createRoom(input: {
    name: string
    timeControlMs: number
    incrementMs: number
    matchAnyTimeControl?: boolean
    quickMatchQueue?: boolean
    clientId?: string
  }): {
    snapshot: RoomSnapshot
    session: SessionRecord
  } {
    const name = input.name.trim()
    if (name.length < 2) {
      throw new ChessApiError(400, 'INVALID_NAME', 'Player name must be at least 2 characters.')
    }
    if (!filterChatText(name).allowed) {
      throw new ChessApiError(400, 'INVALID_NAME', NAME_BLOCKED_MESSAGE)
    }
    const now = Date.now()
    const roomId = (() => {
      let candidate = randomRoomId()
      while (this.rooms.has(candidate)) {
        candidate = randomRoomId()
      }
      return candidate
    })()

    const playerId = randomUUID()
    const token = randomUUID()
    const whitePlayer: RoomPlayer = { id: playerId, name, color: 'white' }
    const room: RoomState = {
      id: roomId,
      status: 'waiting',
      chess: new Chess(),
      players: {
        white: whitePlayer,
        black: null,
      },
      sessionsByToken: new Map([
        [
          token,
          {
            token,
            playerId,
            color: 'white',
            name,
            clientId: input.clientId?.trim() || '',
          },
        ],
      ]),
      subscribers: new Set(),
      sequence: 1,
      lastMove: null,
      chatMessages: [],
      winner: null,
      drawReason: null,
      matchAnyTimeControl: Boolean(input.matchAnyTimeControl),
      quickMatchQueue: Boolean(input.quickMatchQueue),
      drawOffer: null,
      timeControlMs: input.timeControlMs,
      incrementMs: input.incrementMs,
      whiteTimeMs: input.timeControlMs,
      blackTimeMs: input.timeControlMs,
      moveHistory: [],
      activeSince: null,
      createdAt: now,
      updatedAt: now,
      rematchOffer: null,
    }

    this.rooms.set(room.id, room)
    this.cleanupExpiredRooms()
    const snapshot = this.emit(room, 'room-created')
    return { snapshot, session: room.sessionsByToken.get(token)! }
  }

  quickMatch(input: {
    name: string
    timeControlMs: number
    incrementMs: number
    matchAnyTimeControl: boolean
    excludeRoomId?: string
    abandonRoomId?: string
    clientId?: string
  }): {
    snapshot: RoomSnapshot
    session: SessionRecord
    matchedRoom: boolean
  } {
    const name = input.name.trim()
    if (name.length < 2) {
      throw new ChessApiError(400, 'INVALID_NAME', 'Player name must be at least 2 characters.')
    }
    if (!filterChatText(name).allowed) {
      throw new ChessApiError(400, 'INVALID_NAME', NAME_BLOCKED_MESSAGE)
    }

    this.cleanupExpiredRooms()

    // Release the room the caller is giving up so retrying does not leave a trail
    // of waiting rooms. findWaitingRoom already refuses rooms this client owns,
    // so the leftovers could never be claimed by the same player, only by others.
    if (input.abandonRoomId && input.clientId) {
      const roomId = input.abandonRoomId.trim().toUpperCase()
      const room = this.rooms.get(roomId)
      if (room && room.status === 'waiting' && !room.players.black) {
        const ownsWhiteSeat = Array.from(room.sessionsByToken.values()).some(
          (session) => session.clientId === input.clientId && session.color === 'white'
        )
        if (ownsWhiteSeat) {
          room.subscribers.clear()
          this.rooms.delete(room.id)
        }
      }
    }

    const waitingRoom = this.findWaitingRoom({
      name,
      clientId: input.clientId,
      timeControlMs: input.timeControlMs,
      incrementMs: input.incrementMs,
      matchAnyTimeControl: input.matchAnyTimeControl,
      excludeRoomId: input.excludeRoomId,
    })

    if (!waitingRoom) {
      const created = this.createRoom({
        name,
        timeControlMs: input.matchAnyTimeControl ? MATCH_ANY_FALLBACK_TIME_CONTROL_MS : input.timeControlMs,
        incrementMs: input.matchAnyTimeControl ? MATCH_ANY_FALLBACK_INCREMENT_MS : input.incrementMs,
        matchAnyTimeControl: input.matchAnyTimeControl,
        quickMatchQueue: true,
        clientId: input.clientId,
      })
      return {
        ...created,
        matchedRoom: false,
      }
    }

    const now = Date.now()
    const token = randomUUID()
    const playerId = randomUUID()
    const waitingPlayer = waitingRoom.players.white
    if (!waitingPlayer) {
      throw new ChessApiError(409, 'ROOM_NOT_AVAILABLE', 'Room is not available for quick match.')
    }
    const waitingSession = Array.from(waitingRoom.sessionsByToken.values()).find(
      (sessionItem) => sessionItem.playerId === waitingPlayer.id
    )
    if (!waitingSession) {
      throw new ChessApiError(409, 'ROOM_NOT_AVAILABLE', 'Room player session is not available.')
    }

    if (waitingRoom.matchAnyTimeControl && input.matchAnyTimeControl) {
      waitingRoom.timeControlMs = MATCH_ANY_FALLBACK_TIME_CONTROL_MS
      waitingRoom.incrementMs = MATCH_ANY_FALLBACK_INCREMENT_MS
    } else if (waitingRoom.matchAnyTimeControl && !input.matchAnyTimeControl) {
      waitingRoom.timeControlMs = input.timeControlMs
      waitingRoom.incrementMs = input.incrementMs
    }

    const newPlayerIsWhite = Math.random() < 0.5
    const color: PlayerColor = newPlayerIsWhite ? 'white' : 'black'
    if (newPlayerIsWhite) {
      waitingRoom.players.white = { id: playerId, name, color: 'white' }
      waitingRoom.players.black = { ...waitingPlayer, color: 'black' }
      waitingSession.color = 'black'
    } else {
      waitingRoom.players.white = { ...waitingPlayer, color: 'white' }
      waitingRoom.players.black = { id: playerId, name, color: 'black' }
      waitingSession.color = 'white'
    }
    waitingRoom.status = 'active'
    waitingRoom.matchAnyTimeControl = false
    waitingRoom.quickMatchQueue = false
    waitingRoom.whiteTimeMs = waitingRoom.timeControlMs
    waitingRoom.blackTimeMs = waitingRoom.timeControlMs
    waitingRoom.activeSince = now

    const session: SessionRecord = {
      token,
      playerId,
      color,
      name,
      clientId: input.clientId?.trim() || '',
    }
    waitingRoom.sessionsByToken.set(token, session)
    waitingRoom.updatedAt = now

    const snapshot = this.emit(waitingRoom, 'player-joined')
    return {
      snapshot,
      session,
      matchedRoom: true,
    }
  }

  joinRoom(input: { roomId: string; name: string; clientId?: string }): {
    snapshot: RoomSnapshot
    session: SessionRecord
  } {
    const room = this.getRoomOrThrow(input.roomId)
    const name = input.name.trim()
    if (name.length < 2) {
      throw new ChessApiError(400, 'INVALID_NAME', 'Player name must be at least 2 characters.')
    }
    if (!filterChatText(name).allowed) {
      throw new ChessApiError(400, 'INVALID_NAME', NAME_BLOCKED_MESSAGE)
    }
    const now = Date.now()
    const token = randomUUID()
    const playerId = randomUUID()
    let color: PlayerColor | null = null

    const joiningClientId = input.clientId?.trim() || ''

    if (!room.players.black) {
      if (joiningClientId) {
        const isSameClient = Array.from(room.sessionsByToken.values()).some(
          (existingSession) => existingSession.clientId === joiningClientId
        )
        if (isSameClient) {
          throw new ChessApiError(409, 'SELF_MATCH_FORBIDDEN', 'Cannot join your own waiting room.')
        }
      }
      color = 'black'
      room.players.black = { id: playerId, name, color }
      if (room.status === 'waiting') {
        room.status = 'active'
        room.activeSince = now
      }
    } else {
      // Both players already joined - reject new joins (no spectators allowed)
      throw new ChessApiError(409, 'ROOM_FULL', 'This game already has two players. Spectators are not allowed.')
    }

    const session: SessionRecord = {
      token,
      playerId,
      color,
      name,
      clientId: joiningClientId,
    }
    room.sessionsByToken.set(token, session)
    room.updatedAt = now
    const snapshot = this.emit(room, 'player-joined')
    return { snapshot, session }
  }

  getRoomSnapshot(roomId: string): RoomSnapshot {
    const room = this.getRoomOrThrow(roomId)
    this.evaluateClock(room.id)
    return this.snapshotFor(room)
  }

  evaluateClock(roomId: string): RoomSnapshot {
    const room = this.getRoomOrThrow(roomId)
    if (room.status !== 'active') {
      return this.snapshotFor(room)
    }

    const now = Date.now()
    const timedOut = this.applyTurnClock(room, now)
    room.updatedAt = now

    if (timedOut) {
      return this.emit(room, 'game-over')
    }

    return this.snapshotFor(room)
  }

  getSession(roomId: string, token: string | null): SessionRecord | null {
    if (!token) return null
    const room = this.getRoomOrThrow(roomId)
    return room.sessionsByToken.get(token) ?? null
  }

  makeMove(input: {
    roomId: string
    token: string
    from: string
    to: string
    promotion?: 'q' | 'r' | 'b' | 'n'
  }): RoomSnapshot {
    const room = this.getRoomOrThrow(input.roomId)
    const session = this.ensurePlayerToken(room, input.token)
    if (session.color === null) {
      throw new ChessApiError(403, 'SPECTATOR_FORBIDDEN', 'Spectators cannot make moves.')
    }
    if (room.status !== 'active') {
      throw new ChessApiError(409, 'GAME_NOT_ACTIVE', 'Game is not active.')
    }

    const clockSnapshot = this.evaluateClock(room.id)
    if (clockSnapshot.status === 'timeout') {
      throw new ChessApiError(409, 'TIMEOUT', 'Current player lost on time.')
    }

    const turn = normalizeColor(room.chess.turn())
    if (turn !== session.color) {
      throw new ChessApiError(403, 'NOT_YOUR_TURN', 'It is not your turn.')
    }

    let move: Move
    try {
      const nextMove = room.chess.move({
        from: input.from,
        to: input.to,
        promotion: input.promotion,
      })
      if (!nextMove) {
        throw new ChessApiError(400, 'INVALID_MOVE', 'Illegal move.')
      }
      move = nextMove
    } catch {
      throw new ChessApiError(400, 'INVALID_MOVE', 'Illegal move.')
    }

    const piece = `${move.color}${move.piece}` as PieceCode

    room.lastMove = { from: move.from, to: move.to, san: move.san }
    if (session.color === 'white') {
      room.whiteTimeMs = clampMs(room.whiteTimeMs + room.incrementMs)
    } else {
      room.blackTimeMs = clampMs(room.blackTimeMs + room.incrementMs)
    }

    const moveEntry: MoveHistoryEntry = {
      from: move.from,
      to: move.to,
      san: move.san,
      piece,
      createdAt: Date.now(),
      whiteTimeMs: room.whiteTimeMs,
      blackTimeMs: room.blackTimeMs,
    }
    room.moveHistory = [...room.moveHistory, moveEntry]
    // a move declines a pending draw offer
    room.drawOffer = null

    if (room.chess.isCheckmate()) {
      room.status = 'checkmate'
      room.winner = session.color
      room.drawReason = null
      room.activeSince = null
      room.updatedAt = Date.now()
      return this.emit(room, 'game-over')
    }

    if (room.chess.isDraw()) {
      room.status = 'draw'
      room.winner = null
      room.drawReason = describeDraw(room.chess)
      room.activeSince = null
      room.updatedAt = Date.now()
      return this.emit(room, 'game-over')
    }

    room.status = 'active'
    room.winner = null
    room.drawReason = null
    room.activeSince = Date.now()
    room.updatedAt = room.activeSince
    return this.emit(room, 'move')
  }

  sendChatMessage(input: {
    roomId: string
    token: string
    kind: 'text' | 'sticker'
    value: string
  }): RoomSnapshot {
    const room = this.getRoomOrThrow(input.roomId)
    const session = this.ensurePlayerToken(room, input.token)
    if (session.color === null) {
      throw new ChessApiError(403, 'SPECTATOR_FORBIDDEN', 'Spectators cannot send chat messages.')
    }

    const kind = input.kind
    if (kind !== 'text' && kind !== 'sticker') {
      throw new ChessApiError(400, 'INVALID_CHAT_KIND', 'Chat kind must be text or sticker.')
    }
    const value = input.value.trim()
    if (!value) {
      throw new ChessApiError(400, 'INVALID_CHAT_MESSAGE', 'Chat message cannot be empty.')
    }
    if (value.length > 64) {
      throw new ChessApiError(400, 'INVALID_CHAT_MESSAGE', 'Chat message is too long.')
    }

    if (kind === 'text' && !ALLOWED_CHAT_TEXTS.has(value)) {
      throw new ChessApiError(400, 'INVALID_CHAT_MESSAGE', 'This quick chat text is not allowed.')
    }
    // The same content list as the Supabase-backed rooms and every other
    // user-written field. A refusal says nothing about which word matched.
    if (!filterChatText(value).allowed) {
      throw new ChessApiError(400, 'CHAT_BLOCKED', CHAT_BLOCKED_MESSAGE)
    }
    if (kind === 'sticker' && !ALLOWED_CHAT_STICKERS.has(value)) {
      throw new ChessApiError(400, 'INVALID_CHAT_MESSAGE', 'This sticker is not allowed.')
    }

    const chatMessage: ChatMessage = {
      id: randomUUID(),
      senderColor: session.color,
      senderName: session.name,
      type: kind,
      value,
      createdAt: Date.now(),
    }
    room.chatMessages = [...room.chatMessages.slice(-29), chatMessage]
    room.updatedAt = Date.now()
    return this.emit(room, 'chat')
  }

  resign(input: { roomId: string; token: string }): RoomSnapshot {
    const room = this.getRoomOrThrow(input.roomId)
    const session = this.ensurePlayerToken(room, input.token)
    if (!session.color) {
      throw new ChessApiError(403, 'SPECTATOR_FORBIDDEN', 'Spectators cannot resign.')
    }
    if (room.status !== 'active' && room.status !== 'waiting') {
      throw new ChessApiError(409, 'GAME_FINISHED', 'Game is already finished.')
    }

    room.status = 'checkmate'
    room.winner = session.color === 'white' ? 'black' : 'white'
    room.drawReason = `${session.name} resigned`
    room.activeSince = null
    room.updatedAt = Date.now()
    return this.emit(room, 'resigned')
  }

  offerDraw(input: { roomId: string; token: string; accept: boolean }): RoomSnapshot {
    const room = this.getRoomOrThrow(input.roomId)
    const session = this.ensurePlayerToken(room, input.token)
    if (!session.color) {
      throw new ChessApiError(403, 'SPECTATOR_FORBIDDEN', 'Spectators cannot offer draw.')
    }
    if (room.status !== 'active') {
      throw new ChessApiError(409, 'GAME_FINISHED', 'Game is not active.')
    }

    const finishDraw = (): RoomSnapshot => {
      room.status = 'draw'
      room.winner = null
      room.drawReason = 'Draw by agreement'
      room.drawOffer = null
      room.activeSince = null
      room.updatedAt = Date.now()
      return this.emit(room, 'game-over')
    }

    const pendingOffer = room.drawOffer
    if (input.accept) {
      if (!pendingOffer) {
        throw new ChessApiError(409, 'DRAW_NOT_OFFERED', 'No draw offer is pending.')
      }
      if (pendingOffer.fromPlayerId === session.playerId) {
        throw new ChessApiError(409, 'DRAW_NOT_OFFERED', 'You cannot accept your own draw offer.')
      }
      return finishDraw()
    }

    if (pendingOffer?.fromPlayerId === session.playerId) {
      throw new ChessApiError(409, 'DRAW_OFFER_PENDING', 'Your draw offer is already waiting for a reply.')
    }

    // offering while the opponent already offered is treated as accepting it
    if (pendingOffer) {
      return finishDraw()
    }

    room.drawOffer = {
      fromPlayerId: session.playerId,
      fromPlayerName: session.name,
    }

    // Send draw offer as a chat message to opponent
    const chatMessage: ChatMessage = {
      id: randomUUID(),
      senderColor: session.color,
      senderName: session.name,
      type: 'text',
      value: `${session.name} offers a draw`,
      createdAt: Date.now(),
    }
    room.chatMessages = [...room.chatMessages.slice(-29), chatMessage]
    room.updatedAt = Date.now()
    return this.emit(room, 'chat')
  }

  offerRematch(input: { roomId: string; token: string }): RoomSnapshot {
    const room = this.getRoomOrThrow(input.roomId)
    const session = this.ensurePlayerToken(room, input.token)
    if (!session.color) {
      throw new ChessApiError(403, 'SPECTATOR_FORBIDDEN', 'Spectators cannot offer rematch.')
    }
    if (room.status === 'active' || room.status === 'waiting') {
      throw new ChessApiError(409, 'GAME_NOT_FINISHED', 'Game is still in progress.')
    }

    // Check if opponent is still available (not in another active game)
    const opponentColor = session.color === 'white' ? 'black' : 'white'
    const opponentPlayer = opponentColor === 'white' ? room.players.white : room.players.black
    if (!opponentPlayer) {
      throw new ChessApiError(404, 'OPPONENT_NOT_FOUND', 'Opponent not found.')
    }

    const opponentSession = Array.from(room.sessionsByToken.values()).find(
      (s) => s.playerId === opponentPlayer.id
    )
    if (!opponentSession) {
      throw new ChessApiError(404, 'OPPONENT_NOT_FOUND', 'Opponent session not found.')
    }

    // Check if opponent is already in another active game by iterating all rooms
    const isOpponentInGame = Array.from(this.rooms.values()).some(
      (r) =>
        r.id !== room.id &&
        (r.status === 'active' || r.status === 'waiting') &&
        Array.from(r.sessionsByToken.values()).some((s) => s.playerId === opponentPlayer.id)
    )
    if (isOpponentInGame) {
      throw new ChessApiError(409, 'OPPONENT_IN_GAME', 'حریف در حال بازی کردن است.')
    }

    room.rematchOffer = {
      fromPlayerId: session.playerId,
      fromPlayerName: session.name,
      timeControlMs: room.timeControlMs,
      incrementMs: room.incrementMs,
    }
    room.updatedAt = Date.now()
    return this.emit(room, 'rematch-offer')
  }

  acceptRematch(input: { roomId: string; token: string }): {
    snapshot: RoomSnapshot
    session: SessionRecord
  } {
    const room = this.getRoomOrThrow(input.roomId)
    const session = this.ensurePlayerToken(room, input.token)
    if (!session.color) {
      throw new ChessApiError(403, 'SPECTATOR_FORBIDDEN', 'Spectators cannot accept rematch.')
    }
    if (!room.rematchOffer) {
      throw new ChessApiError(409, 'NO_REMATCH_OFFER', 'No rematch offer found.')
    }
    if (room.rematchOffer.fromPlayerId === session.playerId) {
      throw new ChessApiError(409, 'SELF_REMATCH', 'Cannot accept your own rematch offer.')
    }

    const now = Date.now()
    const newRoomId = (() => {
      let candidate = randomRoomId()
      while (this.rooms.has(candidate)) {
        candidate = randomRoomId()
      }
      return candidate
    })()

    // Build two sessions from existing players
    const offererPlayerId = room.rematchOffer.fromPlayerId
    const offererSession = Array.from(room.sessionsByToken.values()).find(
      (s) => s.playerId === offererPlayerId
    )
    const acceptorSession = session

    if (!offererSession) {
      throw new ChessApiError(404, 'OFFERER_NOT_FOUND', 'Rematch offerer not found.')
    }

    // Randomize colors
    const newPlayerIsWhite = Math.random() < 0.5
    const newWhiteToken = randomUUID()
    const newBlackToken = randomUUID()

    const newWhitePlayer: RoomPlayer = {
      id: newPlayerIsWhite ? offererPlayerId : acceptorSession.playerId,
      name: newPlayerIsWhite ? offererSession.name : acceptorSession.name,
      color: 'white',
    }
    const newBlackPlayer: RoomPlayer = {
      id: newPlayerIsWhite ? acceptorSession.playerId : offererPlayerId,
      name: newPlayerIsWhite ? acceptorSession.name : offererSession.name,
      color: 'black',
    }

    const newRoom: RoomState = {
      id: newRoomId,
      status: 'active',
      chess: new Chess(),
      players: {
        white: newWhitePlayer,
        black: newBlackPlayer,
      },
      sessionsByToken: new Map([
        [
          newWhiteToken,
          {
            token: newWhiteToken,
            playerId: newWhitePlayer.id,
            color: 'white',
            name: newWhitePlayer.name,
            clientId: offererSession.clientId,
          },
        ],
        [
          newBlackToken,
          {
            token: newBlackToken,
            playerId: newBlackPlayer.id,
            color: 'black',
            name: newBlackPlayer.name,
            clientId: acceptorSession.clientId,
          },
        ],
      ]),
      subscribers: new Set(),
      sequence: 1,
      lastMove: null,
      moveHistory: [],
      chatMessages: [],
      winner: null,
      drawReason: null,
      matchAnyTimeControl: false,
      quickMatchQueue: false,
      drawOffer: null,
      timeControlMs: room.rematchOffer.timeControlMs,
      incrementMs: room.rematchOffer.incrementMs,
      whiteTimeMs: room.rematchOffer.timeControlMs,
      blackTimeMs: room.rematchOffer.timeControlMs,
      activeSince: now,
      createdAt: now,
      updatedAt: now,
      rematchOffer: null,
    }

    this.rooms.set(newRoom.id, newRoom)
    this.cleanupExpiredRooms()

    // Clear rematch offer on old room
    room.rematchOffer = null
    room.updatedAt = now

    // Get offerer's new session (the one who will receive via SSE)
    const offererNewSession = newRoom.sessionsByToken.get(
      newWhitePlayer.id === offererPlayerId ? newWhiteToken : newBlackToken
    )!

    // Emit rematch-accepted on old room - with full snapshot of new room + offerer's session
    const oldRoomSnapshot = this.snapshotFor(room)
    oldRoomSnapshot.rematchOffer = {
      fromPlayerId: offererPlayerId,
      fromPlayerName: offererSession.name,
      timeControlMs: newRoom.timeControlMs,
      incrementMs: newRoom.incrementMs,
    }
    const event: RoomEvent = {
      id: room.sequence,
      type: 'rematch-accepted',
      roomId: room.id,
      at: now,
      snapshot: {
        ...oldRoomSnapshot,
        // Include new room info so offerer can navigate there
        newRoomId: newRoom.id,
        newRoomSnapshot: this.snapshotFor(newRoom),
        newSession: {
          token: offererNewSession.token,
          playerId: offererNewSession.playerId,
          color: offererNewSession.color,
          name: offererNewSession.name,
        },
      } as RoomSnapshot & { newRoomId: string; newRoomSnapshot: RoomSnapshot; newSession: RoomSession },
    }
    room.sequence += 1
    room.subscribers.forEach((listener) => {
      listener(event)
    })

    // Emit room-created on new room
    this.emit(newRoom, 'room-created')

    // Determine which session to return (the acceptor's)
    const isAcceptorWhite = newWhitePlayer.id === acceptorSession.playerId
    const returnSession = isAcceptorWhite
      ? newRoom.sessionsByToken.get(newWhiteToken)!
      : newRoom.sessionsByToken.get(newBlackToken)!

    return {
      snapshot: this.snapshotFor(newRoom),
      session: returnSession,
    }
  }

  subscribe(roomId: string, listener: (event: RoomEvent) => void): () => void {
    const room = this.getRoomOrThrow(roomId)
    room.subscribers.add(listener)
    return () => {
      room.subscribers.delete(listener)
    }
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __chessRoomStore: RoomStore | undefined
}

export function getRoomStore(): RoomStore {
  if (!global.__chessRoomStore) {
    assertChessRuntimeSafety()
    global.__chessRoomStore = new RoomStore()
  }
  return global.__chessRoomStore
}

export { ChessApiError }

export function describeStoreMode(): { storeMode: 'memory' | 'redis'; singleInstanceOnly: boolean } {
  return {
    storeMode: runtimeConfig.storeMode,
    singleInstanceOnly: runtimeConfig.storeMode === 'memory',
  }
}
