import { Chess, Move, Square } from 'chess.js'
import { resolveOutcome } from './outcome'
import { chessFromStoredGame } from './stored-position'
import type { MoveHistoryEntry, PieceCode, RoomSnapshot } from './types'

export interface OptimisticMove {
  from: Square
  to: Square
  promotion?: 'q' | 'r' | 'b' | 'n'
}

/**
 * Returns the position after `move`, or null when chess.js refuses it.
 *
 * Kept separate so an illegal move is rejected before any state is derived from
 * it, rather than being caught halfway through building a snapshot.
 */
function play(chess: Chess, move: OptimisticMove): Move | null {
  try {
    return chess.move({
      from: move.from,
      to: move.to,
      promotion: move.promotion ?? 'q',
    })
  } catch {
    return null
  }
}

/**
 * The clocks as they will stand once the server records `move`.
 *
 * A player's clock burns only the time since the current snapshot's values were
 * computed, and gains the increment on moving — the same arithmetic the room
 * service performs on the row. The anchor is the snapshot's own stamp rather than
 * the server's `activeSince` on purpose: the stamp and the clock values travel
 * together in this browser's frame, so nothing here compares the browser's clock
 * against the server's. On a snapshot that somehow carries no stamp the old
 * anchor is the only one available, and it is used the way it always was.
 */
function clocksAfterMove(
  snapshot: RoomSnapshot,
  now: number
): { whiteTimeMs: number; blackTimeMs: number } {
  const anchor = snapshot.clocksTakenAt ?? snapshot.activeSince
  const elapsed = anchor === null || anchor === undefined ? 0 : Math.max(0, now - anchor)

  let whiteTimeMs = snapshot.whiteTimeMs
  let blackTimeMs = snapshot.blackTimeMs
  if (anchor !== null && anchor !== undefined) {
    if (snapshot.turn === 'white') whiteTimeMs = Math.max(0, whiteTimeMs - elapsed)
    else blackTimeMs = Math.max(0, blackTimeMs - elapsed)
  }

  // The side to move is the side moving, so the increment is theirs.
  if (snapshot.turn === 'white') whiteTimeMs += snapshot.incrementMs
  else blackTimeMs += snapshot.incrementMs

  return { whiteTimeMs, blackTimeMs }
}

/**
 * Applies a move to a snapshot without waiting for the server to confirm it.
 *
 * The board, the move list, the captured pieces and the clocks are all derived
 * from the snapshot, so one swap of it makes every part of the room respond as if
 * the move had already been accepted. Waiting for the round trip instead leaves
 * the mover staring at their own unplayed piece for the length of a Supabase
 * write, which reads as the site being broken rather than being fast.
 *
 * The result is a guess and is never persisted anywhere: `submitMove` replaces it
 * with the authoritative snapshot the moment the server answers, and rolls back to
 * the position it held before if the move is refused. Two details are carried over
 * from the server's own logic so that nothing flickers in between:
 *
 *   - The clocks and `activeSince` move together exactly as they will on the row,
 *     so the tick that runs off `activeSince` continues rather than jumping when
 *     the real snapshot arrives.
 *   - A poll already in flight when the move was applied still carries the old
 *     position. `submitMove` remembers that position and drops any snapshot still
 *     showing it, because applying one would visibly undo the player's own move
 *     for a frame.
 *
 * The version is deliberately left alone. Inventing one would make the screen
 * claim a write that has not happened, and the position check above already
 * answers the question the version was being asked.
 *
 * Returns null when chess.js refuses the move, so the caller can fall back to
 * letting the server be the one to reject it.
 */
export function applyOptimisticMove(
  snapshot: RoomSnapshot,
  move: OptimisticMove,
  now: number = Date.now()
): RoomSnapshot | null {
  const chess = chessFromStoredGame(snapshot, snapshot.moves)
  const applied = play(chess, move)
  if (!applied) return null

  const outcome = resolveOutcome(chess, snapshot.moves.length + 1)
  const { whiteTimeMs, blackTimeMs } = clocksAfterMove(snapshot, now)

  const entry: MoveHistoryEntry = {
    from: applied.from,
    to: applied.to,
    san: applied.san,
    piece: `${applied.color}${applied.piece}` as PieceCode,
    createdAt: now,
    whiteTimeMs,
    blackTimeMs,
  }

  return {
    ...snapshot,
    status: outcome.status,
    fen: chess.fen(),
    pgn: chess.pgn(),
    turn: chess.turn() === 'w' ? 'white' : 'black',
    winner: outcome.winner,
    drawReason: outcome.drawReason,
    lastMove: { from: applied.from, to: applied.to, san: applied.san },
    moves: [...snapshot.moves, entry],
    whiteTimeMs,
    blackTimeMs,
    // The clocks above are as of this instant, computed in this browser — say so,
    // so the room's ticking re-bases here exactly as it does on a server snapshot.
    clocksTakenAt: now,
    activeSince: now,
    // A move declines a draw offer, so the prompt must not outlive it.
    drawOffer: undefined,
    // The mover's opening window closes with the move; the other side's opens
    // only once white's first move lands, and is cleared by black's.
    firstMove: nextFirstMoveTimer(snapshot.firstMove, snapshot.moves.length, snapshot.turn),
    updatedAt: now,
  }
}

function nextFirstMoveTimer(
  firstMove: RoomSnapshot['firstMove'],
  moveCount: number,
  mover: RoomSnapshot['turn']
): RoomSnapshot['firstMove'] {
  if (!firstMove) return undefined
  const legacySeconds = firstMove.seconds
  const cleared = (side: typeof firstMove.white) =>
    side ? { ...side, msLeft: null, aborted: false } : side
  const started = (side: typeof firstMove.white) => {
    const seconds = side?.seconds ?? legacySeconds
    return {
      msLeft: seconds !== null ? seconds * 1000 : null,
      seconds,
      aborted: false,
    }
  }
  let white = firstMove.white
  let black = firstMove.black
  if (mover === 'white') {
    white = cleared(white)
    if (moveCount === 0) black = started(black)
  } else {
    black = cleared(black)
    if (moveCount === 0) white = started(white)
  }
  const active = moveCount < 2 ? (mover === 'white' ? black : white) : undefined
  return {
    ...firstMove,
    msLeft: active?.msLeft ?? null,
    seconds: active?.seconds ?? legacySeconds,
    aborted: false,
    ...(firstMove.white ? { white } : {}),
    ...(firstMove.black ? { black } : {}),
  }
}
