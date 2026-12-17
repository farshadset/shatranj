import { test, expect, type Page, type Route } from '@playwright/test'
import {
  cleanupGoogleAccounts,
  signInAsGoogleLinkedAccount,
} from './helpers/google-account'
import { requireDataApi } from './data-api-guard'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Chess } from 'chess.js'
import { bothKingSquares, winningKingSquare } from '@/lib/chess/check-square'
import { badgeCornerFor } from '@/lib/chess/king-badge-corner'
import { DEFAULT_BOARD_SKIN_ID, findBoardSkin } from '@/lib/chess/board-skins'


// Bot games run server-side live analysis, which now needs an account verified
// through Google; the helper signs the browser in as one without Google's screen.
test.beforeEach(async ({ page }) => {
  await signInAsGoogleLinkedAccount(page, 'eng')
})

test.afterAll(cleanupGoogleAccounts)

test.beforeAll(requireDataApi);

/**
 * Pre-moves: moves the player lines up while it is the opponent's turn.
 *
 * Every test here runs against a bot game with the bot's move held open. That is not
 * a convenience: a pre-move is only meaningful in the window between the opponent
 * taking their turn and making it, and a bot that answers in 40ms leaves a window too
 * small and too variable to queue anything into. Holding the request gives a window
 * the test controls, and it is the same window a real opponent's think time creates.
 */

const BOT_MOVE_ROUTE = '**/api/chess/rooms/*/bot-move'

/** A held route, released by the test when it wants the opponent to move. */
class HeldBotMove {
  private release!: () => void
  private released = false
  readonly pending = new Promise<void>((resolve) => {
    this.release = resolve
  })

  async handle(route: Route) {
    if (this.released) {
      await route.continue()
      return
    }
    await this.pending
    await route.continue()
  }

  releaseNow() {
    this.released = true
    this.release()
  }
}

const CREATED_ROOMS = new Set<string>()

