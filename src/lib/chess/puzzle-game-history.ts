import { Chess } from 'chess.js'

/**
 * Finding the game a puzzle was taken from, and the moves that came before it.
 *
 * A puzzle is a position cut out of a real game, so "back to the start" is a real
 * question with a real answer: the game this puzzle came from, played out from the
 * opening array. That history is not in the catalogue — the catalogue ships the
 * position and the solution — so it is fetched from the source when somebody asks
 * for it, and it may well not be there any more.
 */

/** Lichess game ids are short base62 tokens, e.g. `P8vxoV4X`. */
const GAME_ID = /^[A-Za-z0-9]{6,12}$/

/**
 * The game id behind a puzzle's source link.
 *
 * Lichess links a puzzle to its game as `/{gameId}#ply` or `/{gameId}/{colour}#ply`,
 * where the colour is the side the puzzle was solved for and is not part of the id.
 * Anything that is not a plausible id yields null rather than a guess: the caller
 * treats null as "this puzzle has no game we can name", which is the truth.
 */
export function gameIdFromUrl(gameUrl: string): string | null {
  let pathname: string
  try {
    pathname = new URL(gameUrl).pathname
  } catch {
    return null
  }
  const first = pathname.split('/').filter(Boolean)[0]
  return first && GAME_ID.test(first) ? first : null
}

/**
 * How many half-moves of the game have been played at a given position.
 *
 * A FEN counts full moves and says whose turn it is, so it says exactly how far
 * into the game the position is: that is what tells us how much of the game's
 * history has to be fetched to reach it. Null when the FEN is not one this can
 * place, which is the honest answer for a malformed position rather than zero.
 */
export function plyOfFen(fen: string): number | null {
  const parts = fen.trim().split(/\s+/)
  if (parts.length < 6) return null
  const fullmove = Number(parts[5])
  if (!Number.isInteger(fullmove) || fullmove < 1) return null
  if (parts[1] !== 'w' && parts[1] !== 'b') return null
  return (fullmove - 1) * 2 + (parts[1] === 'b' ? 1 : 0)
}

/**
 * The mainline SAN moves of a PGN, in order.
 *
 * Everything that is not a move is dropped rather than interpreted: comments in
 * braces, clock and eval annotations, recursive variations in parentheses, NAGs,
 * move numbers and the result. Only the first line matters — a puzzle's position
 * comes from the game's mainline, and replaying a sideline would land somewhere
 * else entirely.
 */
export function mainlineSanMoves(pgn: string): string[] {
  // Only the tag pairs at the very start are headers. A `[%clk ...]` annotation
  // later in the text is part of a comment, and cutting at the last `]` anywhere
  // would throw away the opening moves along with it.
  const movetext = pgn.replace(/^\s*(?:\[[^\]]*\]\s*)+/, '').replace(/\$\d+/g, ' ')
  const moves: string[] = []
  let i = 0

  while (i < movetext.length) {
    const char = movetext[i]

    if (char === '{') {
      // A comment runs to its closing brace; a brace inside a comment does not nest.
      const end = movetext.indexOf('}', i)
      i = end === -1 ? movetext.length : end + 1
      continue
    }
    if (char === '(') {
      // A variation runs to its matching close. The opening paren is counted by
      // starting at one rather than zero, so the first `)` closes this variation
      // instead of the one before it — which would swallow the rest of the game.
      let depth = 1
      i += 1
      while (i < movetext.length) {
        if (movetext[i] === '(') depth += 1
        else if (movetext[i] === ')') {
          depth -= 1
          if (depth === 0) {
            i += 1
            break
          }
        }
        i += 1
      }
      continue
    }
    if (char === ';') {
      // A comment running to the end of the line.
      const end = movetext.indexOf('\n', i)
      i = end === -1 ? movetext.length : end + 1
      continue
    }

    // A closing brace with no comment open, which is what a truncated export looks
    // like. Skipped rather than read as a move, and skipping it is also what keeps
    // the loop moving: a token that ended where it started would never end.
    if (char === ' ' || char === '\n' || char === '\r' || char === '\t' || char === '}') {
      i += 1
      continue
    }
    // The result of the game. Before the move numbers, because both `1-0` and
    // `1/2-1/2` start with a digit and would otherwise be read as one.
    if (
      movetext.startsWith('1-0', i) ||
      movetext.startsWith('0-1', i) ||
      movetext.startsWith('1/2-1/2', i)
    ) {
      break
    }
    // A move number, which is either `12.` or `12...`.
    if (/[0-9]/.test(char)) {
      while (i < movetext.length && /[0-9.]/.test(movetext[i])) i += 1
      continue
    }

    let end = i
    while (end < movetext.length && !' \n\r\t{}()'.includes(movetext[end])) end += 1
    if (end === i) {
      i += 1
      continue
    }
    moves.push(movetext.slice(i, end))
    i = end
  }

  return moves
}

/**
 * The moves from the opening position to `fen`, in UCI.
 *
 * Returned only if the game really does reach that position: the PGN is replayed
 * and compared, so a game that has been replaced, a truncated export or a wrong id
 * answers with null rather than with a history that lands on somebody else's
 * position. Comparing the whole FEN and not just the pieces is deliberate — a
 * position with the wrong side to move is a different position.
 */
export function movesToFen(pgn: string, fen: string, ply: number): string[] | null {
  const game = new Chess()
  const uci: string[] = []

  for (const san of mainlineSanMoves(pgn)) {
    if (uci.length === ply) break
    let move
    try {
      move = game.move(san)
    } catch {
      return null
    }
    if (!move) return null
    uci.push(`${move.from}${move.to}${move.promotion ?? ''}`)
  }

  if (uci.length < ply) return null
  return game.fen() === fen ? uci : null
}
