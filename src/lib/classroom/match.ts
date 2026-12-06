import type { Chess } from 'chess.js'

import type {
  ClassroomMatch,
  ClassroomMatchEndReason,
  ClassroomMatchWinner,
  ClassroomState,
} from './types'

/** A classroom match is a short lesson game, not correspondence. */
export const MATCH_MIN_TIME_MS = 30_000
export const MATCH_MAX_TIME_MS = 120 * 60_000
export const MATCH_MAX_INCREMENT_MS = 60_000

const END_REASONS: ClassroomMatchEndReason[] = [
  'checkmate',
  'stalemate',
  'repetition',
  'material',
  'fifty',
  'draw',
  'timeout',
  'ended',
]

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

export function turnColourFromFen(fen: string): 'white' | 'black' {
  return fen.split(/\s+/)[1] === 'b' ? 'black' : 'white'
}

/**
 * The room has one board, but a live match has two seats. Each player sees their own
 * colour at the bottom, like an online game; the coach and spectators keep the room's
 * orientation. A finished match goes back to the room's orientation for review.
 */
export function matchOrientationForViewer(
  roomOrientation: 'white' | 'black',
  match: ClassroomMatch | null,
  viewerId: string,
): 'white' | 'black' {
  if (!match || match.status !== 'active') return roomOrientation
  if (match.whiteId === viewerId) return 'white'
  if (match.blackId === viewerId) return 'black'
  return roomOrientation
}

/**
 * The remaining time of one side, derived from the last move's anchor.
 *
 * Only the side to move loses time while `turnStartedAt` runs; the other clock is
 * already stored net of its last move and only gains its increment when it moves.
 */
export function matchRemainingMs(
  match: ClassroomMatch,
  colour: 'white' | 'black',
  turn: 'white' | 'black',
  now: number,
): number {
  const stored = colour === 'white' ? match.whiteTimeMs : match.blackTimeMs
  if (match.status !== 'active' || match.turnStartedAt === null || colour !== turn) {
    return Math.max(0, stored)
  }
  return Math.max(0, stored - Math.max(0, now - match.turnStartedAt))
}

export function finishMatch(
  match: ClassroomMatch,
  winner: ClassroomMatchWinner,
  endReason: ClassroomMatchEndReason,
  at: number,
): ClassroomMatch {
  return {
    ...match,
    status: 'finished',
    winner,
    endReason,
    turnStartedAt: null,
    finishedAt: at,
  }
}

/**
 * Settles a flag that fell while nobody was moving.
 *
 * Polling reads this too, so a match does not stay "active" forever after both tabs
 * are closed. A move that arrives after the flag is ignored because the caller gets
 * the finished room back instead of the move being applied.
 */
export function settleMatchTimeout(state: ClassroomState, now: number): ClassroomState | null {
  const match = state.match
  if (!match || match.status !== 'active') return null
  const turn = turnColourFromFen(state.fen)
  if (matchRemainingMs(match, turn, turn, now) > 0) return null
  const winner: ClassroomMatchWinner = turn === 'white' ? 'black' : 'white'
  const flagged: ClassroomMatch = {
    ...match,
    whiteTimeMs: turn === 'white' ? 0 : match.whiteTimeMs,
    blackTimeMs: turn === 'black' ? 0 : match.blackTimeMs,
  }
  return {
    ...state,
    match: finishMatch(flagged, winner, 'timeout', now),
    updatedAt: now,
  }
}

export function matchOutcome(
  chess: Chess,
  mover: 'white' | 'black',
): { winner: ClassroomMatchWinner; endReason: ClassroomMatchEndReason } | null {
  if (!chess.isGameOver()) return null
  if (chess.isCheckmate()) return { winner: mover, endReason: 'checkmate' }
  if (chess.isStalemate()) return { winner: null, endReason: 'stalemate' }
  if (chess.isThreefoldRepetition()) return { winner: null, endReason: 'repetition' }
  if (chess.isInsufficientMaterial()) return { winner: null, endReason: 'material' }
  if (chess.isDrawByFiftyMoves()) return { winner: null, endReason: 'fifty' }
  return { winner: null, endReason: 'draw' }
}

export function sanitizeMatch(value: unknown): ClassroomMatch | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const item = value as Partial<ClassroomMatch>
  if (
    typeof item.id !== 'string' ||
    typeof item.whiteId !== 'string' ||
    typeof item.blackId !== 'string' ||
    typeof item.whiteName !== 'string' ||
    typeof item.blackName !== 'string'
  ) {
    return null
  }
  if (item.status !== 'active' && item.status !== 'finished') return null
  const timeControlMs = numberOr(item.timeControlMs, 0)
  const incrementMs = numberOr(item.incrementMs, 0)
  const whiteTimeMs = numberOr(item.whiteTimeMs, 0)
  const blackTimeMs = numberOr(item.blackTimeMs, 0)
  if (timeControlMs <= 0) return null
  const winner = item.winner === 'white' || item.winner === 'black' ? item.winner : null
  const endReason =
    typeof item.endReason === 'string' &&
    END_REASONS.includes(item.endReason as ClassroomMatchEndReason)
      ? (item.endReason as ClassroomMatchEndReason)
      : null
  return {
    id: item.id,
    whiteId: item.whiteId,
    blackId: item.blackId,
    whiteName: item.whiteName,
    blackName: item.blackName,
    timeControlMs,
    incrementMs: Math.max(0, incrementMs),
    whiteTimeMs: Math.max(0, whiteTimeMs),
    blackTimeMs: Math.max(0, blackTimeMs),
    turnStartedAt: typeof item.turnStartedAt === 'number' ? item.turnStartedAt : null,
    status: item.status,
    winner: item.status === 'finished' ? winner : null,
    endReason: item.status === 'finished' ? endReason : null,
    startedAt: numberOr(item.startedAt, 0),
    finishedAt: typeof item.finishedAt === 'number' ? item.finishedAt : null,
  }
}
