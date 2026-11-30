import { Chess } from 'chess.js'
import {
  GUEST_OWNER_PATTERN,
  PROFILE_USERNAME_STORAGE_KEY,
  isStoredUsername,
  normalizeUsername,
} from '@/lib/profile/constants'
import type { MoveHistoryEntry, PieceCode, PlayerColor } from '@/lib/chess/types'
import type { PlayableGame } from '@/lib/history/game-loader'

/**
 * Who a history page is being read by.
 *
 * Two identities reach this feature, and they are the two the rest of the site already
 * has: a signed-in player's username, and a browser that has never signed in and is
 * playing as a guest. History rows and their watches are owned by one of these, so
 * every page that reads one needs to know which bucket it belongs to.
 */
export interface HistoryOwner {
  username: string
  kind: 'account' | 'guest'
}

const GUEST_OWNER_STORAGE_KEY = 'chess-sync-guest-owner'

/**
 * Reads the same owner the history list reads, so a game and its row agree on who is
 * asking. The username is checked rather than trusted: a guest key is generated in a
 * shape only this application produces, and an account name is chosen under rules the
 * profile page keeps.
 */
export function readHistoryOwner(): HistoryOwner | null {
  if (typeof window === 'undefined') return null
  const storedName = normalizeUsername(
    localStorage.getItem(PROFILE_USERNAME_STORAGE_KEY) ?? '',
  )
  if (isStoredUsername(storedName)) {
    return { username: storedName, kind: 'account' }
  }
  const guest = localStorage.getItem(GUEST_OWNER_STORAGE_KEY)?.trim() ?? ''
  return GUEST_OWNER_PATTERN.test(guest) ? { username: guest, kind: 'guest' } : null
}

/**
 * The seat the reader sat at, named rather than remembered.
 *
 * Comparing the owner to the two seat names is the one clean question to ask: the
 * header is the record of who played, and a history row is printed from the same
 * names. Where the owner is neither name — somebody reading another player's game —
 * the white seat is answered instead of inventing a third perspective.
 */
export function ownColorOf(game: PlayableGame, owner: HistoryOwner | null): PlayerColor {
  if (!owner) return 'white'
  const wanted = owner.username.trim().toLowerCase()
  const white = (game.header.white ?? '').trim().toLowerCase()
  const black = (game.header.black ?? '').trim().toLowerCase()
  if (wanted && white === wanted) return 'white'
  if (wanted && black === wanted) return 'black'
  return 'white'
}

/**
 * The position before each move, and the move that reached it.
 *
 * Built once from the move list rather than replayed per render: a hundred-ply game
 * replayed on every click is a hundred parses a click, and the reader clicks through a
 * game a ply at a time.
 *
 * A move that does not apply stops the walk there rather than throwing. The list came
 * from a provider or from our own table, and either could hold a game this build cannot
 * follow; showing the part that plays is better than showing an error page.
 */
export function buildTimeline(
  startFen: string,
  moves: ReadonlyArray<{ san: string; whiteTimeMs?: number | null; blackTimeMs?: number | null }>
): {
  fens: string[]
  moves: MoveHistoryEntry[]
  plies: number
} {
  const fens: string[] = [startFen]
  const played: MoveHistoryEntry[] = []

  let chess: Chess
  try {
    chess = new Chess(startFen)
  } catch {
    // A starting position this build cannot read is the same failure as a move it cannot
    // play, and is reported the same way: the board shows the opening position and the
    // move list says how far the reading got.
    return { fens, moves: played, plies: 0 }
  }

  for (const source of moves) {
    // Read before the move, not after: `turn()` has already flipped by the time the move
    // has been made, and it is the side that played that the figurine has to be drawn in.
    const side = chess.turn() === 'w' ? 'w' : 'b'

    let applied
    try {
      applied = chess.move(source.san)
    } catch {
      break
    }
    if (!applied) break

    fens.push(chess.fen())

    // The move list draws a figurine beside each move, and the code it looks up is the
    // moving piece's *with its colour*. chess.js reports the piece without one, so the
    // side that played is what turns it into something the table has a picture for. A
    // promotion is the one case where the piece that moved is not the piece that arrived.
    played.push({
      from: applied.from,
      to: applied.to,
      san: applied.san,
      piece: `${side}${applied.promotion ? applied.promotion : applied.piece}` as PieceCode,
      createdAt: 0,
      whiteTimeMs: source.whiteTimeMs ?? 0,
      blackTimeMs: source.blackTimeMs ?? 0,
    })
  }

  return { fens, moves: played, plies: played.length }
}
