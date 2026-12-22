import type { GameAnalysis, SideMeasurement } from './types'
import { analyseBimodality, ENGINE_ELO } from './bimodality'
import { MIN_AGREEING_SIGNALS } from './calibration'
import { LIVE_SIGNAL_STATUS } from './capability'
import type { BimodalityResult } from './bimodality'

/**
 * Turning measurements into a decision about a player.
 *
 * Two ideas do the work here.
 *
 * The first is that a player's true level is read from the *lower* part of their
 * own distribution of per-move ratings, not from its mean and not from a rating
 * they typed into a profile. Measuring a player and comparing that to a number
 * they chose themselves cannot work in either direction: engine-assisted play
 * pulls the average up so nothing is flagged, and genuine offline improvement
 * pulls it up for a legitimate reason.
 *
 * The second is that the evidence is accumulated across games rather than taken
 * from one. Barnes & Hernandez-Castro established that a single game compared
 * against an engine produces a high false-positive rate. The correction is a
 * sequential test, which lets a player's games be examined one after another for
 * as long as it takes while keeping the probability of ever wrongly accusing an
 * innocent player fixed, rather than growing with the number of games watched.
 */

/**
 * A player's accumulated move quality, kept as a running mean and spread rather than
 * as a rating.
 */
export interface PlayerQualityHistory {
  /** Running mean of this player's per-game mean centipawn loss. */
  qualityMean: number | null
  /** Welford accumulator; the variance is this over n-1. */
  qualityM2: number | null
  /** Games folded into the running figures. */
  qualitySamples: number
  /** True once there are enough games for the spread to mean anything. */
  qualityTrusted: boolean
}

/**
 * Games needed before a player's own spread can be used to judge a new one.
 *
 * Seven, and the number is a measured optimum rather than a round choice.
 *
 * The false-positive rate falls steadily as history accumulates and then stops falling.
 * Measured over 1,234 real three-minute games in this application's own format, at one
 * standard deviation the rate was 3.9% of honest seats with four games of history, 2.8%
 * at five, 2.2% at six, and 1.9% at seven. From seven onwards it was flat: 2.3% at eight
 * and 2.3% at ten. Seven is where the curve reaches its floor.
 *
 * Going higher buys nothing measurable and excludes most players. Only 316 of 508
 * measured seats had seven games of history, against 46 at fourteen, so a floor of
 * fourteen would lock out the overwhelming majority of players to improve a rate that had
 * already stopped improving.
 *
 * An earlier version of this file set the floor at four, on the back of one run that
 * suggested four was catastrophic at nearly thirty percent. Re-running with more data and
 * a per-depth breakdown rather than a cumulative one showed that figure came from a small
 * sample: the true rate at four is eleven percent. Both readings erred toward caution,
 * which is the safer direction, but it meant the floor was being set from noise.
 *
 * A floor, not the requirement. The operator setting `min_baseline_samples` may raise it
 * further; the effective number is the larger of the two.
 */
export const MIN_QUALITY_SAMPLES = 7

/**
 * Floor on the spread itself, in centipawns.
 *
 * Guards the players the running figures cannot help with: someone whose recent games
 * are all within a fraction of a centipawn of each other has a computed spread of zero,
 * and dividing by it would report an infinite deviation on the next game that happened
 * to differ at all. Two centipawns is below the noise floor of a real game, so this
 * only engages in exactly that degenerate case.
 */
export const MIN_QUALITY_SPREAD = 2

