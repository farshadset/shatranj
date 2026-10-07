import { Chess } from 'chess.js'

/**
 * Builds a legal game that contains genuine mistakes.
 *
 * Hand-written move lists are a reliable way to produce an illegal game, so this
 * plays against the real engine and deliberately deviates at chosen plies by taking a
 * much lower ranked move. That is the shape of an ordinary club game: mostly sound,
 * with a genuine mistake every few moves.
 */

export interface GeneratedGame {
  san: string[]
  /** True where the move was deliberately not the engine's first choice. */
  sloppyAt: number[]
}

export async function generateGame(
  options: { plies: number; skipEvery?: number; deviationDepth?: number }
): Promise<GeneratedGame> {
  const { analysePositions } = await import('./engine')
  const chess = new Chess()
  const san: string[] = []
  const sloppyAt: number[] = []
  const skipEvery = options.skipEvery ?? 7

  // Plays the opening properly, then starts dropping the second-best move at
  // intervals. Everything stays legal because each move is a real legal move.
  const openings: string[][] = [
    ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'],
    ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6'],
    ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4'],
  ]
  const opening = openings[0]

  // How far down the engine's list to take the deviating move.
  //
  // The second-best move is only a few centipawns worse, which is a perfectly
  // ordinary inaccuracy and not a mistake. To produce something the review should
  // actually condemn, the deviation has to reach a move the engine does not rate
  // highly at all.
  const deviationDepth = options.deviationDepth ?? 6

  for (const move of opening) {
    if (san.length >= options.plies) break
    chess.move(move)
    san.push(move)
  }

  while (san.length < options.plies && !chess.isGameOver()) {
    const analysis = await analysePositions([chess.fen()], 8)
    const top = analysis[0]
    if (!top) break

    const wantsDeviation =
      san.length >= opening.length && san.length % skipEvery === 0
    // Falls back to the best move when the engine did not report that many, so a
    // position with few distinct moves still produces a legal game.
    const chosen =
      wantsDeviation && top.topMoves.length > deviationDepth
        ? top.topMoves[deviationDepth]
        : top.topMoves[0]
    if (!chosen) break

    // Only take the alternative when it is a real move for this side.
    const from = chosen.uci.slice(0, 2)
    const to = chosen.uci.slice(2, 4)
    const move = chess.move({ from, to })
    if (!move) break

    san.push(move.san)
    if (wantsDeviation) sloppyAt.push(san.length)
  }

  return { san, sloppyAt }
}