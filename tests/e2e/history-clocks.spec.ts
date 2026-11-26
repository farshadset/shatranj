import { expect, test } from '@playwright/test'

import { parsePgn, readClockMs } from '../../src/lib/history/game-loader'

const PGN_WITH_CLOCKS = `[Event "rated bullet game"]
[Site "https://lichess.org/game/test"]
[White "white"]
[Black "black"]
[Result "1-0"]
[TimeControl "60+0"]

1. c4 { [%clk 0:01:00] } 1... g6 { [%clk 0:00:59.5] } 2. e4 { [%clk 0:00:58] } 1-0`

const PGN_WITHOUT_CLOCKS = `[Event "rated bullet game"]
[Site "https://lichess.org/game/test"]
[White "white"]
[Black "black"]
[Result "1-0"]

1. c4 g6 2. e4 1-0`

test.describe('provider game clocks', () => {
  test('keeps the clock each move left behind', () => {
    const { moves } = parsePgn(PGN_WITH_CLOCKS, 'test')

    expect(moves).toEqual([
      { san: 'c4', whiteTimeMs: 60_000, blackTimeMs: null },
      { san: 'g6', whiteTimeMs: null, blackTimeMs: 59_500 },
      { san: 'e4', whiteTimeMs: 58_000, blackTimeMs: null },
    ])
  })

  test('leaves the clocks empty when a PGN has no clock comments', () => {
    const { moves } = parsePgn(PGN_WITHOUT_CLOCKS, 'test')

    expect(moves.every((move) => move.whiteTimeMs === null && move.blackTimeMs === null)).toBe(
      true
    )
  })

  test('reads hours, minutes, seconds and fractions', () => {
    expect(readClockMs(' [%clk 1:02:03.4] ')).toBe(3_723_400)
    expect(readClockMs(' no clock here ')).toBeNull()
  })
})

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

test.describe('provider game viewer clocks', () => {
  test('shows the clock each move left beside the seat, and the time control before the first move', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem('chess-profile-name', 'alice')
    })
    await page.route('**/api/history/game**', (route) =>
      route.fulfill({
        json: {
          game: {
            startFen: START_FEN,
            moves: [
              { san: 'e4', whiteTimeMs: 59_000, blackTimeMs: null },
              { san: 'e5', whiteTimeMs: null, blackTimeMs: 58_000 },
              { san: 'Nf3', whiteTimeMs: 57_000, blackTimeMs: null },
            ],
            termination: 'checkmate',
            header: {
              event: null,
              site: null,
              date: null,
              white: 'alice',
              black: 'bob',
              whiteElo: null,
              blackElo: null,
              result: '1-0',
              timeControl: '60+0',
              eco: null,
              opening: null,
              termination: null,
            },
            externalUrl: null,
          },
        },
      })
    )

    await page.goto('/game/lichess/test')

    await expect(page.getByTestId('game-viewer')).toBeVisible()
    await expect(page.getByTestId('own-clock')).toHaveText('57.00')
    await expect(page.getByTestId('opponent-clock')).toHaveText('58.00')

    await page.getByTestId('game-first').click()
    await expect(page.getByTestId('own-clock')).toHaveText('01:00')
    await expect(page.getByTestId('opponent-clock')).toHaveText('01:00')

    await page.getByTestId('game-next').click()
    await expect(page.getByTestId('own-clock')).toHaveText('59.00')
    await expect(page.getByTestId('opponent-clock')).toHaveText('01:00')

    await page.getByTestId('game-next').click()
    await expect(page.getByTestId('own-clock')).toHaveText('59.00')
    await expect(page.getByTestId('opponent-clock')).toHaveText('58.00')
  })
})