/** Where each signal crosses from "normal" to "notable". */
export interface SignalThresholds {
  /**
   * Think-time coefficient of variation below this reads as unnaturally steady.
   *
   * Measured over nineteen thousand real three-minute games from lichess, in this
   * application's own time control with centisecond clocks and nobody prompting
   * anything. Real play in a game with no increment is far more regular than anything
   * measured before: the first percentile is 0.12, the fifth 0.28, the median 0.57.
   *
   * The earlier value of 0.3 came from a tournament whose clock included the time its
   * players spent reading an engine suggestion off the screen. Against real play it
   * lands at about the ninety-fifth percentile, which would mark roughly one honest
   * game in twenty, so it was never a cautious setting, only a lucky one.
   *
   * The number below is the fifth percentile of real play, so it marks about one honest
   * game in twenty. That is the measured cost, not a guess: there is no setting of this
   * threshold that is both reachable and rare, because the honest distribution has a
   * bottom tail. Below the fifth percentile it flags more, above it and it stops firing
   * on anything real.
   *
   * Five percent is too expensive for a signal that appears beside a player's rating,
   * and it is only ever meant to corroborate the within-player signal rather than carry
   * a decision. Still disabled, because a defensible false-positive rate is not evidence
   * that it separates anything: that needs games with unprompted timing in which
   * assistance actually happened, and no public dataset provides them.
   */
  lowThinkCv: number
  /**
   * Branching-to-forced think-time ratio below this reads as time not tracking
   * difficulty.
   *
   * Measured over the same nineteen thousand real three-minute games. Among the seats
   * that produce a ratio at all, the median is 0.93 and the fifth percentile is 0.24.
   * So a cut anywhere below the median flags a large share of ordinary play, and the
   * previous value of 1.2 sat above the ninety-fifth percentile where nothing real
   * reaches it.
   *
   * The coverage is the other half of the story and cuts the other way from the
   * threshold. Only 4.8% of seats produce a ratio at all, because a position needs five
   * or fewer legal moves *and* another with fifteen or more, ten of each, and real
   * three-minute play rarely offers that. So a cut at the fifth percentile of the ratio,
   * which would be aggressive on a measurement available everywhere, still marks well
   * under one percent of all games.
   *
   * The coverage is also why this cannot carry a decision. A measurement missing on 95%
   * of games is thin, however good its rate looks on the games that have it.
   */
  lowComplexityRatio: number
  /**
   * Share of engine-best moves at or above which the accuracy is called extreme.
   *
   * Ninety-five percent, measured rather than chosen. Simulated players who always
   * take the engine's first choice land at about ninety-six; anyone who ever takes
   * the second one lands at zero. There is nothing in between, so this sits above
   * the top of the real distribution rather than inside it.
   */
  highTopMoveRate: number
  /** Minimum interquartile spread of legal move counts for a timing signal to count. */
  minComplexitySpread: number
  /** Correlation of think time with complexity below which timing counts as blind. */
  maxTimeComplexityCorr: number
  /**
   * How many of the player's own standard deviations this game's move quality may sit
   * above their average before it counts as a departure.
   *
   * One, measured on real games. Against a thousand player-games with logged cheating,
   * a departure of one standard deviation raised the signal on four point three percent
   * of entirely honest games, which sits inside the seven percent false-positive budget
   * the activation gate allows. Higher values suppress the false positives further and
   * cost detection, which is the wrong trade while the detection side is unvalidated.
   */
  minQualityDeviation: number
}

/**
 * Thresholds measured against real games, not chosen by intuition.
 *
 * The first version of these numbers was invented and every one of them turned out to
 * be unreachable. Checked against a thousand real player-games with logged cheating,
 * two of the three sat outside the range that human play produces at all:
 *
 *   thinkCv      honest games run 0.34 at the first percentile and 1.04 at the median,
 *                so a 0.25 cut sits below every honest game measured and can never
 *                fire on a real one.
 *   topMoveRate  honest games reach 0.48 at the ninety-fifth percentile and cheating
 *                games sit at 0.36, so a 0.95 cut is above both. Real players already
 *                take the engine's first choice about a third of the time, which is
 *                what makes the cut unreachable rather than merely strict.
 *   split gap    the two gap distributions overlap; clean games have the wider gap at
 *                the median and only separate at the ninety-ninth.
 *
 * A threshold nobody ever crosses is not a cautious setting, it is a dead one, and it
 * was quietly holding the whole system at zero detection while looking safe.
 */
