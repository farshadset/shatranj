import { test, expect } from '@playwright/test'
import { applyPuzzleAttempt, DEFAULT_VOLATILITY, type PuzzlePlayer } from '@/lib/chess/puzzle-glicko'

/**
 * The TypeScript Glicko-2 in src/lib/chess/puzzle-glicko.ts and the SQL in
 * deployment/puzzle-ratings.sql compute the same number. They have to: the
 * database recomputes the rating rather than accepting one, so if the two halves
 * of the arithmetic disagreed a player would see a number in the UI that the
 * stored rating did not match.
 *
 * This mirrors tests/e2e/elo-sql-parity.spec.ts, which proves the same thing for
 * the online Elo. That spec is the precedent: express the SQL arithmetic here in
 * TypeScript, expression for expression, and assert the two agree. The SQL
 * version lives in public.puzzle_glicko_update.
 */

const SCALE = 173.7178
const TAU = 0.75

/** public.puzzle_glicko_f: the function the volatility iteration converges on. */
const sqlF = (x: number, delta: number, phi: number, a: number, v: number): number =>
  (Math.exp(x) * (delta * delta - phi * phi - v - Math.exp(x))) /
    (2 * (phi * phi + v + Math.exp(x)) ** 2) -
  (x - a) / (TAU * TAU)

/** Glickman's step 5, transcribed from the while loop in the SQL. */
function sqlSolveVolatility(delta: number, phi: number, sigma: number, v: number): number {
  const a = Math.log(sigma * sigma)
  let bigA = a
  let bigB: number
  if (delta * delta > phi * phi + v) {
    bigB = Math.log(delta * delta - phi * phi - v)
  } else {
    let k = 1
    bigB = a - k * Math.abs(TAU)
    while (sqlF(bigB, delta, phi, a, v) < 0) {
      k += 1
      bigB = a - k * Math.abs(TAU)
    }
  }

  let fA = sqlF(bigA, delta, phi, a, v)
  let fB = sqlF(bigB, delta, phi, a, v)
  while (Math.abs(bigA - bigB) > 1e-6) {
    const c = bigA + ((bigA - bigB) * fA) / (fB - fA)
    const fC = sqlF(c, delta, phi, a, v)
    if (fC * fB < 0) {
      bigA = bigB
      fA = fB
    } else {
      fA = fA / 2
    }
    bigB = c
    fB = fC
  }
  return Math.exp(bigA / 2)
}

interface SqlResult {
  rating: number
  deviation: number
  volatility: number
  expected: number
}

/** public.puzzle_glicko_update, transcribed expression for expression. */
function sqlGlickoUpdate(
  player: PuzzlePlayer,
  puzzle: { rating: number; deviation: number },
  score: 0 | 1,
  idlePeriods: number
): SqlResult {
  const mu = (player.rating - 1500) / SCALE
  const phi = Math.max(player.deviation, 1) / SCALE
  const muJ = (puzzle.rating - 1500) / SCALE
  const phiJ = Math.max(puzzle.deviation, 1) / SCALE

  const g = 1 / Math.sqrt(1 + (3 * phiJ * phiJ) / Math.PI ** 2)
  let e = 1 / (1 + Math.exp(-g * (mu - muJ)))
  e = Math.min(1 - 1e-9, Math.max(1e-9, e))

  const v = 1 / (g * g * e * (1 - e))
  const delta = v * g * (score - e)

  const sigma = Math.min(0.1, Math.max(0.01, sqlSolveVolatility(delta, phi, player.volatility, v)))

  const phiStar = Math.sqrt(phi * phi + sigma * sigma * (1 + Math.max(idlePeriods, 0)))
  const phiNew = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v)
  const muNew = mu + phiNew * phiNew * g * (score - e)

  return {
    rating: Math.max(600, Math.min(3000, Math.round(1500 + SCALE * muNew))),
    deviation: Math.min(350, Math.max(50, Math.round(SCALE * phiNew))),
    volatility: sigma,
    expected: e,
  }
}

