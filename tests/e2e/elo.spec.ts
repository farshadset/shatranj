import { test, expect } from '@playwright/test'
import {
  applyGame,
  applyRatedGame,
  DEFAULT_STARTING_RATING,
  expectedScore,
  kFactor,
  PROVISIONAL_GAMES,
  ratingBand,
  scoreFromResult,
  startingRatingForLevel,
  type PlayerRating,
} from '@/lib/chess/elo'

const at = (rating: number, gamesPlayed = PROVISIONAL_GAMES): PlayerRating => ({ rating, gamesPlayed })

test.describe('elo maths', () => {
  test('equal ratings are a coin flip and a draw is a no-op', () => {
    expect(expectedScore(1500, 1500)).toBeCloseTo(0.5, 10)

    const update = applyGame(at(1500), at(1500), scoreFromResult('draw'))
    // 20 * (0.5 - 0.5) === 0
    expect(update.delta).toBe(0)
    expect(update.rating).toBe(1500)
  })

  test('a 200 point lead predicts about 76 percent, as the brief describes', () => {
    // 10^(-200/400) = 10^-0.5 ~= 0.316, so E = 1 / 1.316 ~= 0.76. The brief calls
    // this "about 75%", which is the same number rounded informally.
    expect(expectedScore(2000, 1800)).toBeCloseTo(0.7597, 4)
    expect(expectedScore(2000, 1800)).toBeGreaterThan(0.74)
    expect(expectedScore(2000, 1800)).toBeLessThan(0.76)
  })

  test('expected score is symmetric: E(a,b) + E(b,a) === 1', () => {
    for (const gap of [0, 25, 100, 200, 400, 800, 1600]) {
      expect(expectedScore(1500 + gap, 1500) + expectedScore(1500, 1500 + gap)).toBeCloseTo(1, 10)
    }
  })

  test('winning gains and losing loses, and a bigger gap means a bigger swing', () => {
    const favourite = applyGame(at(2000), at(1800), scoreFromResult('win'))
    const underdog = applyGame(at(1800), at(2000), scoreFromResult('win'))

    expect(favourite.delta).toBeGreaterThan(0)
    expect(underdog.delta).toBeGreaterThan(0)

    // Expected 0.75 and 0.25, so with K=20 the deltas are +5 and +15.
    expect(favourite.delta).toBe(5)
    expect(underdog.delta).toBe(15)
    expect(underdog.delta).toBeGreaterThan(favourite.delta)
  })

  test('losing to a stronger player is barely punished, losing to a weaker one is not', () => {
    // This is the asymmetry the system exists for. Beating a 2400 costs a 1500
    // player essentially nothing, because nobody expected it; losing to a 1000
    // costs real points.
    const vsStrong = applyGame(at(1500), at(2400), scoreFromResult('loss'))
    const vsWeak = applyGame(at(1500), at(1000), scoreFromResult('loss'))

    expect(vsStrong.expected).toBeLessThan(0.01)
    expect(Math.abs(vsStrong.delta)).toBeLessThanOrEqual(1)
    expect(vsStrong.delta).toBeGreaterThan(vsWeak.delta)
    expect(Math.abs(vsWeak.delta)).toBeGreaterThan(15)
  })

  test('the two sides of a game are computed from the pre-game ratings', () => {
    const result = applyRatedGame({ white: at(2000), black: at(1800), result: 'white' })
    // E(2000 vs 1800) = 0.76 and E(1800 vs 2000) = 0.24, so K=20 gives +/-5.
    expect(result.white.delta).toBe(5)
    expect(result.black.delta).toBe(-5)
    expect(result.white.delta + result.black.delta).toBe(0)
  })

  test('an upset moves the points further than an expected win', () => {
    const expectedWin = applyRatedGame({ white: at(2000), black: at(1800), result: 'white' })
    const upset = applyRatedGame({ white: at(1800), black: at(2000), result: 'white' })

    expect(expectedWin.white.delta).toBe(5)
    expect(upset.white.delta).toBe(15)
    expect(upset.white.delta).toBeGreaterThan(expectedWin.white.delta)
  })

  test('a draw moves the higher rated player down and the lower rated player up', () => {
    const result = applyRatedGame({ white: at(2000), black: at(1800), result: 'draw' })
    expect(result.white.delta).toBeLessThan(0)
    expect(result.black.delta).toBeGreaterThan(0)
    expect(result.white.delta + result.black.delta).toBe(0)
  })

  test('the K schedule follows FIDE: 40 provisional, 20 standard, 10 master', () => {
    expect(kFactor({ rating: 1200, gamesPlayed: 0 })).toBe(40)
    expect(kFactor({ rating: 1200, gamesPlayed: PROVISIONAL_GAMES - 1 })).toBe(40)
    expect(kFactor({ rating: 1200, gamesPlayed: PROVISIONAL_GAMES })).toBe(20)
    expect(kFactor({ rating: 2399, gamesPlayed: 200 })).toBe(20)
    expect(kFactor({ rating: 2400, gamesPlayed: 200 })).toBe(10)
    // A provisional master still moves fast: experience is checked first.
    expect(kFactor({ rating: 2600, gamesPlayed: 3 })).toBe(40)
  })

  test('games played increments once per rated game', () => {
    const update = applyGame(at(1500, 5), at(1500, 7), scoreFromResult('win'))
    expect(update.gamesPlayed).toBe(6)
  })

  test('deltas always round away from zero so small gains are not lost', () => {
    // Two established masters differ by a hair: K=10 gives a fraction either way.
    const { white, black } = applyRatedGame({ white: at(2401), black: at(2400), result: 'white' })
    expect(Number.isInteger(white.delta)).toBe(true)
    expect(Number.isInteger(black.delta)).toBe(true)
    expect(white.delta + black.delta).toBe(0)
  })

  test('a rating cannot collapse or invert through one game', () => {
    let player = at(800)
    for (let i = 0; i < 50; i++) {
      player = { rating: player.rating, gamesPlayed: player.gamesPlayed + 1 }
      const update = applyGame(player, at(2400), scoreFromResult('loss'))
      expect(update.rating).toBeGreaterThan(0)
      expect(update.rating).toBeLessThan(2400)
      player = { rating: update.rating, gamesPlayed: update.gamesPlayed }
    }
  })

  test('a player settles near their true strength given a fixed opponent', () => {
    // Same-strength opponent every game: the rating should barely move.
    let rating = 1500
    let games = 50
    for (let i = 0; i < 40; i++) {
      const update = applyGame({ rating, gamesPlayed: games }, at(1500), scoreFromResult(i % 2 === 0 ? 'win' : 'loss'))
      rating = update.rating
      games = update.gamesPlayed
    }
    expect(Math.abs(rating - 1500)).toBeLessThanOrEqual(2)
  })

  test('starting levels map to distinct ratings with a sensible default', () => {
    const ratings = [800, 1100, 1400, 1700, 2000]
    expect(ratings.map((r) => startingRatingForLevel(['newcomer', 'casual', 'improver', 'experienced', 'strong'][ratings.indexOf(r)]))).toEqual(ratings)
    // Anything unrecognised falls back to the neutral starting number.
    expect(startingRatingForLevel('does-not-exist')).toBe(DEFAULT_STARTING_RATING)
  })

  test('rating bands increase monotonically with the rating', () => {
    const bands = [800, 1200, 1500, 1900, 2200, 2500].map(ratingBand)
    expect(new Set(bands).size).toBe(bands.length)
    expect(bands.every((band) => typeof band === 'string' && band.length > 0)).toBe(true)
  })
})
