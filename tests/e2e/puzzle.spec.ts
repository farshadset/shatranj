import { test, expect, type Page } from '@playwright/test'
import { Chess } from 'chess.js'
import puzzlesDatabase from '@/data/puzzles.json'

interface Puzzle {
  id: string
  fen: string
  moves: string[]
  rating: number
  solverColor: 'w' | 'b'
  themes: string[]
  gameUrl: string
}

const puzzles = puzzlesDatabase.puzzles as Puzzle[]

/**
 * Lichess stores the puzzle position *before* the opponent's move, and the UCI
 * line starts with that opponent move. The solver therefore faces the position
 * after moves[0], and their own moves are the odd-indexed entries.
 */
const positionSolverFaces = (puzzle: Puzzle, solverMovesAlreadyPlayed = 0): Chess => {
  const chess = new Chess(puzzle.fen)
  chess.move(puzzle.moves[0])
  for (let i = 1; i <= solverMovesAlreadyPlayed * 2; i += 1) {
    chess.move(puzzle.moves[i])
  }
  return chess
}

const solverMovesOf = (puzzle: Puzzle): string[] =>
  puzzle.moves.filter((_, index) => index % 2 === 1)

const openPuzzleTab = async (page: Page) => {
  await page.goto('/')
  await page.getByTestId('footer-tab-puzzle').click()
  await expect(page.getByTestId('puzzle-content')).toBeVisible()
  await expect(page.getByTestId('puzzle-rating')).toBeVisible()
}

/**
 * The home shell is dir="rtl", which reverses ChessBoard's CSS grid columns.
 * Without an explicit isolation the board renders files a..h over ranks 1..8,
 * i.e. transposed. Check the visually top-left square instead of trusting props.
 */
const boardTopLeftSquare = async (page: Page): Promise<string> => {
  const squares = await page.$$eval('[data-testid^="chess-square-"]', (nodes) =>
    nodes.map((node) => ({
      square: node.getAttribute('data-testid')!.replace('chess-square-', ''),
      x: Math.round(node.getBoundingClientRect().x),
      y: Math.round(node.getBoundingClientRect().y),
    }))
  )
  squares.sort((a, b) => a.y - b.y || a.x - b.x)
  return squares[0].square
}

/** Piece placement as actually rendered, keyed by square. */
const readPieceMap = async (page: Page): Promise<Record<string, string>> =>
  page.$$eval('[data-testid^="chess-square-"]', (nodes) => {
    const map: Record<string, string> = {}
    for (const node of nodes) {
      const img = node.querySelector('img')
      if (!img) continue
      const match = img.getAttribute('src')!.match(/cburnett\/([wb])([PNBRQK])\.svg/)
      if (!match) continue
      const square = node.getAttribute('data-testid')!.replace('chess-square-', '')
      map[square] = `${match[1]}${match[2].toLowerCase()}`
    }
    return map
  })

/** Piece placement a FEN describes, keyed by square. */
const expectedPieceMap = (fen: string): Record<string, string> => {
  const map: Record<string, string> = {}
  const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
  new Chess(fen).board().forEach((row, rankIdx) => {
    row.forEach((piece, fileIdx) => {
      if (!piece) return
      map[`${files[fileIdx]}${8 - rankIdx}`] = `${piece.color}${piece.type}`
    })
  })
  return map
}

