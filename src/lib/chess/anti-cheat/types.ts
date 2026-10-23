import type { PlayerColor } from '@/lib/chess/types'

/**
 * Shared shapes for the anti-cheat analyser.
 *
 * The analyser runs entirely after a game ends, on a background worker, and its
 * output is only ever used to decide whether to *ask a human* whether a warning
 * is deserved. Nothing here is treated as proof of anything.
 */

/** A move as stored, plus what the analyser needs to reconstruct the position. */
export interface StoredMove {
  ply: number
  san: string
  fromSquare: string
  toSquare: string
  /** When the move was recorded, which is when the player committed to it. */
  createdAt: Date
  whiteTimeMs: number
  blackTimeMs: number
}

export interface GameForAnalysis {
  roomId: string
  startFen: string
  moves: StoredMove[]
  whiteKey: string | null
  blackKey: string | null
  whiteName: string | null
  blackName: string | null
  opponentIsBot: boolean
  timeControlMs: number
  incrementMs: number
}

/**
 * One position with everything measured about the move played from it.
 *
 * `fenBefore` is the position the player had to decide from, which is what
 * determines how hard the decision was. Storing it per ply is what makes the
 * "played a position far above their level" question answerable at all.
 */
export interface PlyMeasurement {
  ply: number
  color: PlayerColor
  /** Origin square, e.g. "e2". */
  fromSquareUci: string
  /** Destination square, e.g. "e4". */
  toSquareUci: string
  /** Milliseconds the player spent on this move, derived from clock differences. */
  thinkMs: number
  /** Legal moves available before this one. Low counts mean a forced move. */
  legalMoveCount: number
  /**
   * The engine's own evaluation before the move, from the mover's side.
   * Negative means the mover is worse off, so a large negative value with few
   * legal moves is exactly the situation a player answers instantly.
   */
  evalBeforeCp: number | null
  /** Rank of the played move among the engine's choices, 0 being best. */
  moveRank: number | null
  /** Centipawns worse than the engine's choice, 0 for the engine's move. */
  cpLoss: number | null
  /**
   * The engine's evaluation of the position after this move, from the mover's side.
   *
   * Needed because how much a move cost cannot be judged from the evaluation of the
   * position before it: that says what was available, not what was given up. Comparing
   * this against the evaluation before the move measures the move that was actually
   * played rather than the difference between the best move and a proxy for it.
   */
  evalAfterCp: number | null
  /**
   * The engine's second choice, in the same frame as evalBeforeCp.
   *
   * This is the value of the second line after it has been played, which is what makes
   * "the only good move" measurable: how far ahead of the field the engine's first
   * choice stands is the difference between these two numbers. It needs no second
   * search, because Stockfish reports the score of each line it returns rather than a
   * score for the position alone.
   */
  secondBestCp: number | null
  /** Whether the played move was the engine's first choice. */
  isTopMove: boolean | null  /**
   * The move the engine would have played, in UCI, e.g. "e2e4".
   *
   * Kept as UCI rather than SAN because the measurement is taken from the engine,
   * which speaks UCI, and converting it needs the position the move was played
   * from. That position is available where the ply is measured but not here, so
   * the conversion happens in the review, which replays anyway to judge a
   * sacrifice. Null when no engine ran over this ply.
   */
  bestMoveUci: string | null
  /**
   * Estimated strength of the player for this single move, in Elo.
   *
   * Read as "how strong a player who found this move", not as a rating. One
   * blunder gives a very low number and is not a claim about the player; the
   * distribution across a game is the claim.
   */
  plyElo: number | null
}

/** Everything measured about one side of a game. */
export interface SideMeasurement {
  color: PlayerColor
  plies: PlyMeasurement[]
  /**
   * Think time coefficient of variation: standard deviation over mean.
   *
   * The cheapest signal available and the one that needs no engine. Humans are
   * irregular, spending seconds on a hard position and near-zero on a forced one;
   * the spread of their think times is wide. Someone copying moves out of a
   * second window tends toward a flat profile, because the time is set by how
   * long it takes to read and type rather than by how hard the position is.
   */
  thinkCv: number | null
  /** Mean think time on moves with very few legal options. */
  forcedMoveMs: number | null
  /** Mean think time on moves with many legal options. */
  branchingMoveMs: number | null
  /**
   * Mean time on hard moves divided by mean time on easy ones.
   *
   * Stronger than the coefficient of variation on its own, because it measures
   * the thing that actually differs: a human spends more time when there is more
   * to think about. Close to 1 means time did not track difficulty at all.
   */
  complexityRatio: number | null
  /**
   * How strongly think time tracks position complexity, as a correlation between
   * think time and legal move count, between -1 and 1.
   *
   * Added because the coefficient of variation on its own cannot tell a cheater
   * apart from a strong opponent. When the opponent plays near-perfectly, almost
   * every position handed to this player is equally tactical, so complexity has
   * little variance to respond to and a flat think-time profile is the correct
   * thing to produce. Measured over the corpus that produced a forty percent flag
   * rate on honest players.
   *
   * The correlation separates the two cases: an honest player's time still rises
   * and falls with complexity even when the range is narrow, whereas a copier's
   * time is set by how long it takes to read a move rather than by the position,
   * and stays flat however much difficulty the position actually contains.
   */
  timeComplexityCorr: number | null
  /**
   * How much the legal move counts actually varied across this player's moves, as
   * the 75th percentile minus the 25th.
   *
   * A correlation is only meaningful if there was something to correlate against,
   * so this is what gates it: near zero complexity variation and a low correlation
   * together say nothing at all about the player.
   */
  complexitySpread: number | null
  /** Share of moves that matched the engine's first choice. */
  topMoveRate: number | null
  /** Mean centipawn loss per move. */
  meanCpLoss: number | null
  /** 25th percentile of plyElo: the player's real level. */
  p25Elo: number | null
  /** Median of plyElo. */
  p50Elo: number | null
  /**
   * 75th percentile of plyElo: the top of their range.
   *
   * This is the upper tail that separates "played above their level" from "is
   * good". The median cannot be used for that: when a player takes engine help on
   * fewer than half their moves, the median still sits down inside the cluster of
   * honest moves, so a median-based gap reads as zero and the signal never fires.
   * The 75th percentile reads the assisted moves while still tolerating the
   * majority being genuine, which is the behaviour documented in cheaters.
   */
  p75Elo: number | null
}

export interface GameAnalysis {
  roomId: string
  white: SideMeasurement
  black: SideMeasurement
  /** False when the game was too short or the engine was unavailable. */
  usable: boolean
  /** Why the game could not be used, when usable is false. */
  skippedReason: string | null
}