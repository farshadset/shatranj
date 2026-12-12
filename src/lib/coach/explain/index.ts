import { Chess, type Move } from 'chess.js'

import { conceptsForMove } from './concepts'
import { groupOf, pieceNameFa } from './names'
import { buildLines, type TemplateFacts } from './templates'
import type { CoachExplanation, ExplainOptions } from './types'

export type { CoachExplanation, Concept, ConceptKind, ExplainOptions } from './types'
export { conceptsForMove } from './concepts'

/**
 * The coach's reading of one move, from the position alone.
 *
 * The review has already said how good the move was; this says what it did. The
 * position is replayed with chess.js, the concepts are proven by rules, and the
 * sentences are templates filled only with those proofs. No engine is called, so
 * no engine seconds are spent and the answer is the same on every render.
 */
export function explainPosition(
  fenBefore: string,
  san: string,
  options: ExplainOptions,
): CoachExplanation | null {
  const chess = new Chess(fenBefore)
  let move: Move
  try {
    move = chess.move(san)
  } catch {
    return null
  }

  const concepts = conceptsForMove(fenBefore, san) ?? []
  const best =
    options.bestMoveSan && options.bestMoveSan !== move.san ? options.bestMoveSan : null
  const group = groupOf(options.moveClass)
  const seedBase = `${options.gameKey}|${options.coachId ?? 'arash'}|${options.ply ?? 0}|${move.san}`

  const facts: TemplateFacts = {
    san: move.san,
    piece: pieceNameFa(move.piece),
    from: move.to,
    square: move.to,
    target: '',
    targets: '',
    behind: '',
    best: best ?? '',
    reply: options.replySan ?? '',
    opening: options.opening ?? '',
    mover: options.mover ?? '',
  }

  const built = buildLines({
    concepts,
    facts,
    group,
    seedBase,
    opening: options.opening ?? null,
    best,
    reply: options.replySan ?? null,
  })

  return { concepts, lines: built.lines, reasons: built.reasons, text: built.lines.join(' ') }
}

/**
 * The same reading at a ply of a game, given only its SAN moves.
 *
 * Mirrors `situationAt`: the moves up to the ply are replayed, and a game with one
 * unreadable move yields null rather than a coach talking about the wrong position.
 */
export function explainAt(
  moves: ReadonlyArray<{ san: string }>,
  index: number,
  options: ExplainOptions,
): CoachExplanation | null {
  if (index < 0 || index >= moves.length) return null

  const chess = new Chess()
  for (let ply = 0; ply < index; ply += 1) {
    try {
      chess.move(moves[ply].san)
    } catch {
      return null
    }
  }
  return explainPosition(chess.fen(), moves[index].san, { ...options, ply: index })
}