/** A deterministic generator, so a failure is reproducible. */
function makeRandom(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

const at = (rating: number, deviation: number, volatility = DEFAULT_VOLATILITY): PuzzlePlayer => ({
  rating,
  deviation,
  volatility,
})

test.describe('sql and typescript puzzle glicko agree', () => {
  test('20,000 randomised attempts produce identical ratings and deviations', () => {
    const random = makeRandom(0x9c1e)
    const mismatches: string[] = []

    for (let i = 0; i < 20_000; i += 1) {
      const player = at(
        Math.floor(random() * 2400) + 600,
        Math.floor(random() * 300) + 50,
        // Draw from the range the volatility is actually allowed to occupy.
        0.01 + random() * 0.09
      )
      const puzzle = {
        rating: Math.floor(random() * 2200) + 600,
        deviation: Math.floor(random() * 330) + 20,
      }
      const score = (random() < 0.5 ? 0 : 1) as 0 | 1
      const idlePeriods = random() < 0.5 ? 0 : random() * 30

      const ts = applyPuzzleAttempt(player, puzzle, {
        solved: score === 1,
        elapsedMsSinceLastAttempt: (idlePeriods / 0.21436) * 24 * 60 * 60 * 1000,
      })
      const sql = sqlGlickoUpdate(player, puzzle, score, idlePeriods)

      if (ts.rating !== sql.rating || ts.deviation !== sql.deviation) {
        mismatches.push(
          `case ${i}: player ${JSON.stringify(player)} puzzle ${JSON.stringify(puzzle)} ` +
            `score ${score} idle ${idlePeriods} -> ts ${ts.rating}/${ts.deviation} sql ${sql.rating}/${sql.deviation}`
        )
        if (mismatches.length > 3) break
      }
    }

    expect(mismatches).toEqual([])
  })

  test('the expected score and volatility agree to the precision they are stored at', () => {
    const random = makeRandom(0x5a7e)
    for (let i = 0; i < 2_000; i += 1) {
      const player = at(Math.floor(random() * 2400) + 600, Math.floor(random() * 300) + 50)
      const puzzle = {
        rating: Math.floor(random() * 2200) + 600,
        deviation: Math.floor(random() * 330) + 20,
      }
      const score = (random() < 0.5 ? 0 : 1) as 0 | 1
      const ts = applyPuzzleAttempt(player, puzzle, { solved: score === 1 })
      const sql = sqlGlickoUpdate(player, puzzle, score, 0)

      expect(ts.expected).toBeCloseTo(sql.expected, 12)
      // Volatility goes through the same iteration on both sides, so it is
      // compared loosely: the JSON round trip stores 6 decimals.
      expect(ts.volatility).toBeCloseTo(sql.volatility, 10)
    }
  })

  test('states on the boundaries of both volatility branches still agree', () => {
    // delta^2 > phi^2 + v takes a different starting bracket in step 5 from its
    // negation. A random sample hits the common branch far more often, so these
    // are pinned explicitly: a bracket bug would hide in the noise otherwise.
    const cases: Array<[PuzzlePlayer, { rating: number; deviation: number }, 0 | 1]> = [
      [at(1500, 50), { rating: 1500, deviation: 20 }, 1],
      [at(1500, 50), { rating: 1500, deviation: 20 }, 0],
      [at(1500, 350), { rating: 1500, deviation: 400 }, 1],
      [at(1500, 350), { rating: 1500, deviation: 400 }, 0],
      [at(600, 350, 0.1), { rating: 3200, deviation: 400 }, 1],
      [at(600, 350, 0.1), { rating: 3200, deviation: 400 }, 0],
      [at(3000, 50, 0.01), { rating: 600, deviation: 20 }, 1],
      [at(3000, 50, 0.01), { rating: 600, deviation: 20 }, 0],
      // A provisional puzzle (wide deviation) pulling the expected score toward a
      // coin flip, which drives v toward its peak.
      [at(1500, 200), { rating: 1500, deviation: 400 }, 1],
      [at(1500, 200), { rating: 1500, deviation: 400 }, 0],
    ]
    for (const [player, puzzle, score] of cases) {
      const ts = applyPuzzleAttempt(player, puzzle, { solved: score === 1 })
      const sql = sqlGlickoUpdate(player, puzzle, score, 0)
      // The label names the case on both sides, so a failure reports which state
      // diverged rather than just two numbers.
      expect(
        `${player.rating}/${player.deviation} vs ${puzzle.rating}/${puzzle.deviation} score ${score} -> ` +
          `${ts.rating}/${ts.deviation}`
      ).toBe(
        `${player.rating}/${player.deviation} vs ${puzzle.rating}/${puzzle.deviation} score ${score} -> ` +
          `${sql.rating}/${sql.deviation}`
      )
    }
  })

  test('a rating held over a session moves the same in both implementations', () => {
    // The single-attempt case agreeing is necessary but not sufficient: the
    // deviation feeds back into the next attempt, so a small difference would
    // compound. This walks a whole session.
    let tsPlayer = at(1500, 150)
    let sqlPlayer = at(1500, 150)
    const random = makeRandom(0x5e55)

    for (let i = 0; i < 200; i += 1) {
      const puzzle = {
        rating: Math.floor(random() * 1600) + 900,
        deviation: Math.floor(random() * 60) + 69,
      }
      const solved = random() < 0.5
      const idlePeriods = random() < 0.2 ? random() * 5 : 0

      const ts = applyPuzzleAttempt(tsPlayer, puzzle, {
        solved,
        elapsedMsSinceLastAttempt: (idlePeriods / 0.21436) * 24 * 60 * 60 * 1000,
      })
      const sql = sqlGlickoUpdate(sqlPlayer, puzzle, solved ? 1 : 0, idlePeriods)

      expect(`attempt ${i} -> ${ts.rating}/${ts.deviation}`).toBe(
        `attempt ${i} -> ${sql.rating}/${sql.deviation}`
      )
      tsPlayer = { rating: ts.rating, deviation: ts.deviation, volatility: ts.volatility }
      sqlPlayer = {
        rating: sql.rating,
        deviation: sql.deviation,
        volatility: sql.volatility,
      }
    }
  })
})