test.describe('puzzle tab', () => {
  test('renders the first Lichess puzzle with its rating and themes', async ({ page }) => {
    await openPuzzleTab(page)

    const first = puzzles[0]
    await expect(page.getByTestId('puzzle-rating')).toHaveText(`امتیاز ${first.rating}`)

    // The board must be oriented for whoever has to solve it.
    const topLeft = await boardTopLeftSquare(page)
    expect(topLeft).toBe(first.solverColor === 'w' ? 'a8' : 'h1')

    await expect(page.locator('[data-testid^="puzzle-theme-"]').first()).toBeVisible()
    await expect(page.getByTestId('puzzle-solved-count')).toHaveText('0')
  })

  test('rejects a wrong move and accepts the solution, counting the solve', async ({ page }) => {
    await openPuzzleTab(page)

    const puzzle = puzzles[0]
    const chess = positionSolverFaces(puzzle)
    const expectedUci = solverMovesOf(puzzle)[0]
    const expected = chess
      .moves({ verbose: true })
      .find((move) => `${move.from}${move.to}${move.promotion ?? ''}` === expectedUci)

    expect(expected, `puzzle ${puzzle.id} must expose ${expectedUci}`).toBeTruthy()
    expect(expected!.color).toBe(puzzle.solverColor)

    const wrong = chess
      .moves({ verbose: true })
      .find((move) => `${move.from}${move.to}${move.promotion ?? ''}` !== expectedUci)

    if (wrong) {
      await page.getByTestId(`chess-square-${wrong.from}`).click()
      await page.getByTestId(`chess-square-${wrong.to}`).click()
      await expect(page.getByTestId('puzzle-feedback')).toContainText('اشتباه')
      await expect(page.getByTestId('puzzle-streak')).toHaveText('0')

      // A failed attempt must not consume the puzzle.
      await page.getByTestId('puzzle-next').click()
      await expect(page.getByTestId('puzzle-feedback')).toHaveCount(0)
    }

    // Solve a fresh puzzle end to end, waiting out the opponent auto-reply.
    const target = puzzles[1]
    const line = solverMovesOf(target)

    for (let step = 0; step < line.length; step += 1) {
      const position = positionSolverFaces(target, step)
      const uci = line[step]
      const move = position
        .moves({ verbose: true })
        .find((candidate) => `${candidate.from}${candidate.to}${candidate.promotion ?? ''}` === uci)
      expect(move, `step ${step} of puzzle ${target.id} must be legal`).toBeTruthy()

      await page.getByTestId(`chess-square-${move!.from}`).click()
      if (move!.promotion) {
        await page.getByTestId(`puzzle-promotion-${move!.promotion}`).click()
      } else {
        await page.getByTestId(`chess-square-${move!.to}`).click()
      }

      if (step === 0) {
        await expect(page.getByTestId('puzzle-feedback')).toContainText('درست')
      }
      // Let the scripted opponent reply land before the next solver move.
      await page.waitForTimeout(800)
    }

    await expect(page.getByTestId('puzzle-feedback')).toContainText('حل کردید')
    await expect(page.getByTestId('puzzle-solved-count')).toHaveText('1')
    await expect(page.getByTestId('puzzle-streak')).toHaveText('1')
    await expect(page.getByTestId('puzzle-next')).toHaveText('پازل بعدی')
    await expect(page.getByTestId('chess-square-a1')).toBeDisabled()
  })

  test('a wrong move snaps the board back, flashes red, and allows a retry', async ({ page }) => {
    await openPuzzleTab(page)

    const puzzle = puzzles[0]
    const startPosition = positionSolverFaces(puzzle)
    const startFen = startPosition.fen()

    const wrong = startPosition
      .moves({ verbose: true })
      .find((move) => `${move.from}${move.to}${move.promotion ?? ''}` !== solverMovesOf(puzzle)[0])
    expect(wrong, 'puzzle must offer at least one plausible wrong move').toBeTruthy()

    await page.getByTestId(`chess-square-${wrong!.from}`).click()
    await page.getByTestId(`chess-square-${wrong!.to}`).click()

    // Message shown, styled as an error.
    await expect(page.getByTestId('puzzle-feedback')).toHaveAttribute('data-tone', 'error')
    await expect(page.getByTestId('puzzle-feedback')).toContainText('اشتباه بود')

    // Both squares of the rejected attempt flash red.
    await expect(page.getByTestId(`chess-square-${wrong!.from}`)).toHaveClass(/bg-\[#e05561\]/)
    await expect(page.getByTestId(`chess-square-${wrong!.to}`)).toHaveClass(/bg-\[#e05561\]/)

    // The board must never have advanced.
    const pieceMap = await readPieceMap(page)
    expect(pieceMap).toEqual(expectedPieceMap(startFen))

    // Still playable: the mistake is not fatal and the streak is untouched.
    await expect(page.getByTestId('chess-square-a1')).toBeEnabled()
    await expect(page.getByTestId('puzzle-solved-count')).toHaveText('0')
    await expect(page.getByTestId('puzzle-streak')).toHaveText('0')
    await expect(page.getByTestId('puzzle-mistakes')).toContainText('1')

    // The retry succeeds: this also proves the rejected move did not corrupt the
    // position the legal-move generator reads from.
    await page.waitForTimeout(1000) // let the red flash expire
    const expectedUci = solverMovesOf(puzzle)[0]
    const right = startPosition
      .moves({ verbose: true })
      .find((move) => `${move.from}${move.to}${move.promotion ?? ''}` === expectedUci)!
    await page.getByTestId(`chess-square-${right.from}`).click()
    await page.getByTestId(`chess-square-${right.to}`).click()
    await expect(page.getByTestId('puzzle-feedback')).toContainText('درست')
  })

  test('hint highlights the piece that must move without solving the puzzle', async ({ page }) => {
    await openPuzzleTab(page)

    const puzzle = puzzles[0]
    const expectedFrom = solverMovesOf(puzzle)[0].slice(0, 2)

    await page.getByTestId('puzzle-hint').click()
    await expect(page.getByTestId('puzzle-feedback')).toContainText('مشخص شد')
    await expect(page.getByTestId(`chess-square-${expectedFrom}`)).toHaveClass(/ring-2/)
    await expect(page.getByTestId('puzzle-solved-count')).toHaveText('0')
  })

  test('difficulty filter changes the rating range of served puzzles', async ({ page }) => {
    await openPuzzleTab(page)

    await page.getByTestId('puzzle-difficulty').selectOption('easy')
    await expect(page.getByTestId('puzzle-rating')).toContainText('امتیاز')
    const easyRating = Number((await page.getByTestId('puzzle-rating').textContent())!.replace(/\D/g, ''))
    expect(easyRating).toBeLessThan(1200)

    await page.getByTestId('puzzle-difficulty').selectOption('expert')
    await page.waitForTimeout(300)
    const hardRating = Number((await page.getByTestId('puzzle-rating').textContent())!.replace(/\D/g, ''))
    expect(hardRating).toBeGreaterThanOrEqual(2400)
  })

  test('skip moves to another puzzle and keeps the streak at zero', async ({ page }) => {
    await openPuzzleTab(page)

    // Ratings repeat across the pool, so assert on the puzzle identity instead.
    await expect(page.getByTestId('puzzle-id')).toHaveText(puzzles[0].id)
    await page.getByTestId('puzzle-next').click()
    await expect(page.getByTestId('puzzle-id')).toHaveText(puzzles[1].id)
    await expect(page.getByTestId('puzzle-solved-count')).toHaveText('0')
    await expect(page.getByTestId('puzzle-streak')).toHaveText('0')
  })
})
