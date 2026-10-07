import { test, expect } from '@playwright/test'
import { applyRatedGame, type PlayerRating } from '@/lib/chess/elo'

// Mirrors the arithmetic in deployment/elo-ratings.sql, expression for
// expression. The database recomputes the rating rather than receiving a number
// from the service, so these two implementations must agree exactly; a silent
// divergence would show up as a rating that differs from the one the UI showed.
const sqlK = (rating: number, games: number): number =>
  games < 30 ? 40 : rating >= 2400 ? 10 : 20

const sqlFloorHalf = (value: number): number =>
  value >= 0 ? Math.floor(value + 0.5) : -Math.floor(-value + 0.5)

function sqlRatedResult(
  white: PlayerRating,
  black: PlayerRating,
  result: 'white' | 'black' | 'draw'
) {
  const whiteScore = result === 'white' ? 1 : result === 'draw' ? 0.5 : 0
  const blackScore = result === 'draw' ? 0.5 : result === 'white' ? 0 : 1
  // 1 / (1 + power(10, ((opponent - self) / 400)))
  const whiteE = 1 / (1 + 10 ** ((black.rating - white.rating) / 400))
  const blackE = 1 - whiteE
  const whiteDelta = sqlFloorHalf(sqlK(white.rating, white.gamesPlayed) * (whiteScore - whiteE))
  const blackDelta = sqlFloorHalf(sqlK(black.rating, black.gamesPlayed) * (blackScore - blackE))
  return {
    white: { rating: Math.max(1, white.rating + whiteDelta), delta: whiteDelta },
    black: { rating: Math.max(1, black.rating + blackDelta), delta: blackDelta },
  }
}

// A deterministic generator so a failure is reproducible.
function makeRandom(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

test.describe('sql and typescript elo agree', () => {
  test('10,000 randomised games produce identical ratings and deltas', () => {
    const random = makeRandom(0xe10)
    const mismatches: string[] = []

    for (let i = 0; i < 10_000; i++) {
      const white = {
        rating: Math.floor(random() * 2800) + 100,
        gamesPlayed: Math.floor(random() * 400),
      }
      const black = {
        rating: Math.floor(random() * 2800) + 100,
        gamesPlayed: Math.floor(random() * 400),
      }
      const result = (['white', 'black', 'draw'] as const)[Math.floor(random() * 3)]

      const ts = applyRatedGame({ white, black, result })
      const sql = sqlRatedResult(white, black, result)

      if (
        ts.white.delta !== sql.white.delta ||
        ts.black.delta !== sql.black.delta ||
        ts.white.rating !== sql.white.rating ||
        ts.black.rating !== sql.black.rating
      ) {
        mismatches.push(
          `case ${i}: white ${JSON.stringify(white)} black ${JSON.stringify(black)} ` +
            `result ${result} -> ts ${ts.white.delta}/${ts.black.delta} sql ${sql.white.delta}/${sql.black.delta}`
        )
        if (mismatches.length > 3) break
      }
    }

    expect(mismatches).toEqual([])
  })

  test('exact boundary ratings that straddle the K thresholds still agree', () => {
    const cases: Array<[PlayerRating, PlayerRating]> = [
      [{ rating: 2399, gamesPlayed: 30 }, { rating: 2400, gamesPlayed: 30 }],
      [{ rating: 2400, gamesPlayed: 29 }, { rating: 1200, gamesPlayed: 30 }],
      [{ rating: 1200, gamesPlayed: 29 }, { rating: 1201, gamesPlayed: 30 }],
      [{ rating: 1, gamesPlayed: 0 }, { rating: 2800, gamesPlayed: 500 }],
      [{ rating: 1500, gamesPlayed: 30 }, { rating: 1501, gamesPlayed: 30 }],
    ]
    for (const [white, black] of cases) {
      for (const result of ['white', 'black', 'draw'] as const) {
        const ts = applyRatedGame({ white, black, result })
        const sql = sqlRatedResult(white, black, result)
        expect(`${white.rating}/${black.rating}/${result} w:${ts.white.delta} b:${ts.black.delta}`).toBe(
          `${white.rating}/${black.rating}/${result} w:${sql.white.delta} b:${sql.black.delta}`
        )
      }
    }
  })
})