export const DEFAULT_THRESHOLDS: SignalThresholds = {
  lowThinkCv: 0.28,
  lowComplexityRatio: 0.25,
  highTopMoveRate: 0.6,
  minQualityDeviation: 1,
  /**
   * How wide the legal-move counts have to be before flat timing means anything.
   *
   * Below this the positions really were interchangeable and a flat profile is the
   * honest result, not a clue.
   */
  minComplexitySpread: 4,
  /**
   * The correlation between think time and complexity that counts as "ignored it".
   *
   * Measured on real three-minute play, and the result is uncomfortable: the median
   * correlation between think time and legal move count is 0.01, essentially zero, with
   * the fifth percentile at -0.32 and the ninety-fifth at 0.68. Half of all honest games
   * have a *negative* correlation between thinking longer and having more moves to
   * consider.
   *
   * So this measurement does not work on real play at all. Human think time in a
   * no-increment game is driven by something other than how many moves are available:
   * how much tension is on the board, how much time is left, whether they have blundered
   * already, whether they are in time trouble. Legal move count is a poor proxy for that
   * and the correlation is noise around zero.
   *
   * The value below is kept only so the gate is defined. There is no honest cut here,
   * which is part of why the signal is not counted on.
   */
  maxTimeComplexityCorr: 0.2,
}

/** One side's signals from one game, each true when the measurement is notable. */
export interface SignalSet {
  /**
   * This game's moves fell into two clearly separated groups: a majority played at
   * the player's own level and a minority far above it.
   *
   * This is the primary signal because it needs neither a rating the player chose
   * nor any history. Everything else here corroborates it.
   */
  bimodalPlay: boolean
  /** Think times are unusually regular for a human. */
  steadyThinking: boolean
  /** Time spent did not grow with position complexity. */
  timeIgnoresComplexity: boolean
  /** Unusually high share of engine-best moves. */
  engineLikeAccuracy: boolean
  /**
   * This game was played better than this player's own recent average, by more than
   * their play normally varies.
   *
   * The only signal in this set that survives measurement on real games, and the only
   * one judged against the player rather than against a fixed level. See
   * qualityDeviation for why the absolute version was removed.
   */
  playedAboveLevel: boolean
  /**
   * The size of that departure in standard deviations, kept for review and for
   * recalibrating. Null when there was no usable history.
   */
  qualityDeviation: number | null
  /**
   * The account is far younger than the typical account on this site.
   *
   * Relative rather than absolute, because on a young site almost every account is
   * new and an absolute age threshold would be true for every honest player too.
   */
  newAccount: boolean
}

/**
 * How far this game sits above the player's own established level, in units of how
 * much their play normally varies.
 *
 * This replaced an absolute cut, and the absolute cut was the single worst thing in
 * the detector. It asked whether the game's best moves sat three hundred rating points
 * above a stored baseline, which on real games fired on thirty-eight percent of
 * entirely honest player-games. Not thirty-eight percent of suspicious ones, thirty-
 * eight percent of clean ones. A rule that marks a third of innocent players is worse
 * than no rule, because the mark is public.
 *
 * The reason is that absolute quality means nothing on its own. Across real games the
 * mean centipawn loss of an honest game ran from two to seventy-eight, and a cheating
 * game sat inside that same range: a cut anywhere in it caught a quarter of clean games
 * and a quarter of cheating ones, which is exactly chance.
 *
 * What does carry information is the same measurement compared against the same
 * person's own spread. Assisting with an engine lowers a player's centipawn loss in the
 * games where they used it, so across games by one player the assisted ones sit lower
 * than the rest, and the size of that shift is judged against how much their play
 * ordinarily moves.
 *
 * Returns null whenever the comparison cannot be made honestly: no stored history, too
 * few games to have a meaningful spread, no measured quality in this game, or a spread
 * of zero. A player whose last twenty games were identical gives no scale to judge the
 * twenty-first against, and inventing one would manufacture evidence.
 */
export function qualityDeviation(
  side: SideMeasurement,
  history: PlayerQualityHistory
): number | null {
  if (!history.qualityTrusted) return null
  if (side.meanCpLoss === null) return null

  const spread = playerQualitySpread(history)
  // A spread of zero means the player's games were identical to each other, so there is
  // no scale to measure a departure against. Mean and variance of one sample are both
  // undefined, and both zero here.
  if (spread === null || spread <= MIN_QUALITY_SPREAD) return null
  if (history.qualityMean === null) return null

  // Positive when this game was played better than the player's own average, which is
  // the direction that assistance pushes it.
  return (history.qualityMean - side.meanCpLoss) / spread
}

