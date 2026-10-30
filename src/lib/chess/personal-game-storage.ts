'use client'

import { Chess } from 'chess.js'

import type { MoveHistoryEntry, RoomSnapshot, RoomStatus } from './types'

/**
 * Where a browser keeps the personal game it is in the middle of.
 *
 * A personal game has no room on the server: both seats belong to the same person,
 * so there is nobody to share the position with and nothing to reconnect to. That
 * used to mean a refresh threw the game away, because the whole position lived in
 * component state. The position is small enough to keep in `localStorage` instead,
 * and the clock is anchored by `activeSince`, so the stored snapshot is enough to
 * put the game back exactly where it was — including the time that passed while the
 * tab was away.
 *
 * One slot only. Choosing another time control is starting another game, the same
 * way choosing another bot opponent replaces the previous one.
 */

const PERSONAL_GAME_STORAGE_KEY = 'realtime-chess-personal-game'
const PERSONAL_ROOM_ID = 'PERSONAL'
const STORAGE_VERSION = 1

const ROOM_STATUSES: RoomStatus[] = [
  'waiting',
  'active',
  'checkmate',
  'draw',
  'timeout',
]

interface StoredPersonalGame {
  version: number
  snapshot: RoomSnapshot
}

export interface StoredTimeControl {
  timeControlMs: number
  incrementMs: number
}

function hasValidMoves(value: unknown): value is MoveHistoryEntry[] {
  if (!Array.isArray(value)) return false
  return value.every(
    (move) =>
      move !== null &&
      typeof move === 'object' &&
      typeof (move as MoveHistoryEntry).from === 'string' &&
      typeof (move as MoveHistoryEntry).to === 'string' &&
      typeof (move as MoveHistoryEntry).san === 'string' &&
      typeof (move as MoveHistoryEntry).piece === 'string' &&
      Number.isFinite((move as MoveHistoryEntry).createdAt) &&
      Number.isFinite((move as MoveHistoryEntry).whiteTimeMs) &&
      Number.isFinite((move as MoveHistoryEntry).blackTimeMs)
  )
}

/**
 * A stored game is only used when it can actually be drawn.
 *
 * `localStorage` belongs to the reader, so it can hold a half-written value, a
 * snapshot from an older shape, or a game whose clock was set from a different time
 * control. Any of those is answered with null, which starts a fresh game instead of
 * putting a position on the board that the board code cannot replay.
 */
function isValidSnapshot(
  value: unknown,
  timeControl: StoredTimeControl | null
): value is RoomSnapshot {
  if (value === null || typeof value !== 'object') return false
  const snapshot = value as Partial<RoomSnapshot>
  if (snapshot.roomId !== PERSONAL_ROOM_ID) return false
  if (timeControl === null) {
    // A time-control-blind read still refuses nonsense numbers, but accepts any
    // control the snapshot carries: the slot may hold a game the URL did not ask
    // for, and that game is the one this browser is in the middle of.
    if (
      typeof snapshot.timeControlMs !== 'number' ||
      !Number.isFinite(snapshot.timeControlMs) ||
      snapshot.timeControlMs < 0 ||
      typeof snapshot.incrementMs !== 'number' ||
      !Number.isFinite(snapshot.incrementMs) ||
      snapshot.incrementMs < 0
    ) {
      return false
    }
  } else {
    if (snapshot.timeControlMs !== timeControl.timeControlMs) return false
    if (snapshot.incrementMs !== timeControl.incrementMs) return false
  }
  if (typeof snapshot.fen !== 'string') return false
  if (!ROOM_STATUSES.includes(snapshot.status as RoomStatus)) return false
  if (snapshot.turn !== 'white' && snapshot.turn !== 'black') return false
  if (!hasValidMoves(snapshot.moves)) return false
  if (
    typeof snapshot.whiteTimeMs !== 'number' ||
    !Number.isFinite(snapshot.whiteTimeMs) ||
    snapshot.whiteTimeMs < 0
  ) {
    return false
  }
  if (
    typeof snapshot.blackTimeMs !== 'number' ||
    !Number.isFinite(snapshot.blackTimeMs) ||
    snapshot.blackTimeMs < 0
  ) {
    return false
  }
  if (
    snapshot.activeSince !== null &&
    (typeof snapshot.activeSince !== 'number' || !Number.isFinite(snapshot.activeSince))
  ) {
    return false
  }
  if (typeof snapshot.createdAt !== 'number' || typeof snapshot.updatedAt !== 'number') {
    return false
  }

  // Replay the moves and require them to arrive at the stored position. A snapshot
  // whose list and board disagree is not a game; it is a value somebody edited.
  try {
    const replay = new Chess()
    for (const move of snapshot.moves) {
      if (!replay.move(move.san)) return false
    }
    if (replay.fen() !== snapshot.fen) return false
  } catch {
    return false
  }

  return true
}

export function readStoredPersonalGame(
  timeControl: StoredTimeControl
): RoomSnapshot | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(PERSONAL_GAME_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as StoredPersonalGame
    if (parsed?.version !== STORAGE_VERSION) return null
    return isValidSnapshot(parsed.snapshot, timeControl) ? parsed.snapshot : null
  } catch {
    // A game this browser cannot read is a game it does not have.
    return null
  }
}

/**
 * The stored game without asking it to match a time control.
 *
 * A player who left a seven-day game overnight comes back by whatever link they
 * had — often `/personal` with no parameters at all. The slot is one game, so the
 * game it holds is the game they are in, whichever control it was opened with; the
 * caller decides whether that answer fits the page it landed on.
 */
export function readAnyStoredPersonalGame(): RoomSnapshot | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(PERSONAL_GAME_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as StoredPersonalGame
    if (parsed?.version !== STORAGE_VERSION) return null
    return isValidSnapshot(parsed.snapshot, null) ? parsed.snapshot : null
  } catch {
    return null
  }
}

export function writeStoredPersonalGame(snapshot: RoomSnapshot): void {
  if (typeof window === 'undefined') return
  try {
    const payload: StoredPersonalGame = { version: STORAGE_VERSION, snapshot }
    window.localStorage.setItem(PERSONAL_GAME_STORAGE_KEY, JSON.stringify(payload))
  } catch {
    // Storage can be full or unavailable; the game still plays, it just will not
    // survive a reload.
  }
}

export function clearStoredPersonalGame(): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(PERSONAL_GAME_STORAGE_KEY)
  } catch {
    // Nothing to do: the key is already unreachable.
  }
}
