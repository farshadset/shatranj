/**
 * The scripted bot: the bottom of the bot ladder, and the offline room's opponent.
 *
 * Maia models how a human of a given rating plays, and it is a better opponent
 * than this everywhere from 1100 upwards. Below that it has nothing to say, so
 * the bottom of the ladder is played by a heuristic instead: take material, take
 * the centre, take the free capture, and — at the ratings that need it — play a
 * random legal move often enough to hang something.
 *
 * ## What this is not
 *
 * A strength ladder. It does not search, it does not see a move further than the
 * reply, and it plays the same way at 1000 as at 300 with less noise. The rating
 * it is shown under describes how much it blunders, not what it understands.
 * That is honest at the rungs the ladder offers it, which is why the ladder stops
 * handing it anything above 1000: from there up, Maia takes over, and Maia really
 * does vary with the rating it is given.
 *
 * ## Why it is a module rather than a function in the offline room
 *
 * It was a local function there. The ladder plays it on the online board as well,
 * and the move chooser is the part worth sharing — it is the part that decides
 * how a game feels. One copy means the two rooms cannot drift apart.
 */

import { Chess } from 'chess.js'

type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k'

const PIECE_VALUES: Record<PieceType, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 0,
}

/** How badly this opponent plays, derived from the rating it is shown under. */
export interface ScriptedProfile {
  /** The chance of answering with a uniformly random legal move. */
  blunderChance: number
  /** How much the scoring of a reasonable move is randomised. */
  randomNoise: number
  /** A pause before the move is played, so the opponent looks like it thinks. */
  thinkTimeMs: number
}

/**
 * Where the bot plays like this.
 *
 * These are the five levels the offline room has always offered, moved here
 * rather than restated: an offline game at 1600 played exactly this before, and
 * it still does. Everything between is interpolated, and everything below the
 * first is extrapolated along the same slope, which is what gives the ladder its
 * 300–1000 rungs.
 */
const PROFILE_ANCHORS: Array<[number, ScriptedProfile]> = [
  [400, { blunderChance: 0.38, randomNoise: 260, thinkTimeMs: 280 }],
  [800, { blunderChance: 0.24, randomNoise: 160, thinkTimeMs: 340 }],
  [1200, { blunderChance: 0.12, randomNoise: 90, thinkTimeMs: 460 }],
  [1600, { blunderChance: 0.05, randomNoise: 40, thinkTimeMs: 580 }],
  [2000, { blunderChance: 0.02, randomNoise: 18, thinkTimeMs: 740 }],
]

/**
 * The profile for a rating.
 *
 * Interpolated, not derived from a formula, because the anchors are what the
 * offline room was tuned by hand against and a formula would move every one of
 * them. A rating below the first anchor continues the first segment rather than
 * clamping to it: 300 has to be worse than 400, and a clamp would make the
 * bottom rung of the ladder identical to the one above it.
 */
export function scriptedProfileFor(rating: number): ScriptedProfile {
  const anchors = PROFILE_ANCHORS
  const first = anchors[0]
  const last = anchors[anchors.length - 1]

  const clamped = Math.min(last[0], Math.max(first[0] * 0.5, rating))

  let lower = first
  let upper = last
  for (let index = 0; index < anchors.length - 1; index += 1) {
    if (clamped >= anchors[index][0] && clamped <= anchors[index + 1][0]) {
      lower = anchors[index]
      upper = anchors[index + 1]
      break
    }
  }
  if (clamped < first[0]) {
    // Below the first anchor, continue the first segment backwards. Reflecting the
    // first anchor across the segment's start gives a second point on the same
    // line, which is what makes 300 worse than 400 by the amount the trend already
    // implies. Restating the anchor instead would have flattened the slope and made
    // the bottom of the ladder identical to the rung above it.
    const next = anchors[1]
    lower = [
      first[0] * 2 - next[0],
      {
        blunderChance: first[1].blunderChance * 2 - next[1].blunderChance,
        randomNoise: first[1].randomNoise * 2 - next[1].randomNoise,
        thinkTimeMs: first[1].thinkTimeMs * 2 - next[1].thinkTimeMs,
      },
    ]
    upper = first
  }

  const span = upper[0] - lower[0]
  const t = span === 0 ? 0 : (clamped - lower[0]) / span
  const lerp = (from: number, to: number) => from + (to - from) * t
  return {
    blunderChance: Math.min(1, Math.max(0, lerp(lower[1].blunderChance, upper[1].blunderChance))),
    randomNoise: Math.max(0, lerp(lower[1].randomNoise, upper[1].randomNoise)),
    thinkTimeMs: Math.max(0, lerp(lower[1].thinkTimeMs, upper[1].thinkTimeMs)),
  }
}

function evaluateMaterial(chess: Chess): number {
  let score = 0
  for (const rank of chess.board()) {
    for (const piece of rank) {
      if (!piece) continue
      const pieceValue = PIECE_VALUES[piece.type as PieceType] ?? 0
      score += piece.color === 'b' ? pieceValue : -pieceValue
    }
  }
  return score
}

function centerBonus(square: string): number {
  const file = square.charCodeAt(0) - 'a'.charCodeAt(0)
  const rank = Number(square[1]) - 1
  const distanceFromCenter = Math.abs(file - 3.5) + Math.abs(rank - 3.5)
  return Math.round((4 - distanceFromCenter) * 8)
}

function scoreMove(
  chess: Chess,
  move: ReturnType<Chess['moves']>[number],
  profile: ScriptedProfile
): number {
  const candidate = new Chess(chess.fen())
  const result = candidate.move({
    from: move.from,
    to: move.to,
    promotion: move.promotion,
  })
  if (!result) {
    return Number.NEGATIVE_INFINITY
  }

  if (candidate.isCheckmate()) {
    return 100000
  }

  let score = evaluateMaterial(candidate)
  score += centerBonus(result.to)
  if (candidate.isCheck()) {
    score += 35
  }
  if (result.captured) {
    score += PIECE_VALUES[result.captured as PieceType] ?? 0
  }
  if (result.promotion) {
    score += 80
  }

  score += (Math.random() * 2 - 1) * profile.randomNoise
  return score
}

/**
 * The bot's move, as UCI.
 *
 * UCI rather than a move object because the online room posts the result to the
 * server and the offline room needs the same four fields; making both consume the
 * string keeps one implementation of "what the bot played".
 */
export function chooseScriptedBotMove(fen: string, profile: ScriptedProfile): string | null {
  const chess = new Chess(fen)
  const legalMoves = chess.moves({ verbose: true })
  if (legalMoves.length === 0) {
    return null
  }

  if (Math.random() < profile.blunderChance) {
    const random = legalMoves[Math.floor(Math.random() * legalMoves.length)]
    return `${random.from}${random.to}${random.promotion ?? ''}`
  }

  let bestMove = legalMoves[0]
  let bestScore = Number.NEGATIVE_INFINITY
  for (const legalMove of legalMoves) {
    const score = scoreMove(chess, legalMove, profile)
    if (score > bestScore) {
      bestScore = score
      bestMove = legalMove
    }
  }
  return `${bestMove.from}${bestMove.to}${bestMove.promotion ?? ''}`
}