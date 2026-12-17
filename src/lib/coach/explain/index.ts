import { Chess, type Move } from 'chess.js'

import { conceptsForMove, dangerInPosition } from './concepts'
import { groupOf, pieceNameFa } from './names'
import { buildLines, type TemplateFacts } from './templates'
import type { CoachExplanation, Concept, ExplainOptions } from './types'

export type { CoachExplanation, Concept, ConceptKind, ExplainOptions } from './types'
export { conceptsForMove, dangerInPosition } from './concepts'

const FORCED_MATE_FLOOR_CP = 9_001
const SEVERE_DROP_CP = 200
const SEVERE_POINTS_LOST = 0.2

function evalInReaderFrame(
  cp: number | undefined,
  readerColor: 'white' | 'black',
): number | null {
  if (cp === undefined || !Number.isFinite(cp)) return null
  return readerColor === 'white' ? cp : -cp
}

interface DangerFacts {
  mateInOneSan: string | null
  battery: { pair: string; target: string } | null
  forcedMate: boolean
  severeDrop: boolean
}

function buildDanger(facts: DangerFacts): string | null {
  if (facts.mateInOneSan && facts.battery) {
    return `ولی الان ${facts.battery.pair} حریف باتری ساختن و داری مات می‌شی؛ اول باید جلوی تهدید مات رو بگیری.`
  }
  if (facts.mateInOneSan) {
    return `ولی الان حریف با ${facts.mateInOneSan} ماتت می‌کنه؛ اول باید جلوی تهدید مات رو بگیری.`
  }
  if (facts.forcedMate) {
    return 'ولی الان موتور می‌گه مات اجباری در راهه؛ اول باید جلوی تهدید مات رو بگیری.'
  }
  if (facts.battery) {
    return `ولی الان ${facts.battery.pair} حریف باتری ساختن و ${facts.battery.target} رو هدف گرفتن؛ اول باید جلوی تهدیدشون رو بگیری.`
  }
  if (facts.severeDrop) {
    return 'ولی الان ارزیابی موتور به ضرر تو افتاده؛ اول باید جلوی تهدید حریف رو بگیری.'
  }
  return null
}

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

  const detected = conceptsForMove(fenBefore, san) ?? []
  const sacrificeNote = options.note?.startsWith('فدا')
    ? options.note.replace(/^فدای?\s+/, '')
    : null
  const concepts: Concept[] = sacrificeNote
    ? [
        {
          kind: 'sacrifice',
          piece: sacrificeNote,
          from: move.to,
          square: move.to,
          targets: [],
        },
        ...detected,
      ]
    : detected
  const best =
    options.bestMoveSan && options.bestMoveSan !== move.san ? options.bestMoveSan : null
  const group = groupOf(options.moveClass)
  const seedBase = `${options.gameKey}|${options.coachId ?? 'babak'}|${options.ply ?? 0}|${move.san}`
  const moveColor = move.color === 'w' ? 'white' : 'black'
  const readerColor = options.readerColor ?? moveColor
  const reader = readerColor === moveColor

  const facts: TemplateFacts = {
    san: move.san,
    piece: pieceNameFa(move.piece),
    from: move.to,
    square: move.to,
    target: '',
    targets: '',
    behind: '',
    best: best ?? '',
    opening: options.opening ?? '',
    mover: options.mover ?? '',
  }

  const dangerPosition = dangerInPosition(chess.fen(), readerColor)
  const beforeReader = evalInReaderFrame(options.evalBeforeCp, readerColor)
  const afterReader = evalInReaderFrame(options.evalAfterCp, readerColor)
  const forcedMate =
    beforeReader !== null &&
    afterReader !== null &&
    afterReader <= -FORCED_MATE_FLOOR_CP &&
    beforeReader > -FORCED_MATE_FLOOR_CP
  const severeDrop =
    (beforeReader !== null &&
      afterReader !== null &&
      beforeReader - afterReader >= SEVERE_DROP_CP) ||
    (reader && (options.expectedPointsLost ?? 0) >= SEVERE_POINTS_LOST)
  const danger = chess.isGameOver()
    ? null
    : buildDanger({
        mateInOneSan: dangerPosition?.mateInOneSan ?? null,
        battery: dangerPosition?.battery ?? null,
        forcedMate,
        severeDrop,
      })

  const hiddenLineKinds = new Set<Concept['kind']>()
  if (danger && !reader) {
    if (dangerPosition?.battery) hiddenLineKinds.add('battery')
    if (dangerPosition?.mateInOneSan) {
      hiddenLineKinds.add('mate-threat')
      hiddenLineKinds.add('back-rank')
    }
  }
  const lineConcepts =
    hiddenLineKinds.size > 0
      ? concepts.filter((concept) => !hiddenLineKinds.has(concept.kind))
      : concepts

  const built = buildLines({
    concepts: lineConcepts,
    facts,
    group,
    seedBase,
    opening: options.opening ?? null,
    best,
    reader,
  })

  const lines = danger ? [...built.lines, danger] : built.lines

  return {
    concepts,
    lines,
    reasons: built.reasons,
    danger,
    text: lines.join(' '),
  }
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
