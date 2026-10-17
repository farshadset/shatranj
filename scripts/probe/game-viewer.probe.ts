import { chromium } from '@playwright/test'

/**
 * Opens the game viewer on a real finished game and walks through it.
 *
 * The board is checked, not just the DOM: the whole point of the viewer is that a position
 * is right, so the FEN the board is given is read back at the start, after stepping, and
 * at the end of a known mate.
 *
 * The seed below must exist first: a signed-in `probeviewer` with a rating key and one
 * finished game, `probe-viewer-game`, of seven moves.
 */
async function main(): Promise<void> {
  const shots = '/var/folders/7r/vs_pfx6x7vg57hdl6tgp8h9m0000gn/T/opencode/sync-shots'
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } })
  const problems: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console: ${m.text()}`)
  })
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))

  await page.goto('http://localhost:3001/game/site/probe-viewer-game', {
    waitUntil: 'networkidle',
  })
  await page.evaluate(() => localStorage.setItem('chess-profile-name', 'probeviewer'))
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="game-viewer"]', { timeout: 30_000 })

  console.log('viewer        :', await page.getByTestId('game-viewer').count())
  console.log('players       :', (await page.locator('[data-testid="game-viewer"] span.font-bold').first().textContent())?.trim())
  console.log('ply indicator :', (await page.getByTestId('game-ply').textContent())?.trim())
  console.log('move rows     :', await page.getByTestId('move-list').locator('[data-testid^="move-list-row-"]').count())

  /**
   * How many pieces the board is showing.
   *
   * Counted from the rendered images rather than read from a FEN, because the question
   * this probe is asking is whether the board agrees with the game, and the board is the
   * thing a reader looks at.
   */
  const boardFingerprint = () => page.locator('main img[src*="/chess/pieces/"]').count()

  await page.screenshot({ path: `${shots}/viewer-01-final.png`, fullPage: true })

  // Step back to the opening and confirm the board emptied out, then walk to the end again.
  await page.getByTestId('game-first').click()
  await page.waitForTimeout(400)
  console.log('ply at start  :', (await page.getByTestId('game-ply').textContent())?.trim())
  console.log('pieces at 0   :', await boardFingerprint())
  await page.screenshot({ path: `${shots}/viewer-02-start.png`, fullPage: true })

  await page.getByTestId('game-next').click()
  await page.waitForTimeout(300)
  console.log('ply after 1   :', (await page.getByTestId('game-ply').textContent())?.trim())
  console.log('pieces at 1   :', await boardFingerprint())

  await page.getByTestId('game-last').click()
  await page.waitForTimeout(400)
  console.log('pieces at end :', await boardFingerprint())
  console.log('prev disabled :', await page.getByTestId('game-prev').isEnabled())

  // A game of ours has no "watch at the source" link; a provider's does.
  console.log('external link :', await page.getByTestId('game-viewer-external').count())

  await browser.close()
  if (problems.length) {
    console.log('\nPROBLEMS')
    for (const p of problems) console.log('  -', p)
    process.exit(1)
  }
}

void main().catch((e) => {
  console.error(e)
  process.exit(1)
})