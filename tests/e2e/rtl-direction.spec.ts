import { test, expect, type Page } from '@playwright/test'
import puzzlesDatabase from '@/data/puzzles.json'
import { adminPassword, signInAsAdmin } from './helpers/admin'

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
    // Two routes to the puzzle tab exist and which is on screen depends on the
    // viewport: the sidebar at desktop width, the footer row below it. Polled
    // rather than picked once, because the layout hook renders the footer first
    // and switches a paint later.
    const sidebar = page.getByTestId('sidebar-item-puzzle')
    const footer = page.getByTestId('footer-tab-puzzle')
    await expect
      .poll(
        async () =>
          (await sidebar.isVisible().catch(() => false)) ||
          (await footer.isVisible().catch(() => false)),
        { timeout: 15_000 }
      )
      .toBe(true)
    await (await sidebar.isVisible() ? sidebar : footer).click()
    await expect(page.getByTestId('puzzle-content')).toBeVisible()

    // Read the id off the board rather than assuming puzzlesDatabase[0]: the tab
    // now serves puzzles at the player's rating and never repeats, so which
    // catalogue entry is on screen is decided at runtime.
    const id = (await page.getByTestId('puzzle-id').textContent())!.trim()
    const shown = (puzzlesDatabase.puzzles as { id: string; solverColor: 'w' | 'b' }[]).find(
      (puzzle) => puzzle.id === id
    )
    expect(shown, `the catalogue must contain the served puzzle ${id}`).toBeTruthy()

    // The board is oriented for whoever has to solve the puzzle, so it flips to
    // black's view when the solver is black - in both directions.
    const expectedTopLeft = shown!.solverColor === 'w' ? 'a8' : 'h1'
    expect(await boardTopLeftSquare(page)).toBe(expectedTopLeft)
  })

  test('every page outside the home one carries the rail', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })

    // The news page is the administrator's, so it is signed into before it is visited.
    // Without this the page under test is /admin — which carries no rail — and the
    // assertion below would pass or fail for a reason that has nothing to do with the
    // rail.
    await signInAsAdmin(page)

    // The news page went without it, so a reader who came to it from the rail lost
    // the one control every other page offers: a way back that costs nothing.
    for (const path of ['/news', '/bot', '/learn']) {
      await page.goto(path)
      await expect(page.getByTestId('home-sidebar')).toBeVisible()
    }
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
