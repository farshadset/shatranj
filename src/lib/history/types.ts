import type { GameResult, TimeClass } from '@/lib/sync/types'

/**
 * One game in a player's history, whichever board it was played on.
 *
 * A single shape rather than a union of the three sources, because the reader is looking
 * at one list: a game's date, its result, who it was against and what it was worth do not
 * stop meaning the same thing because one of them was played on chess.com. The only thing
 * that genuinely differs is where it came from, and that is `source`.
 */

export type HistorySource = 'site' | 'lichess' | 'chesscom'

export interface HistoryEntry {
  /** Stable across sources: the room id, or the provider's own game id. */
  id: string
  source: HistorySource
  playedAt: string | null
  /** From this player's side, never the PGN's. */
  result: GameResult
  /** What this player is, which is what the `♟`/`♙` next to a name means. */
  playerColor: 'white' | 'black' | null
  opponentUsername: string | null
  opponentRating: number | null
  playerRating: number | null
  /** What the game did to each side's rating, when the board knows it. */
  opponentRatingDelta: number | null
  playerRatingDelta: number | null
  timeClass: TimeClass | null
  timeControl: string | null
  rated: boolean | null
  /** Where to watch it, on the board it was actually played on. */
  url: string | null
  opening: string | null
  eco: string | null
  accuracy: number | null
  moveCount: number | null
  /**
   * How the game ended, as a machine tag, when the source knows it.
   *
   * Our own rows read it out of `status` and `draw_reason` — a resignation is
   * recorded under `checkmate`, which is why the reason is checked before the
   * status. The providers' cached rows keep no method: it was in the PGN only at
   * import time and is not a column, so their rows carry null and the row shows
   * what it honestly can.
   */
  termination: 'checkmate' | 'resignation' | 'timeout' | 'draw' | 'aborted' | 'stalemate'
    | 'insufficient-material' | 'threefold-repetition' | 'fifty-move-rule' | 'agreed-draw' | null
  /**
   * The board's final position, FEN, when the source carries the moves.
   *
   * Only our board can answer it here — the providers' cached rows keep no
   * pgn, so their history rows leave this null and their previews wait for
   * a reader who asks the provider again.
   */
  lastFen: string | null
}

/** How much history there is, and how much of it came from each board. */
export interface HistoryTotals {
  all: number
  bySource: Record<HistorySource, number>
}

/**
 * Whether a link's cached history can still be believed.
 *
 * A link that has never been imported is stale by definition, and one that was imported
 * less than `maxAgeMs` ago is not. Six hours is chosen against what the providers actually
 * promise rather than against taste: chess.com states its endpoints refresh at most once
 * every twelve hours, so asking more often than that returns the same numbers and spends
 * somebody else's bandwidth on the answer.
 */
export function isStale(lastImportedAt: string | null, maxAgeMs = SIX_HOURS_MS): boolean {
  if (!lastImportedAt) return true
  const parsed = Date.parse(lastImportedAt)
  if (Number.isNaN(parsed)) return true
  return Date.now() - parsed > maxAgeMs
}

const SIX_HOURS_MS = 6 * 60 * 60 * 1000

/** Merges two already-sorted, newest-first lists into one that is also newest-first. */
export function mergeHistory(
  a: HistoryEntry[],
  b: HistoryEntry[]
): HistoryEntry[] {
  const merged: HistoryEntry[] = []
  let i = 0
  let j = 0

  while (i < a.length && j < b.length) {
    const left = a[i]
    const right = b[j]
    // An entry with no date sorts last rather than first: a game whose time is unknown is
    // not the newest thing that happened, and putting it at the top would be a guess.
    if (dateOf(right) > dateOf(left)) {
      merged.push(right)
      j += 1
    } else {
      merged.push(left)
      i += 1
    }
  }
  while (i < a.length) merged.push(a[i++])
  while (j < b.length) merged.push(b[j++])

  return merged
}

function dateOf(entry: HistoryEntry): number {
  if (!entry.playedAt) return Number.NEGATIVE_INFINITY
  const parsed = Date.parse(entry.playedAt)
  return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed
}