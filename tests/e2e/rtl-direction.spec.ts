import { test, expect, type Page } from '@playwright/test'
import puzzlesDatabase from '@/data/puzzles.json'

/**
 * The interface is Persian, so the document is RTL. That is not a cosmetic
 * setting: an RTL ancestor reverses the column order of any CSS grid, and
 * ChessBoard is a grid, so a document-level `dir` silently transposes every
 * board unless the component pins itself to LTR. These tests lock both halves
 * down, because the board bug is invisible to text assertions and to a passing
 * click test that still finds its squares.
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

test.describe('rtl direction', () => {
  test('the document itself is RTL so Persian text aligns right', async ({ page }) => {
    for (const path of ['/', '/offline', '/personal']) {
      await page.goto(path)
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
      await expect(page.locator('html')).toHaveAttribute('lang', 'fa')
      expect(await page.evaluate(() => getComputedStyle(document.body).direction)).toBe('rtl')
    }
  })

  test('the chess board stays correctly oriented under an RTL document', async ({ page }) => {
    // These pages show the board from white's side, so the visually top-left
    // square must be a8. An RTL ancestor without the LTR pin renders h1 instead.
    await page.goto('/offline')
    await page.getByTestId('chess-square-a1').waitFor()
    expect(await boardTopLeftSquare(page)).toBe('a8')

    await page.goto('/personal')
    await page.getByTestId('chess-square-a1').waitFor()
    expect(await boardTopLeftSquare(page)).toBe('a8')
  })

  test('the puzzle board follows the solver colour despite RTL', async ({ page }) => {
    await page.goto('/')
    await page.getByTestId('footer-tab-puzzle').click()
    await expect(page.getByTestId('puzzle-content')).toBeVisible()

    const first = puzzlesDatabase.puzzles[0]
    // The board is oriented for whoever has to solve the puzzle, so it flips to
    // black's view when the solver is black - in both directions.
    const expectedTopLeft = first.solverColor === 'w' ? 'a8' : 'h1'
    expect(await boardTopLeftSquare(page)).toBe(expectedTopLeft)
  })

  test('algebraic notation is not reordered by bidi resolution', async ({ page }) => {
    await page.goto('/offline')
    await page.getByTestId('chess-square-e2').click()
    await page.getByTestId('chess-square-e4').click()

    const moveList = page.getByTestId('move-list')
    await expect(moveList).toBeVisible()
    // A square such as "e4" must render in file-then-rank order. Inside an RTL
    // run the trailing rank digit can otherwise be pulled to the other side.
    await expect(moveList).toContainText('e4')
    const rendered = await moveList.innerText()
    expect(rendered).not.toMatch(/4e/)
  })
})