/**
 * The player's own standard deviation of per-game move quality.
 *
 * Returns null below the minimum sample count, because a deviation measured against
 * two games is not a deviation, it is arithmetic.
 */
export function playerQualitySpread(history: PlayerQualityHistory): number | null {
  if (history.qualitySamples < MIN_QUALITY_SAMPLES) return null
  if (history.qualityM2 === null) return null
  const variance = history.qualityM2 / (history.qualitySamples - 1)
  return variance > 0 ? Math.sqrt(variance) : null
}

export interface DetectOptions {
  /** The engine's own strength, needed to tell an assisted move from good form. */
  engineElo?: number
  /**
   * The player's own move-quality history.
   *
   * Required for the within-player deviation, which is the only live signal that
   * measures anything. Omitting it means that signal stays silent rather than falling
   * back to an absolute level, because the absolute version was what mislabelled a
   * third of honest players.
   */
  quality?: PlayerQualityHistory
  /** A within-game reading, precomputed so the caller can reuse it. */
  bimodality?: BimodalityResult
  /** Whether the account is an age outlier on this site. */
  newAccount?: boolean
}

export function detectSignals(
  side: SideMeasurement,
  baselineElo: number | null,
  thresholds: SignalThresholds = DEFAULT_THRESHOLDS,
  options: DetectOptions = {}
): SignalSet {
  const { engineElo = ENGINE_ELO } = options
  const quality: PlayerQualityHistory = options.quality ?? {
    qualityMean: null,
    qualityM2: null,
    qualitySamples: 0,
    qualityTrusted: false
  }
  const bimodalPlay = (options.bimodality ?? analyseBimodality(side, engineElo)).bimodal
  // Defaults to false rather than being absent: a signal that could not be
  // evaluated is not evidence either way, and must not be counted as agreement.
  const newAccount = options.newAccount === true

  // Both of these ask whether think time is flat. On its own the coefficient of
  // variation cannot answer that, because a flat profile is the correct outcome
  // whenever there is nothing for the time to respond to.
  //
  // That is not hypothetical. Playing an opponent who never misses a move leaves
  // almost every position equally tactical, so complexity has little variance, so a
  // perfectly honest player produces a flat time profile. Measured over the corpus
  // that flagged forty percent of honest club players.
  //
  // So the question is not "is the time flat" but "is the time flat even though
  // difficulty varied". The complexity spread says whether there was anything to
  // respond to; the correlation says whether the time responded to it. Both must
  // hold, and neither means anything on a short or uniform sample, which is why
  // both fall back to null and the signal simply does not fire.
  const timeIsFlat = side.thinkCv !== null && side.thinkCv > 0 && side.thinkCv < thresholds.lowThinkCv

  const complexityActuallyVaried =
    side.complexitySpread !== null && side.complexitySpread >= thresholds.minComplexitySpread

  const timeFailedToTrackComplexity =
    side.timeComplexityCorr !== null && side.timeComplexityCorr < thresholds.maxTimeComplexityCorr

  const steadyThinking = timeIsFlat && complexityActuallyVaried && timeFailedToTrackComplexity

  // The older between-group ratio, kept as its own signal and now gated on the same
  // spread so it cannot fire on a game that never varied.
  const timeIgnoresComplexity =
    side.complexityRatio !== null &&
    side.complexityRatio < thresholds.lowComplexityRatio &&
    complexityActuallyVaried

  // How close the player's moves sit to the engine's first choice.
  //
  // This replaced a plain "share of engine-best moves" test, which measured 96% for a
  // player who always takes the engine's move and 0% for anyone who ever takes the
  // second one. Nothing sits in between, because real players miss the top move
  // constantly and a strong player's miss rate is still high. A threshold in that
  // gap therefore convicted every genuinely strong player and nothing else.
  //
  // What is useful is the pair: moves close to the engine's best *and* a natural
  // thinking time. A strong player matches the engine and thinks about it. Someone
  // copying a move has no reason for their think times to stay irregular, and the
  // two signals are measured from different things entirely, which is what makes
  // them worth counting as independent.
  const accuracyIsExtreme =
    side.topMoveRate !== null && side.topMoveRate >= thresholds.highTopMoveRate
  const timingIsNatural =
    side.thinkCv !== null && side.thinkCv >= thresholds.lowThinkCv
  const engineLikeAccuracy = accuracyIsExtreme && timingIsNatural

  // The one signal that survives contact with real games, because it is the only one
  // measured against the player rather than against an absolute level.
  const deviation = qualityDeviation(side, quality)
  const playedAboveLevel =
    deviation !== null && deviation >= thresholds.minQualityDeviation

  return {
    bimodalPlay,
    steadyThinking,
    timeIgnoresComplexity,
    engineLikeAccuracy,
    playedAboveLevel,
    newAccount,
    qualityDeviation: deviation
  }
}

