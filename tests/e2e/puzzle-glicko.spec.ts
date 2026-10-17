import { test, expect } from '@playwright/test'
import {
  applyPuzzleAttempt,
  DEFAULT_PUZZLE_DEVIATION,
  DEFAULT_PUZZLE_RATING,
  DEFAULT_VOLATILITY,
  expectedScore,
  isProvisional,
  MAX_PUZZLE_RATING,
  MIN_PUZZLE_RATING,
  type PuzzlePlayer,
} from '@/lib/chess/puzzle-glicko'
import {
  PUZZLE_DIFFICULTIES,
  ratingWindow,
  selectPuzzle,
  wideningWindows,
  type PuzzleCatalogueEntry,
} from '@/lib/chess/puzzle-selection'
import puzzlesDatabase from '@/data/puzzles.json'

const catalogue: PuzzleCatalogueEntry[] = (puzzlesDatabase.puzzles as {
  id: string
  rating: number
}[]).map((puzzle) => ({ id: puzzle.id, rating: puzzle.rating }))

/** A deterministic stand-in for Math.random, so selection is reproducible. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 4294967296
  }
}

const newPlayer = (overrides: Partial<PuzzlePlayer> = {}): PuzzlePlayer => ({
  rating: DEFAULT_PUZZLE_RATING,
  deviation: DEFAULT_PUZZLE_DEVIATION,
  volatility: DEFAULT_VOLATILITY,
  ...overrides,
})

test.describe('puzzle glicko maths', () => {
  test('an equal puzzle is a coin flip', () => {
    expect(expectedScore(newPlayer(), { rating: 1500, deviation: 80 })).toBeCloseTo(0.5, 10)
  })

  test('expected score rises with the player rating and falls with the puzzle rating', () => {
    const strong = expectedScore(newPlayer({ rating: 2000 }), { rating: 1500, deviation: 80 })
    const level = expectedScore(newPlayer({ rating: 1500 }), { rating: 1500, deviation: 80 })
    const weak = expectedScore(newPlayer({ rating: 1000 }), { rating: 1500, deviation: 80 })

    expect(strong).toBeGreaterThan(level)
    expect(level).toBeGreaterThan(weak)
    // Symmetric around an equal puzzle, the property Elo shares.
    expect(strong + weak).toBeCloseTo(1, 6)
  })

  test('an uncertain puzzle is worth less information than a well-known one', () => {
    // The same puzzle rating, but a large deviation pulls the expected score
    // toward a coin flip. That is what stops a puzzle nobody has solved many
    // times from proving anything about the solver.
    const wellKnown = expectedScore(newPlayer({ rating: 2000 }), { rating: 1500, deviation: 50 })
    const uncertain = expectedScore(newPlayer({ rating: 2000 }), { rating: 1500, deviation: 350 })
    expect(uncertain).toBeLessThan(wellKnown)
    expect(uncertain).toBeGreaterThan(0.5)
  })

  test('solving raises the rating and failing lowers it, symmetrically', () => {
    const player = newPlayer()
    const puzzle = { rating: 1500, deviation: 80 }
    const won = applyPuzzleAttempt(player, puzzle, { solved: true })
    const lost = applyPuzzleAttempt(player, puzzle, { solved: false })

    expect(won.delta).toBeGreaterThan(0)
    expect(lost.delta).toBeLessThan(0)
    expect(won.delta).toBe(-lost.delta)
    expect(won.score).toBe(1)
    expect(lost.score).toBe(0)
  })

  test('an easy puzzle is worth nothing to solve and real points to miss', () => {
    // Chess.com's documented asymmetry: solving a puzzle far below your rating is
    // what you were expected to do, so it proves nothing and earns nothing, while
    // missing it costs real rating. This is the whole reason a puzzle rating is
    // worth tracking.
    const strong = newPlayer({ rating: 2000, deviation: 60 })
    expect(applyPuzzleAttempt(strong, { rating: 1000, deviation: 80 }, { solved: true }).delta).toBe(0)
    expect(applyPuzzleAttempt(strong, { rating: 1000, deviation: 80 }, { solved: false }).delta).toBeLessThan(-10)
  })

  test('a puzzle far above the solver is the mirror image', () => {
    // Solving something far out of reach is a genuine upset and is rewarded;
    // failing it is not punished, because nobody expected it. Glicko-2's known
    // asymmetry at the extremes, and the same one plain Elo has.
    const weak = newPlayer({ rating: 900, deviation: 60 })
    expect(applyPuzzleAttempt(weak, { rating: 2400, deviation: 80 }, { solved: true }).delta).toBeGreaterThan(10)
    expect(applyPuzzleAttempt(weak, { rating: 2400, deviation: 80 }, { solved: false }).delta).toBe(0)
  })

  test('solving a hard puzzle gains more than solving an easy one', () => {
    const player = newPlayer({ rating: 1500, deviation: 60 })
    const easy = applyPuzzleAttempt(player, { rating: 1400, deviation: 80 }, { solved: true })
    const hard = applyPuzzleAttempt(player, { rating: 2000, deviation: 80 }, { solved: true })
    expect(hard.delta).toBeGreaterThan(easy.delta)
  })

  test('a hint scores as a miss even when the puzzle is solved', () => {
    // Chess.com: "Using a Hint counts as a failed attempt, just like making an
    // incorrect move."
    const player = newPlayer({ rating: 1500, deviation: 60 })
    const withHint = applyPuzzleAttempt(player, { rating: 1500, deviation: 80 }, {
      solved: true,
      hintUsed: true,
    })
    const asMiss = applyPuzzleAttempt(player, { rating: 1500, deviation: 80 }, { solved: false })

    expect(withHint.score).toBe(0)
    expect(withHint.delta).toBe(asMiss.delta)
  })

  test('a single puzzle does not move the rating as far as a whole game would', () => {
    // The reason the initial deviation is 150 rather than Lichess's 350: one
    // puzzle is a thin sample, and a 100-point jump from one position reads as
    // broken. This bounds the first move.
    const first = applyPuzzleAttempt(newPlayer(), { rating: 2400, deviation: 80 }, { solved: false })
    expect(Math.abs(first.delta)).toBeLessThanOrEqual(80)
  })

  test('the deviation shrinks after every informative attempt and then settles', () => {
    let player = newPlayer()
    const puzzle = { rating: player.rating, deviation: 80 }
    for (let i = 0; i < 40; i += 1) {
      const update = applyPuzzleAttempt(player, puzzle, { solved: i % 2 === 0 })
      player = { rating: update.rating, deviation: update.deviation, volatility: update.volatility }
    }
    expect(player.deviation).toBeLessThan(DEFAULT_PUZZLE_DEVIATION)
    expect(isProvisional(player)).toBe(false)
  })

  test('beating the same puzzle every time is not a fixed point', () => {
    // Deliberate, not a bug: solving a 1800 puzzle 40 times in a row means the
    // solver is better than 1800, and the rating says so. What must not happen is
    // the rating running away or stalling, so this pins the shape of the climb
    // instead: large early moves that shrink to a few points a puzzle.
    let player = newPlayer()
    const deltas: number[] = []
    for (let i = 0; i < 40; i += 1) {
      const update = applyPuzzleAttempt(player, { rating: 1800, deviation: 80 }, { solved: true })
      deltas.push(update.delta)
      player = { rating: update.rating, deviation: update.deviation, volatility: update.volatility }
    }
    expect(deltas[0]).toBeGreaterThan(40)
    expect(deltas[39]).toBeLessThan(10)
    expect(player.rating).toBeGreaterThan(1800)
    // Monotonically decreasing moves: the rating is converging, not oscillating.
    for (let i = 1; i < deltas.length; i += 1) {
      expect(deltas[i]).toBeLessThanOrEqual(deltas[i - 1] + 1)
    }
  })

  test('an equal solver whose results match expectation holds their rating', () => {
    // The 50/50 case is the real fixed point: against puzzles of your own rating,
    // solving about half of them must not move you.
    let player = newPlayer()
    for (let i = 0; i < 60; i += 1) {
      const update = applyPuzzleAttempt(player, { rating: 1500, deviation: 80 }, { solved: i % 2 === 0 })
      player = { rating: update.rating, deviation: update.deviation, volatility: update.volatility }
    }
    expect(player.rating).toBeGreaterThanOrEqual(1490)
    expect(player.rating).toBeLessThanOrEqual(1510)
  })

  test('a rating cannot be pushed outside the catalogue', () => {
    let player = newPlayer({ rating: 2900, deviation: 200 })
    for (let i = 0; i < 60; i += 1) {
      const update = applyPuzzleAttempt(player, { rating: 610, deviation: 80 }, { solved: true })
      player = { rating: update.rating, deviation: update.deviation, volatility: update.volatility }
      expect(player.rating).toBeLessThanOrEqual(MAX_PUZZLE_RATING)
      expect(player.rating).toBeGreaterThanOrEqual(MIN_PUZZLE_RATING)
    }
  })

  test('an extreme rating gap does not produce Infinity or NaN', () => {
    // The logistic curve underflows to exactly 1 at this gap in double precision,
    // which would make the information term divide by zero.
    const update = applyPuzzleAttempt(
      newPlayer({ rating: 600, deviation: 50 }),
      { rating: 3000, deviation: 80 },
      { solved: false }
    )
    expect(Number.isFinite(update.rating)).toBe(true)
    expect(Number.isFinite(update.deviation)).toBe(true)
    expect(Number.isFinite(update.expected)).toBe(true)
    expect(Number.isFinite(update.volatility)).toBe(true)
  })

  test('time away widens the deviation, so a returning solver is measured again', () => {
    const player = newPlayer({ rating: 1500, deviation: 60 })
    const fresh = applyPuzzleAttempt(player, { rating: 1500, deviation: 80 }, { solved: true })
    const afterAYear = applyPuzzleAttempt(player, { rating: 1500, deviation: 80 }, {
      solved: true,
      elapsedMsSinceLastAttempt: 365 * 24 * 60 * 60 * 1000,
    })
    expect(afterAYear.deviation).toBeGreaterThan(fresh.deviation)
  })

  test('a new solver starts provisional and that clears as the rating settles', () => {
    expect(isProvisional(newPlayer())).toBe(true)
    expect(isProvisional(newPlayer({ deviation: 60 }))).toBe(false)
  })
})

test.describe('puzzle selection', () => {
  test('"all levels" serves a window around the player, not the whole catalogue', () => {
    const played = new Set<string>()
    const window = ratingWindow(1500)
    for (let i = 0; i < 30; i += 1) {
      const chosen = selectPuzzle({
        catalogue,
        playedIds: played,
        difficulty: 'all',
        rating: 1500,
        random: seededRandom(i),
      })
      expect(chosen.puzzle).not.toBeNull()
      expect(chosen.puzzle!.rating).toBeGreaterThanOrEqual(window.min)
      expect(chosen.puzzle!.rating).toBeLessThanOrEqual(window.max)
      played.add(chosen.puzzle!.id)
    }
  })

  test('a 2400 solver is served 2400-rated puzzles, never 900-rated ones', () => {
    const chosen = selectPuzzle({
      catalogue,
      playedIds: new Set(),
      difficulty: 'all',
      rating: 2400,
      random: seededRandom(3),
    })
    expect(chosen.puzzle!.rating).toBeGreaterThan(2200)
  })

  test('the window widens as the player moves away from the centre', () => {
    const centre = ratingWindow(1500)
    const high = ratingWindow(2400)
    const low = ratingWindow(700)
    const width = (w: { min: number; max: number }) => w.max - w.min
    expect(width(high)).toBeGreaterThan(width(centre))
    expect(width(low)).toBeGreaterThan(width(centre))
  })

  test('an explicit difficulty overrides the rating-relative window', () => {
    for (const difficulty of PUZZLE_DIFFICULTIES) {
      const chosen = selectPuzzle({
        catalogue,
        playedIds: new Set(),
        difficulty: difficulty.id,
        rating: 1500,
        random: seededRandom(7),
      })
      expect(chosen.puzzle!.rating).toBeGreaterThanOrEqual(difficulty.min)
      expect(chosen.puzzle!.rating).toBeLessThanOrEqual(difficulty.max)
    }
  })

  test('a played puzzle is never served again', () => {
    // Play everything in the window except one, and check the survivor is the one
    // that comes back.
    const window = ratingWindow(1500)
    const inWindow = catalogue.filter(
      (puzzle) => puzzle.rating >= window.min && puzzle.rating <= window.max
    )
    expect(inWindow.length).toBeGreaterThan(5)
    const survivor = inWindow[inWindow.length - 1]
    const played = new Set(inWindow.filter((puzzle) => puzzle.id !== survivor.id).map((p) => p.id))

    const chosen = selectPuzzle({
      catalogue,
      playedIds: played,
      difficulty: 'all',
      rating: 1500,
      random: seededRandom(11),
    })
    expect(chosen.puzzle!.id).toBe(survivor.id)
    expect(chosen.exhausted).toBe(false)
  })

  test('a window with nothing left in it widens rather than repeating', () => {
    const window = ratingWindow(1500)
    const inWindow = catalogue.filter(
      (puzzle) => puzzle.rating >= window.min && puzzle.rating <= window.max
    )
    // Everything the player's own band holds has been played.
    const played = new Set(inWindow.map((puzzle) => puzzle.id))

    const chosen = selectPuzzle({
      catalogue,
      playedIds: played,
      difficulty: 'all',
      rating: 1500,
      random: seededRandom(13),
    })
    // Something new, from a wider band around the same rating.
    expect(chosen.exhausted).toBe(false)
    expect(played.has(chosen.puzzle!.id)).toBe(false)
    expect(chosen.window.min).toBeLessThan(window.min)
    expect(chosen.window.max).toBeGreaterThan(window.max)
    // Still anchored to the player: it is a wider band, not the whole catalogue.
    expect(chosen.window.min).toBeGreaterThan(610)
    expect(chosen.window.max).toBeLessThan(2796)
  })

  test('with everything within reach played, a repeat is served and flagged', () => {
    // Played out to the widest band the search can reach, not merely the player's
    // own: that is the only state in which repeating is the right answer.
    const windows = wideningWindows(1500)
    const widest = windows[windows.length - 1]
    const inReach = catalogue.filter(
      (puzzle) => puzzle.rating >= widest.min && puzzle.rating <= widest.max
    )
    const played = new Set(inReach.map((puzzle) => puzzle.id))

    const chosen = selectPuzzle({
      catalogue,
      playedIds: played,
      difficulty: 'all',
      rating: 1500,
      random: seededRandom(13),
    })
    expect(chosen.puzzle).not.toBeNull()
    expect(chosen.exhausted).toBe(true)
    expect(chosen.available).toBe(inReach.length)
  })

  test('a repeat is not the puzzle already on the board', () => {
    const windows = wideningWindows(1500)
    const widest = windows[windows.length - 1]
    const inReach = catalogue.filter(
      (puzzle) => puzzle.rating >= widest.min && puzzle.rating <= widest.max
    )
    const played = new Set(inReach.map((puzzle) => puzzle.id))

    for (const onBoard of inReach.slice(0, 25)) {
      const chosen = selectPuzzle({
        catalogue,
        playedIds: played,
        difficulty: 'all',
        rating: 1500,
        avoidIds: new Set([onBoard.id]),
        random: seededRandom(21),
      })
      expect(chosen.exhausted).toBe(true)
      expect(chosen.puzzle!.id).not.toBe(onBoard.id)
    }
  })

  test('an explicit difficulty repeats inside its own band rather than widening', () => {
    // "easy" was asked for by name, so running out of easy puzzles is answered
    // with another easy one and not with something outside the band.
    const easy = PUZZLE_DIFFICULTIES.find((entry) => entry.id === 'easy')!
    const inBand = catalogue.filter((puzzle) => puzzle.rating >= easy.min && puzzle.rating <= easy.max)
    const played = new Set(inBand.map((puzzle) => puzzle.id))

    const chosen = selectPuzzle({
      catalogue,
      playedIds: played,
      difficulty: 'easy',
      rating: 1500,
      random: seededRandom(17),
    })
    expect(chosen.exhausted).toBe(true)
    expect(chosen.puzzle!.rating).toBeGreaterThanOrEqual(easy.min)
    expect(chosen.puzzle!.rating).toBeLessThanOrEqual(easy.max)
  })

  test('two players of the same rating are not served identical puzzles', () => {
    const first: string[] = []
    const second: string[] = []
    const played = new Set<string>()
    for (let i = 0; i < 12; i += 1) {
      const a = selectPuzzle({
        catalogue,
        playedIds: played,
        difficulty: 'all',
        rating: 1500,
        random: seededRandom(1000 + i),
      })
      const b = selectPuzzle({
        catalogue,
        playedIds: played,
        difficulty: 'all',
        rating: 1500,
        random: seededRandom(2000 + i),
      })
      first.push(a.puzzle!.id)
      second.push(b.puzzle!.id)
      played.add(a.puzzle!.id)
      played.add(b.puzzle!.id)
    }
    expect(first).not.toEqual(second)
  })

  test('the served puzzle is at or near the player rating, not merely inside the window', () => {
    const chosen = selectPuzzle({
      catalogue,
      playedIds: new Set(),
      difficulty: 'all',
      rating: 1750,
      random: seededRandom(5),
    })
    expect(Math.abs(chosen.puzzle!.rating - 1750)).toBeLessThanOrEqual(60)
  })

  test('an empty scope reports nothing rather than falling back to the whole catalogue', () => {
    // A player rated far above anything in the catalogue must be told so, rather
    // than silently handed a 610-rated puzzle that proves nothing.
    const chosen = selectPuzzle({
      catalogue,
      playedIds: new Set(),
      difficulty: 'all',
      rating: 5000,
      random: seededRandom(1),
    })
    expect(chosen.puzzle).toBeNull()
    expect(chosen.available).toBe(0)
    expect(chosen.exhausted).toBe(false)
  })
})