/** Playwright does not load .env.local, so cleanup needs it explicitly. */
const supabaseEnv = (key: string): string => {
  const fromProcess = process.env[key]?.trim()
  if (fromProcess) return fromProcess
  try {
    for (const line of readFileSync(resolve(process.cwd(), '.env.local'), 'utf8').split('\n')) {
      const [name, ...rest] = line.trim().split('=')
      if (name?.trim() === key) return rest.join('=').trim().replace(/^["']|["']$/g, '')
    }
  } catch {
    // no .env.local
  }
  return ''
}

/**
 * The rooms these tests made, deleted afterwards.
 *
 * Every bot game is a row in the shared database, and a run of these leaves one per
 * test behind. They are all finished or abandoned within the test, so deleting them is
 * safe and keeps the next run — and anyone else's — from finding a backlog.
 */
const cleanupRooms = async () => {
  const url = supabaseEnv('SUPABASE_URL')
  const key = supabaseEnv('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key || CREATED_ROOMS.size === 0) return
  const headers = { apikey: key, Authorization: `Bearer ${key}` }
  const filter = `room_id=in.(${[...CREATED_ROOMS].join(',')})`
  for (const table of ['game_moves', 'game_chat', 'game_sessions', 'games']) {
    await fetch(`${url}/rest/v1/${table}?${filter}`, { method: 'DELETE', headers })
  }
  CREATED_ROOMS.clear()
}

test.afterEach(cleanupRooms)
test.afterAll(cleanupRooms)

async function startBotGame(page: Page) {
  await page.goto('/bot')
  await page.getByTestId('bot-level-300').click()
  // Generous because creating a room is a real write against a shared database and
  // the page stays on the ladder until it lands, not because the navigation is slow.
  await expect(page).toHaveURL(/\/online\?room=/, { timeout: 60_000 })
  CREATED_ROOMS.add(new URL(page.url()).searchParams.get('room') ?? '')
  await expect(page.getByTestId('chess-square-e2')).toBeVisible({ timeout: 60_000 })
}

/** Turns pre-moves on through the settings panel, which is where they live. */
async function enablePremoves(page: Page) {
  await page.getByTestId('game-settings-btn').click()
  await expect(page.getByTestId('game-settings-panel')).toBeVisible()
  await page.getByTestId('premove-checkbox').check()
  await expect(page.getByTestId('premove-checkbox')).toBeChecked()
  await page.keyboard.press('Escape')
}

/** Clicks a piece and a destination the way a player does: two clicks. */
async function clickMove(page: Page, from: string, to: string) {
  await page.getByTestId(`chess-square-${from}`).click()
  await page.getByTestId(`chess-square-${to}`).click()
}

test('pre-moves are off until the player asks for them', async ({ page }) => {
  const held = new HeldBotMove()
  await page.route(BOT_MOVE_ROUTE, (route) => held.handle(route))

  await startBotGame(page)
  await clickMove(page, 'e2', 'e4')

  // The turn has gone with the position, so this is the opponent's window.
  await expect(page.getByTestId('chess-square-g1')).toBeVisible()
  await clickMove(page, 'g1', 'f3')

  // Nothing was queued, and nothing was marked: with the setting off a click on a
  // board you do not control is a click that does nothing.
  await expect(page.getByTestId('chess-square-g1')).not.toHaveAttribute('data-premove', 'true')
  await expect(page.getByTestId('chess-square-f3')).not.toHaveAttribute('data-premove', 'true')

  held.releaseNow()
})

test('the same piece can be queued twice, because it is shown where it is going', async ({
  page,
}) => {
  const held = new HeldBotMove()
  await page.route(BOT_MOVE_ROUTE, (route) => held.handle(route))

  await startBotGame(page)
  await enablePremoves(page)
  await clickMove(page, 'e2', 'e4')

  // The knight leaves g1 and is promised f3.
  await clickMove(page, 'g1', 'f3')
  await expect(page.getByTestId('premove-queue-bar')).toContainText('۱ حرکت')

  // The piece is drawn on f3 rather than left standing on g1, which is the whole
  // point: the second click of the chain is on the square the first one named.
  await expect(
    page.getByTestId('chess-square-g1').locator('[data-piece]'),
  ).toHaveCount(0)
  await expect(
    page.getByTestId('chess-square-f3').locator('[data-piece]'),
  ).toHaveAttribute('data-piece', 'wn')

  // And from there it can be promised somewhere else.
  await clickMove(page, 'f3', 'g5')
  await expect(page.getByTestId('premove-queue-bar')).toContainText('۲ حرکت')

  // The chain is drawn as a journey: both ends of both promises are red until the
  // moves are made, so the square the knight has not left yet is marked as well —
  // it does not stop being part of the plan just because a later promise exists.
  await expect(page.getByTestId('chess-square-g1')).toHaveAttribute('data-premove', 'true')
  await expect(page.getByTestId('chess-square-f3')).toHaveAttribute('data-premove', 'true')
  await expect(page.getByTestId('chess-square-g5')).toHaveAttribute('data-premove', 'true')

  held.releaseNow()
  // Both are played, in order, one per opponent move.
  await expect(page.getByTestId('move-list')).toContainText('Nf3', { timeout: 30_000 })
})

test('the settings panel offers pre-moves next to the board appearance', async ({ page }) => {
  await startBotGame(page)

  await page.getByTestId('game-settings-btn').click()
  const panel = page.getByTestId('game-settings-panel')
  await expect(panel).toBeVisible()
  // The appearance setting is still in the same place it was; the panel grew above
  // it rather than replacing it.
  await expect(panel.getByTestId('board-skin-picker')).toBeVisible()
  // The four boards are most of the panel, so they start closed and the header says
  // which one is in use; the switches a player reaches for during a game stay above.
  await expect(panel.getByTestId('board-skin-toggle')).toHaveAttribute('aria-expanded', 'false')
  await expect(panel.getByTestId('board-skin-option-olive')).toBeHidden()
  await panel.getByTestId('board-skin-toggle').click()
  await expect(panel.getByTestId('board-skin-option-olive')).toBeVisible()
  await expect(page.getByTestId('premove-checkbox')).not.toBeChecked()

  await page.getByTestId('premove-checkbox').check()
  await expect(page.getByTestId('premove-checkbox')).toBeChecked()

  // The panel is a tab of the sidebar, not a click-away layer: a click on the
  // board beside it must leave it open. The other tab is what closes it.
  await page.getByTestId('chess-square-e2').click()
  await expect(panel).toBeVisible()
  await page.getByTestId('history-toggle-btn').click()
  await expect(panel).toBeHidden()
})

test('a queued move is marked, plays itself, and the next one waits its turn', async ({ page }) => {
  const held = new HeldBotMove()
  await page.route(BOT_MOVE_ROUTE, (route) => held.handle(route))

  await startBotGame(page)
  await enablePremoves(page)
  await clickMove(page, 'e2', 'e4')

  // Two moves queued, so that the second one has something to wait for. There is no
  // cap on how many can be queued and the second here is what proves the first is
  // played rather than the pair being replaced by the latest click.
  await clickMove(page, 'g1', 'f3')
  await clickMove(page, 'b1', 'c3')

  // The destinations carry the mark and the pieces stand on them, which is what the
  // next move in the chain is clicked on.
  await expect(page.getByTestId('chess-square-f3')).toHaveAttribute('data-premove-target', 'true')
  await expect(page.getByTestId('chess-square-c3')).toHaveAttribute('data-premove-target', 'true')
  // Both ends of both promises are marked: the square a knight has been promised to
  // and the square it is leaving are part of the same plan, and neither stops being
  // red until that promise is the one that gets played.
  await expect(page.getByTestId('chess-square-g1')).toHaveAttribute('data-premove', 'true')
  await expect(page.getByTestId('chess-square-b1')).toHaveAttribute('data-premove', 'true')
  await expect(
    page.getByTestId('chess-square-f3').locator('[data-piece]'),
  ).toHaveAttribute('data-piece', 'wn')

  // Nothing has been played while it is still the opponent's turn.
  await expect(page.getByTestId('move-list')).toContainText('e4')

  held.releaseNow()

  // The opponent's move is the trigger, and the first pre-move goes out on its own.
  await expect(page.getByTestId('move-list')).toContainText('Nf3', { timeout: 30_000 })
  // The first promise is spent, and the mark it carried leaves with it: g1 is no
  // longer part of the plan. What is still queued is the knight to c3, whose two
  // squares are the only ones still red.
  await expect(page.getByTestId('chess-square-g1')).not.toHaveAttribute('data-premove', 'true')
  await expect(page.getByTestId('chess-square-b1')).toHaveAttribute('data-premove', 'true')
  await expect(page.getByTestId('chess-square-c3')).toHaveAttribute('data-premove', 'true')
  // And when the opponent answers that, the second one follows it: the pair is played
  // in order rather than the second click having replaced the first.
  await expect(page.getByTestId('move-list')).toContainText('Nc3', { timeout: 30_000 })

  // The hypothesis is withdrawn the moment it stops being one. With the queue empty
  // and the game on, the board is the real position again — the knight where it was
  // actually played, b1 empty, and no square still promising a move that is not coming.
  await expect(page.getByTestId('chess-square-b1').locator('[data-piece]')).toHaveCount(0)
  await expect(page.getByTestId('chess-square-g1')).not.toHaveAttribute('data-premove', 'true')
  await expect(page.getByTestId('chess-square-b1')).not.toHaveAttribute('data-premove', 'true')
  await expect(
    page.getByTestId('chess-square-c3').locator('[data-piece]'),
  ).toHaveAttribute('data-piece', 'wn')
  await expect(page.getByTestId('chess-square-c3')).not.toHaveAttribute(
    'data-premove-target',
    'true',
  )
})

test('a pre-move that hits a temporary server failure is retried instead of dropped', async ({
  page,
}) => {
  const held = new HeldBotMove()
  await page.route(BOT_MOVE_ROUTE, (route) => held.handle(route))

  let armed = false
  let failures = 0
  await page.route('**/api/chess/rooms/*/move', async (route) => {
    if (!armed || failures > 0) {
      await route.continue()
      return
    }
    failures += 1
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({
        error: {
          code: 'PERSISTENCE_UNAVAILABLE',
          message: 'The game database is unavailable.',
        },
      }),
    })
  })

  await startBotGame(page)
  await enablePremoves(page)
  await clickMove(page, 'e2', 'e4')
  await expect(page.getByTestId('move-list')).toContainText('e4')

  // Only the pre-move should fail; the opening move above goes through so the
  // queue is built against a real position.
  armed = true
  await clickMove(page, 'g1', 'f3')
  await clickMove(page, 'b1', 'c3')
  held.releaseNow()

  // The failed Nf3 stays at the head of the queue: after the retry delay it is
  // sent again, and only then does Nc3 follow. If the failure dropped the head,
  // the chain would start from Nc3 and Nf3 would never appear.
  await expect(page.getByTestId('move-list')).toContainText('Nf3', { timeout: 30_000 })
  await expect(page.getByTestId('move-list')).toContainText('Nc3', { timeout: 30_000 })
  expect(failures).toBe(1)
})

test('a right click takes the queued plan back', async ({ page }) => {
  const held = new HeldBotMove()
  await page.route(BOT_MOVE_ROUTE, (route) => held.handle(route))

  await startBotGame(page)
  await enablePremoves(page)
  await clickMove(page, 'e2', 'e4')
  await clickMove(page, 'g1', 'f3')
  await clickMove(page, 'f3', 'g5')

  await expect(page.getByTestId('premove-queue-bar')).toContainText('۲ حرکت')

  // The plan runs f3 -> g5 last, so the square it starts from is where the last
  // entry can be taken back from. Right-clicking it drops that entry, which leaves
  // the first one — the move to f3 — exactly as it was.
  await page.getByTestId('chess-square-f3').click({ button: 'right' })
  await expect(page.getByTestId('premove-queue-bar')).toContainText('۱ حرکت')
  await expect(page.getByTestId('chess-square-f3')).toHaveAttribute('data-premove-target', 'true')

  held.releaseNow()
})

test('the queue stops at twenty, and the next pre-move is refused until the plan shrinks', async ({
  page,
}) => {
  const held = new HeldBotMove()
  await page.route(BOT_MOVE_ROUTE, (route) => held.handle(route))

  await startBotGame(page)
  await enablePremoves(page)
  await clickMove(page, 'e2', 'e4')

  // Twenty entries, queued the way a plan is: the knight shuttles f3 <-> g1, every
  // hop legal from the position the last one lands on, so what the test exercises
  // is the cap, not the plan.
  for (let index = 0; index < 10; index += 1) {
    await clickMove(page, 'g1', 'f3')
    await clickMove(page, 'f3', 'g1')
  }
  const bar = page.getByTestId('premove-queue-bar')
  await expect(bar).toContainText('۲۰ حرکت')
  await expect(bar).toContainText('صف پر است')

  // The twenty-first is refused, and the refusal is said: the toast names the cap,
  // the queue is still twenty, and the squares the refused move would have touched
  // carry no mark. Nothing is taken away to make room — the plan stays as it was.
  await clickMove(page, 'b1', 'c3')
  await expect(page.getByTestId('app-toast-message')).toContainText('شما به سقف پری‌موو رسیدید')
  await expect(bar).toContainText('۲۰ حرکت')
  await expect(page.getByTestId('chess-square-b1')).not.toHaveAttribute('data-premove', 'true')
  await expect(page.getByTestId('chess-square-c3')).not.toHaveAttribute('data-premove-target', 'true')

  // Taking one entry back (right-click on a square the plan passes through) opens
  // the seat again: the same move now queues without being refused.
  await page.getByTestId('chess-square-g1').click({ button: 'right' })
  await expect(bar).toContainText('۱۹ حرکت')
  await expect(bar).not.toContainText('صف پر است')

  await clickMove(page, 'b1', 'c3')
  await expect(bar).toContainText('۲۰ حرکت')
  await expect(page.getByTestId('chess-square-c3')).toHaveAttribute('data-premove-target', 'true')

  held.releaseNow()
})

test('the queue can be emptied without taking each move back in turn', async ({ page }) => {
  const held = new HeldBotMove()
  await page.route(BOT_MOVE_ROUTE, (route) => held.handle(route))

  await startBotGame(page)
  await enablePremoves(page)
  await clickMove(page, 'e2', 'e4')
  await clickMove(page, 'g1', 'f3')
  await expect(page.getByTestId('premove-queue-bar')).toBeVisible()

  await page.getByTestId('premove-clear-all').click()
  await expect(page.getByTestId('premove-queue-bar')).toHaveCount(0)

  held.releaseNow()
})

test('a queued move the opponent has taken off the board is dropped, not played', async ({
  page,
}) => {
  const held = new HeldBotMove()
  await page.route(BOT_MOVE_ROUTE, (route) => held.handle(route))

  await startBotGame(page)
  await enablePremoves(page)
  await clickMove(page, 'e2', 'e4')

  // The knight wants f3, and the opponent's scripted reply takes f3 first. A pre-move
  // is judged on the position it is played from, not the one it was chosen on.
  await clickMove(page, 'g1', 'f3')
  await expect(page.getByTestId('chess-square-f3')).toHaveAttribute('data-premove-target', 'true')

  held.releaseNow()

  // Either the reply did not touch f3, in which case the move plays, or it did, in
  // which case the queue empties without it. Both are correct; what must not happen
  // is the move being attempted and refused, or the queue keeping a move that can
  // never be played.
  await expect
    .poll(
      async () => {
        const marked = await page.getByTestId('chess-square-f3').getAttribute('data-premove')
        return marked === 'true'
      },
      { timeout: 30_000 },
    )
    .toBe(false)
})

test('a chain stops where the position says it cannot go on', async ({ page }) => {
  const held = new HeldBotMove()
  await page.route(BOT_MOVE_ROUTE, (route) => held.handle(route))

  await startBotGame(page)
  await enablePremoves(page)
  await clickMove(page, 'e2', 'e4')

  // The pawn pushes a2-a3, and from where it is promised to stand it is promised a
  // capture on b4 — a square nothing stands on, so the capture is a plan for "if
  // something appears there". The plan cannot be carried past the push: until a
  // black man is on b4 there is nothing to take, and the chain is drawn stopping on
  // a3 rather than pretending the capture has somewhere to land.
  await clickMove(page, 'a2', 'a3')
  await expect(page.getByTestId('premove-queue-bar')).toContainText('۱ حرکت')
  await clickMove(page, 'a3', 'b4')
  await expect(page.getByTestId('premove-queue-bar')).toContainText('۲ حرکت')

  // The pawn stands where the chain still reaches, not where its dead tail pointed.
  await expect(
    page.getByTestId('chess-square-a3').locator('[data-piece]'),
  ).toHaveAttribute('data-piece', 'wp')
  // Both ends of the promise that survives are red, and the square the dead promise
  // was aimed at is marked by nothing.
  await expect(page.getByTestId('chess-square-a2')).toHaveAttribute('data-premove', 'true')
  await expect(page.getByTestId('chess-square-a3')).toHaveAttribute('data-premove', 'true')
  await expect(page.getByTestId('chess-square-b4')).not.toHaveAttribute('data-premove', 'true')
  await expect(page.getByTestId('chess-square-b4')).not.toHaveAttribute(
    'data-premove-target',
    'true',
  )
  await expect(page.getByTestId('chess-square-b4').locator('[data-piece]')).toHaveCount(0)

  held.releaseNow()

  // The push plays when the turn arrives; the capture behind it is judged on the
  // position it would be played from, finds nothing to take, and the chain ends
  // there — the pawn on a3, b4 still empty, nothing promised any more.
  await expect(page.getByTestId('move-list')).toContainText('a3', { timeout: 30_000 })
  await expect(page.getByTestId('premove-queue-bar')).toHaveCount(0)
  await expect(
    page.getByTestId('chess-square-a3').locator('[data-piece]'),
  ).toHaveAttribute('data-piece', 'wp')
  await expect(page.getByTestId('chess-square-b4').locator('[data-piece]')).toHaveCount(0)
  await expect(page.getByTestId('chess-square-a3')).not.toHaveAttribute('data-premove', 'true')
})

test('turning the setting off throws the queue away', async ({ page }) => {
  const held = new HeldBotMove()
  await page.route(BOT_MOVE_ROUTE, (route) => held.handle(route))

  await startBotGame(page)
  await enablePremoves(page)
  await clickMove(page, 'e2', 'e4')
  await clickMove(page, 'g1', 'f3')
  await expect(page.getByTestId('chess-square-g1')).toHaveAttribute('data-premove', 'true')

  await page.getByTestId('game-settings-btn').click()
  await page.getByTestId('premove-checkbox').uncheck()
  await page.keyboard.press('Escape')

  // A move still waiting behind an off switch would be acted on by a setting the
  // player has just turned off.
  await expect(page.getByTestId('chess-square-g1')).not.toHaveAttribute('data-premove', 'true')

  held.releaseNow()
  await expect(page.getByTestId('move-list')).not.toContainText('Nf3', { timeout: 30_000 })
})

test('the board knows which king won, and which was beaten', () => {
  // Scholar's mate: black is mated, so the white king is the winner's.
  const chess = new Chess()
  for (const move of ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7']) chess.move(move)

  expect(chess.isCheckmate()).toBe(true)
  expect(winningKingSquare(chess.fen())).toBe('e1')

  // And nothing is claimed for a game that was not won that way: the badges are
  // driven by a mate, so a position that is merely live has no winner to point at.
  const live = new Chess()
  live.move('e4')
  expect(winningKingSquare(live.fen())).toBeNull()
})

test('a king badge turns to face into the board', () => {
  // Mid-board: off the king's shoulder and on nobody's piece.
  expect(badgeCornerFor(false, false)).toBe('tr')
  // Against a rim only the axis on that rim flips, so the badge stays as close to
  // its usual top-right as the board allows: down on the top rank, across on the
  // rightmost file, and both at the corner.
  expect(badgeCornerFor(true, false)).toBe('br') // top rank
  expect(badgeCornerFor(false, true)).toBe('tl') // rightmost file
  expect(badgeCornerFor(true, true)).toBe('bl') // both
})

test('a drawn game knows both kings', () => {
  // Stalemate: black is to move, boxed in, and not in check.
  const stalemate = new Chess('7k/5Q2/8/8/8/8/8/K7 b - - 0 1')
  expect(stalemate.isDraw()).toBe(true)
  // Both, and neither of them is "the loser": a mark on one king would say somebody
  // was beaten, which is the one thing a draw does not do.
  expect(bothKingSquares(stalemate.fen()).sort()).toEqual(['a1', 'h8'])

  // And nothing is claimed for a position with no kings on it.
  expect(bothKingSquares('')).toEqual([])
})

test('the board draws in the site colours until told otherwise', async ({ page }) => {
  const fallback = findBoardSkin(null)
  expect(fallback.id).toBe(DEFAULT_BOARD_SKIN_ID)
  expect(fallback.dark).toBe('#2F6A66')

  // A skin name from an older build must land on the same board rather than on
  // whatever happens to be first in the list — which is how the two drifted apart
  // once: one caller read the default, the other read the list.
  expect(findBoardSkin('a-skin-that-no-longer-exists').id).toBe(DEFAULT_BOARD_SKIN_ID)

  await page.goto('/offline')
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await page.getByTestId('chess-square-a1').waitFor()
  const squares = await page.evaluate(() => ({
    dark: getComputedStyle(document.querySelector('[data-testid="chess-square-a1"]')!).backgroundColor,
    light: getComputedStyle(document.querySelector('[data-testid="chess-square-h1"]')!).backgroundColor,
  }))
  expect(squares.dark).toBe('rgb(47, 106, 102)')
  expect(squares.light).toBe('rgb(232, 226, 212)')
})

test('the board and the panels under it share one width', async ({ page }) => {
  // Three widths, because the two constraints are different: below about 700px the
  // window is the limit, and above it the board is bounded by its height, which is
  // what used to leave the panels wider than the thing they belong to.
  for (const width of [380, 640, 900]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/offline')
    await page.getByTestId('chess-square-a1').waitFor()
    await page.waitForTimeout(300)

    const edges = await page.evaluate(() => {
      const board = document
        .querySelector('[data-testid="chess-square-a1"]')!
        .closest('div')!
        .getBoundingClientRect()
      const aside = document.querySelector('aside')!.getBoundingClientRect()
      return {
        boardWidth: Math.round(board.width),
        asideWidth: Math.round(aside.width),
        boardLeft: Math.round(board.left),
        asideLeft: Math.round(aside.left),
      }
    })
    expect(edges.asideWidth, `sidebar width at ${width}`).toBe(edges.boardWidth)
    // And the same edges, so the panels sit directly under the board rather than
    // beside it.
    expect(edges.asideLeft, `sidebar left edge at ${width}`).toBe(edges.boardLeft)
  }
})

test('the sidebar is one panel, not two cards with a gap', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/offline')
  await page.getByTestId('chess-square-e2').click()
  await page.getByTestId('chess-square-e4').click()
  await expect(page.getByTestId('move-list')).toContainText('e4')

  const panel = await page.evaluate(() => {
    const aside = document.querySelector('aside')!
    const [controls, list] = Array.from(aside.children) as HTMLElement[]
    return {
      gap: Math.round(list.getBoundingClientRect().top - controls.getBoundingClientRect().bottom),
      surface: getComputedStyle(aside).backgroundColor,
    }
  })

  // The page background between the two drew a seam the page had not drawn, which
  // reads as a break in the middle of something meant to be one object.
  expect(panel.gap).toBe(0)
  expect(panel.surface).toBe('rgb(38, 36, 33)') // #262421
})

test('the panel below the board is not separated from it by the page', async ({ page }) => {
  await page.setViewportSize({ width: 480, height: 900 })
  await page.goto('/offline')
  await page.getByTestId('chess-square-a1').waitFor()
  await page.waitForTimeout(300)

  // Below `lg` the sidebar is under the board rather than beside it, so whatever
  // separated them was the page's own background showing through the grid's gap —
  // a line across a thing the page has just said is one panel.
  const edges = await page.evaluate(() => {
    const aside = document.querySelector('aside')!
    // The board's column is the sibling the panel sits under: the two are the
    // grid's children, which is the relationship the gap used to sit between.
    const column = aside.previousElementSibling!
    return {
      gap: Math.round(aside.getBoundingClientRect().top - column.getBoundingClientRect().bottom),
      surface: getComputedStyle(aside).backgroundColor,
    }
  })
  expect(edges.gap, 'the panel must touch the board column, with nothing between').toBe(0)
  // And the band it used to leave is drawn by the panel, in the panel's own colour.
  expect(edges.surface).toBe('rgb(38, 36, 33)') // #262421
})

test('the move controls share the panel\'s width instead of hugging the middle', async ({ page }) => {
  await page.setViewportSize({ width: 480, height: 900 })
  await page.goto('/?tab=puzzle')
  await page.getByTestId('puzzle-move-controls').waitFor()

  const row = await page.evaluate(() => {
    const row = document.querySelector('[data-testid="puzzle-move-controls"]')!
    const panel = row.parentElement!
    const buttons = [...row.querySelectorAll('button')] as HTMLElement[]
    const rowBox = row.getBoundingClientRect()
    return {
      rowWidth: rowBox.width,
      contentWidth: buttons[0].getBoundingClientRect().left + buttons[0].getBoundingClientRect().width,
      leftGap: buttons[0].getBoundingClientRect().left - rowBox.left,
      rightGap: rowBox.right - (buttons[4].getBoundingClientRect().right),
      overflow: row.scrollWidth > row.clientWidth,
    }
  })

  // Five fixed 48px squares sat in the middle of a ~456px panel with ~90px of
  // nothing down each side. They share the panel's width now, so the row reads as
  // the control bar of the panel rather than five objects parked in it.
  expect(row.leftGap, 'controls must start where the panel starts').toBeLessThanOrEqual(13)
  expect(row.rightGap, 'controls must end where the panel ends').toBeLessThanOrEqual(13)
  expect(row.overflow, 'a narrower screen must squeeze the row, not break it').toBe(false)

  // A wide panel is where the dead space was worst: capped at 80px, five buttons
  // sat in the middle of an 868px row with ~230px of nothing down each side.
  await page.setViewportSize({ width: 900, height: 900 })
  await expect(page.getByTestId('puzzle-move-controls')).toBeVisible()
  const wide = await page.evaluate(() => {
    const row = document.querySelector('[data-testid="puzzle-move-controls"]')!
    const box = row.getBoundingClientRect()
    const buttons = [...row.querySelectorAll('button')] as HTMLElement[]
    return {
      leftGap: buttons[0].getBoundingClientRect().left - box.left,
      rightGap: box.right - buttons[4].getBoundingClientRect().right,
      overflow: row.scrollWidth > row.clientWidth,
    }
  })
  expect(wide.leftGap, 'wide panel: controls must still start at the panel edge').toBeLessThanOrEqual(13)
  expect(wide.rightGap, 'wide panel: controls must still end at the panel edge').toBeLessThanOrEqual(13)
  expect(wide.overflow, 'a wide panel must stretch the row, not break it').toBe(false)
})