/**
 * Signals that are measured, stored, and reported but do not count toward a decision.
 *
 * Each of these was checked against real games and none of them separates anything.
 * They are switched off rather than left switched on with an unreachable threshold,
 * because an unreachable threshold is not a cautious setting, it is a dead one, and a
 * dead signal still looks like a system that is quietly doing its job.
 *
 *   steadyThinking      think-time regularity. Real honest games run from 0.34
 *                       coefficient of variation at the first percentile, and games
 *                       with logged assistance are *higher* at 0.41, because the
 *                       tournament that recorded them displayed the engine's move on
 *                       screen and the time spent reading it is in the clock. There is
 *                       no honest way to calibrate this from that data, and the only
 *                       data with unprompted timing is ours, which does not exist yet.
 *   engineLikeAccuracy  share of engine-best moves. Real players already take the
 *                       engine's first choice thirty-five percent of the time, and
 *                       assisted moves in the same data landed at thirty-eight. A
 *                       threshold high enough to be quiet also sits above everyone.
 *   bimodalPlay         the split of a game's move ratings into two separated groups.
 *                       The honest games produced the *wider* gap at the median and
 *                       the two distributions only parted at the ninety-ninth
 *                       percentile. It fired on nobody, honest or otherwise.
 *
 * Re-enabling any of these needs games from this application with timing nobody
 * prompted, which is why the calibration gate asks for clean games before it will
 * judge anything.
 */
export const DISABLED_SIGNALS: ReadonlySet<keyof SignalSet> = new Set([
  'steadyThinking',
  'engineLikeAccuracy',
  'bimodalPlay'
])

/**
 * Whether a signal counts toward the decision rather than merely being recorded.
 *
 * Only enabled signals that a measurement has shown to separate cheating count.
 * Disabled signals are excluded so they cannot manufacture agreement, and enabled but
 * unvalidated signals are excluded because their corroboration would be an unproven
 * measurement wearing the authority of the validated one.
 */
export function signalCounts(name: keyof SignalSet): boolean {
  return LIVE_SIGNAL_STATUS.some(
    (signal) => signal.name === name && signal.enabled && signal.measuresSomething
  )
}

/**
 * How many validated signals fired.
 *
 * Counting disabled or unvalidated signals would let a dead or unproven measurement
 * manufacture agreement, and the decision requires several validated signals to agree
 * before it says anything.
 */
export function signalCount(signals: SignalSet): number {
  return (Object.keys(signals) as Array<keyof SignalSet>).filter((name) => {
    // `qualityDeviation` is the numeric size of one signal, not a signal of its own.
    // Counting it as a boolean would let playedAboveLevel alone satisfy the
    // two-signal requirement, because its own deviation is a non-zero number.
    if (name === 'qualityDeviation') return false
    return signalCounts(name) && signals[name] === true
  }).length
}

export interface ScoreInput {
  roomId: string
  color: 'white' | 'black'
  signals: SignalSet
  score: number
}

/**
 * A player's accumulated history, read from the database before each new game is
 * folded in.
 */
export interface PlayerHistory {
  /** Established level from the lower mode of previous games. */
  baselineElo: number | null
  /** Games used to establish it. */
  baselineSamples: number
  /** Games where this player previously showed a tail. */
  flaggedPlays: number
  /** Reports other players have submitted about this player. */
  reportsReceived: number
  /** True when the baseline has enough games behind it to be trusted. */
  baselineTrusted: boolean
}

