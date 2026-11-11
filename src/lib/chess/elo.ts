/**
 * Classic Elo rating arithmetic.
 *
 * A rating is not a score, it is a running estimate of strength. After every
 * rated game it moves by how far the result landed from what the two ratings
 * predicted:
 *
 *     R' = R + K * (S - E)
 *
 *   S  actual score: win 1, draw 0.5, loss 0
 *   E  expected score: 1 / (1 + 10 ^ ((Ropponent - Rself) / 400))
 *   K  sensitivity, chosen per player from the schedule below
 *
 * Beating a much weaker opponent therefore gains almost nothing, while losing to
 * one costs a lot, which is the whole point: the system prices surprises.
 *
 * This module is pure and side-effect free so the arithmetic can be tested
 * without a database; persisting a result lives in the room service.
 */

/** Rating every player starts from before any rated game. */
export const DEFAULT_STARTING_RATING = 1200

/** Games below which a player is still provisional and moves fast. */
export const PROVISIONAL_GAMES = 30

/**
 * Plies below which a finished game does not move a rating.
 *
 * Ten plies is five full moves. Shorter than that a room holds an agreement rather
 * than a contest, and rating agreements is how two accounts farm a ladder: a quick
 * draw between unequal ratings still shifts a point, and a thrown win shifts a whole
 * K. A ladder that counts those games stops being worth reading.
 *
 * The number lives here rather than inside the room service because the page has to
 * know it too: a game that was never rated owes the player an explanation, not the
 * silence of a card with no number on it.
 */
export const MIN_RATED_PLIES = 10

/** Rating at or above which K drops to the elite value. */
export const MASTER_RATING_THRESHOLD = 2400

/**
 * FIDE Handbook C.09 K-factor schedule.
 *
 *  - under 30 rated games: 40, so a new rating converges quickly
 *  - 2400 and above:    10, so established elite ratings barely move
 *  - everyone else:     20
 */
export function kFactor(input: { rating: number; gamesPlayed: number }): 40 | 20 | 10 {
  if (input.gamesPlayed < PROVISIONAL_GAMES) return 40
  if (input.rating >= MASTER_RATING_THRESHOLD) return 10
  return 20
}

/**
 * Probability that a player rated `rating` beats a player rated
 * `opponentRating`, in the range 0..1. Equal ratings give exactly 0.5.
 */
export function expectedScore(rating: number, opponentRating: number): number {
  return 1 / (1 + 10 ** ((opponentRating - rating) / 400))
}

/** How a rated game ended, from one player's point of view. */
export type GameScore = 1 | 0.5 | 0

/** The one number that varies with rating. */
export const scoreFromResult = (result: 'win' | 'draw' | 'loss'): GameScore => {
  switch (result) {
    case 'win':
      return 1
    case 'draw':
      return 0.5
    case 'loss':
      return 0
  }
}

export interface PlayerRating {
  rating: number
  gamesPlayed: number
}

export interface EloUpdate extends PlayerRating {
  /** Signed change to the rating. Negative when the player did worse than expected. */
  delta: number
  /** What the player scored. */
  score: GameScore
  /** What the rating predicted. */
  expected: number
  kFactor: number
}

/**
 * Applies one rated game to one player's rating.
 *
 * The delta is not clamped here, but note the rounding below imposes a floor of
 * its own: a provisional 1200 who loses to a 2400 has a raw delta of only -0.04
 * and therefore banks nothing at all. That is the well known Elo weakness at the
 * very bottom of the scale, where the expected score is so close to zero that
 * K cannot express it. It is left as-is because inventing a different rule here
 * would make this module disagree with the SQL that actually writes the ratings.
 */
export function applyGame(
  player: PlayerRating,
  opponent: PlayerRating,
  score: GameScore
): EloUpdate {
  const k = kFactor(player)
  const expected = expectedScore(player.rating, opponent.rating)
  const rawDelta = k * (score - expected)
  // Nearest integer, with halves going away from zero so a gain and a loss of the
  // same size stay symmetric. Anything under half a point rounds to nothing, which
  // is deliberate: it is the same rule the SQL in apply_rated_result uses.
  const delta = rawDelta >= 0 ? Math.floor(rawDelta + 0.5) : -Math.floor(-rawDelta + 0.5)
  return {
    rating: player.rating + delta,
    gamesPlayed: player.gamesPlayed + 1,
    delta,
    score,
    expected,
    kFactor: k,
  }
}

/**
 * The two sides of a single rated game, updated together.
 *
 * Both deltas are computed from the ratings *before* the game, so the result is
 * zero-sum in expectation: what one player gains the other loses, apart from the
 * different K each player carries.
 */
export function applyRatedGame(input: {
  white: PlayerRating
  black: PlayerRating
  result: 'white' | 'black' | 'draw'
}): { white: EloUpdate; black: EloUpdate } {
  const whiteScore: GameScore = input.result === 'white' ? 1 : input.result === 'draw' ? 0.5 : 0
  const blackScore: GameScore = input.result === 'draw' ? 0.5 : input.result === 'white' ? 0 : 1
  return {
    white: applyGame(input.white, input.black, whiteScore),
    black: applyGame(input.black, input.white, blackScore),
  }
}

/**
 * Strength band a new player is placed in when they say how much they play.
 *
 * This only decides where a rating *starts*; every later change is Elo. Handing
 * everyone the same starting number would make the first twenty games a
 * correction of the initial guess rather than a measure of play.
 */
export interface StartingLevel {
  id: string
  label: string
  rating: number
}

export const STARTING_LEVELS: StartingLevel[] = [
  { id: 'newcomer', label: 'تازه‌کارم', rating: 800 },
  { id: 'casual', label: 'گاهی بازی می‌کنم', rating: 1100 },
  { id: 'improver', label: 'جدی بازی می‌کنم', rating: 1400 },
  { id: 'experienced', label: 'بازیکن با تجربه', rating: 1700 },
  { id: 'strong', label: 'افسانه‌ای', rating: 2000 },
]

export const DEFAULT_STARTING_LEVEL_ID = 'improver'

export function startingRatingForLevel(levelId: string): number {
  return STARTING_LEVELS.find((level) => level.id === levelId)?.rating ?? DEFAULT_STARTING_RATING
}

/**
 * FIDE rating bands, used for the "how strong is this number" label.
 */
export function ratingBand(rating: number): string {
  if (rating < 1000) return 'تازه‌کار'
  if (rating < 1400) return 'مبتدی'
  if (rating < 1800) return 'متوسط'
  if (rating < 2100) return 'پیشرفته'
  if (rating < 2400) return 'خیلی قوی'
  return 'استاد'
}