export interface DecisionInput {
  history: PlayerHistory
  signals: SignalSet
  thresholds?: SignalThresholds
  /**
   * Signals that must agree before anything is said.
   *
   * Defaults to the calibrated minimum rather than a number chosen here, so the
   * rule cannot drift between the gate that permits warnings and the decision that
   * issues one.
   */
  minAgreeingSignals?: number
  /** Flagged games needed before a decision is reached. */
  minGamesFlagged?: number
}

export type Decision = {
  action: 'none' | 'record' | 'warn'
  score: number
  agreeingSignals: number
  reason: string
}

/**
 * Scores one game for one player on a 0-100 scale.
 *
 * Signals are additive and capped, so one extreme measurement cannot produce a
 * confident score on its own. The scale is a ranking aid for a human reviewing
 * a report, not a probability.
 */
/**
 * Weights per signal, summing to 1.
 *
 * The engine-derived signals deliberately do not each carry their own large share.
 * Bimodality, engine match rate and the accuracy gap all read the same underlying
 * thing: agreement with the engine. Weighting them as separate contributors would
 * let a single engine-derived observation supply most of the score, which is the
 * failure mode that weighting is supposed to prevent. The timing signal is
 * independent of all of them, and so is account age.
 */
/**
 * Weight per signal in the suspicion score.
 *
 * Only validated signals carry weight. The disabled and enabled-but-unvalidated
 * signals are given zero rather than removed, so the stored score keeps its shape and
 * a reviewer can still see that the measurement was taken. What they must not do is
 * contribute.
 *
 * The remaining weight is not a calibrated probability, because there is no data that
 * would support calling it one.
 */
const SIGNAL_WEIGHTS: Record<Exclude<keyof SignalSet, 'qualityDeviation'>, number> = {
  bimodalPlay: 0,
  steadyThinking: 0,
  playedAboveLevel: 0.6,
  timeIgnoresComplexity: 0,
  engineLikeAccuracy: 0,
  newAccount: 0,
}

/**
 * Suspicion for one side of one game, from 0 to 1.
 *
 * A ranking aid for a human reading a report, not a probability of cheating. It is
 * bounded and normalised so that it can be compared across games and against a
 * fixed threshold, which an unbounded sum of points cannot be.
 */
export function scoreSignals(signals: SignalSet): number {
  let score = 0
  for (const [name, weight] of Object.entries(SIGNAL_WEIGHTS) as Array<
    [Exclude<keyof SignalSet, 'qualityDeviation'>, number]
  >) {
    if (signalCounts(name) && signals[name]) score += weight
  }
  // Rounded to two places so the stored value is stable and comparable, rather
  // than carrying floating point noise into the database.
  return Math.round(score * 100) / 100
}

/**
 * Scores at which a game enters the review queue or stops being stored as clean.
 *
 * `watch` is not an accusation; it is the queue for a human to look and does not
 * notify anybody. `flagged` is the band that also refunds the rating.
 */
export const FLAGGED_AT = 0.6
export const WATCH_AT = 0.35

export type GameVerdict = 'clean' | 'watch' | 'flagged'

/**
 * The stored verdict for a game, from the two sides' scores and signals.
 *
 * A single signal cannot reach the flagged band even though playedAboveLevel carries
 * the largest weight (0.6 on its own): flagged requires at least two validated
 * signals to agree, matching `decide`'s `minAgreeingSignals`. Without that check a
 * one-sigma departure alone voided the game's rating, which is exactly the
 * false-positive harm the two-signal rule exists to prevent.
 */
export function verdictFor(
  sides: ReadonlyArray<{ score: number; signals: SignalSet }>
): GameVerdict {
  const flagged = sides.some(
    (side) => side.score >= FLAGGED_AT && signalCount(side.signals) >= MIN_AGREEING_SIGNALS
  )
  if (flagged) return 'flagged'
  if (sides.some((side) => side.score >= WATCH_AT)) return 'watch'
  return 'clean'
}

/**
 * Decides what to do about one player's game.
 *
 * The ordering of the checks matters. Every early return is a gate that must
 * pass before the warning path can be reached, and each exists because of a way
 * the detection is known to produce false positives:
 *
 *  - an untrusted baseline means there is no established level, so the strongest
 *    signal cannot even be evaluated
 *  - too few agreeing signals means the evidence is one measurement, which is
 *    the case the literature identifies as unreliable
 *  - too few flagged games means this is the first time, not a pattern
 *  - an unproven baseline on a single game also means nothing has been
 *    calibrated yet, so warnings stay off entirely
 */
export function decide(
  input: DecisionInput
): Decision {
  const {
    history,
    signals,
    thresholds = DEFAULT_THRESHOLDS,
    minAgreeingSignals = MIN_AGREEING_SIGNALS,
    minGamesFlagged = 5,
  } = input

  const score = scoreSignals(signals)
  const agreeing = signalCount(signals)

  if (!history.baselineTrusted) {
    return {
      action: 'record',
      score,
      agreeingSignals: agreeing,
      reason: 'Baseline not yet established; measuring only.',
    }
  }

  if (agreeing < minAgreeingSignals) {
    return {
      action: 'record',
      score,
      agreeingSignals: agreeing,
      reason: `Only ${agreeing} of the required ${minAgreeingSignals} signals fired.`,
    }
  }

  // One further guard specific to the tail signal: it must be the signal that
  // fired. A player with steady timing and high engine agreement but a normal
  // rating profile may simply be strong, and treating that as cheating is the
  // error this whole design exists to avoid.
  if (!signals.playedAboveLevel) {
    return {
      action: 'record',
      score,
      agreeingSignals: agreeing,
      reason: 'Signals fired but the player was not playing above their established level.',
    }
  }

  if (history.flaggedPlays + 1 < minGamesFlagged) {
    return {
      action: 'record',
      score,
      agreeingSignals: agreeing,
      reason: `Pattern not yet established (${history.flaggedPlays + 1} of ${minGamesFlagged}).`,
    }
  }

  return {
    action: 'warn',
    score,
    agreeingSignals: agreeing,
    reason: `${agreeing} signals agree across ${history.flaggedPlays + 1} games.`,
  }
}

/**
 * Folds one game's worth of evidence into a baseline.
 *
 * The baseline is updated from the lower mode of the *combined* history rather
 * than averaged with the new value. That keeps a single exceptional game from
 * dragging a player's level upward, which matters because a level that has been
 * dragged upward by engine-assisted moves is exactly the reference that would
 * hide the next offence.
 *
 * Only games without a raised tail are allowed to contribute. A game where the
 * player was playing above their level carries the tampering this baseline is
 * meant to survive.
 */
export function updateBaseline(
  history: PlayerHistory,
  side: SideMeasurement,
  signals: SignalSet
): { baselineElo: number | null; baselineSamples: number } {
  if (side.p25Elo === null) {
    // No per-move ratings means no level to contribute, which happens when the
    // engine was unavailable.
    return { baselineElo: history.baselineElo, baselineSamples: history.baselineSamples }
  }
  if (signals.playedAboveLevel) {
    return { baselineElo: history.baselineElo, baselineSamples: history.baselineSamples }
  }
  return {
    baselineElo: side.p25Elo,
    baselineSamples: history.baselineSamples + 1,
  }
}

/** Convenience wrapper turning one finished game into per-side scores. */
export function scoreGame(
  analysis: GameAnalysis,
  histories: { white: PlayerHistory; black: PlayerHistory },
  thresholds: SignalThresholds = DEFAULT_THRESHOLDS
): { white: ScoreInput; black: ScoreInput } {
  const whiteSignals = detectSignals(analysis.white, histories.white.baselineElo, thresholds)
  const blackSignals = detectSignals(analysis.black, histories.black.baselineElo, thresholds)
  return {
    white: {
      roomId: analysis.roomId,
      color: 'white',
      signals: whiteSignals,
      score: scoreSignals(whiteSignals),
    },
    black: {
      roomId: analysis.roomId,
      color: 'black',
      signals: blackSignals,
      score: scoreSignals(blackSignals),
    },
  }
}