import { test, expect, type Page, type Route } from '@playwright/test'
import {
  cleanupGoogleAccounts,
  signInAsGoogleLinkedAccount,
} from './helpers/google-account'
import { requireDataApi } from './data-api-guard'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'


// Bot games run server-side live analysis, which now needs an account verified
// through Google; the helper signs the browser in as one without Google's screen.
test.beforeEach(async ({ page }) => {
  await signInAsGoogleLinkedAccount(page, 'eng')
})

test.afterAll(cleanupGoogleAccounts)

test.beforeAll(requireDataApi)

/**
 * The two gestures that take a queued pre-move back, and the one that should end
 * with the result card on screen.
 *
 * The first two tests hold the bot's reply open, because a pre-move is only
 * meaningful in the window between the opponent's turn and their move — the same
 * window premove.spec.ts controls with its held route.
 *
 * A finish skipped past the page's own move only reaches it through the polling
 * channel — the bot-move call the page makes (chess-room.tsx) discards the
 * snapshot the response carries, so rewriting that body writes to nowhere — and
 * the channel answers 304 while `games.version` is unchanged. So the finish test
 * writes the finish the row actually carries, version bumped in the same guarded
 * write, while the reply is still held.
 */

/** A held route, released by the test when it wants the opponent to move. */
class HeldBotMove {
  private release!: () => void
  private released = false
  readonly pending = new Promise<void>((resolve) => {
    this.release = resolve
  })

  async handle(route: Route) {
    if (!this.released) {
      await this.pending
      this.released = true
    }
    await route.continue()
  }

  /** Releases the held reply as an ordinary move. */
  releaseNow() {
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

async function supabaseHeaders() {
  const url = supabaseEnv('SUPABASE_URL')
  const key = supabaseEnv('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) throw new Error('supabase env missing')
  return { url, headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' } }
}

/** Reads the row's current version: a polled finish is noticed only past it. */
async function gameVersion(roomId: string): Promise<number> {
  const { url, headers } = await supabaseHeaders()
  const response = await fetch(`${url}/rest/v1/games?room_id=eq.${roomId}&select=version,status`, { headers })
  if (!response.ok) throw new Error(`games read failed: ${response.status}`)
  const [row] = (await response.json()) as { version: number; status: string }[]
  if (!row) throw new Error(`games row missing for ${roomId}`)
  return row.version
}

/**
 * Finishes the game the row actually says it is finished — the finish the
 * page's own clock would ring in, not a rewrite of a body in flight. `version`
 * is bumped in the same guarded write, because the poll answers 304 while the
 * version stands still and the finish would never reach the page.
 */
async function finishGameRow(
  roomId: string,
  patch: { status: string; winner: string | null; draw_reason: string | null },
) {
  const { url, headers } = await supabaseHeaders()
  const version = await gameVersion(roomId)
  const response = await fetch(`${url}/rest/v1/games?room_id=eq.${roomId}&version=eq.${version}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ ...patch, version: version + 1 }),
  })
  if (!response.ok) throw new Error(`games finish failed: ${response.status}`)
}

async function startBotGame(page: Page) {
  await page.goto('/bot')
  await page.getByTestId('bot-level-300').click()
  await expect(page).toHaveURL(/\/online\?room=/, { timeout: 60_000 })
  CREATED_ROOMS.add(new URL(page.url()).searchParams.get('room') ?? '')
  await expect(page.getByTestId('chess-square-e2')).toBeVisible({ timeout: 60_000 })
}

async function enablePremoves(page: Page) {
  await page.getByTestId('game-settings-btn').click()
  await expect(page.getByTestId('game-settings-panel')).toBeVisible()
  await page.getByTestId('premove-checkbox').check()
  await expect(page.getByTestId('premove-checkbox')).toBeChecked()
  await page.keyboard.press('Escape')
}

async function clickMove(page: Page, from: string, to: string) {
  await page.getByTestId(`chess-square-${from}`).click()
  await page.getByTestId(`chess-square-${to}`).click()
}

test('clicking an empty square takes the queued plan back', async ({ page }) => {
  const held = new HeldBotMove()
  await page.route('**/api/chess/rooms/*/bot-move', (route) => held.handle(route))

  await startBotGame(page)
  await enablePremoves(page)
  await clickMove(page, 'e2', 'e4')
  await clickMove(page, 'g1', 'f3')
  await expect(page.getByTestId('premove-queue-bar')).toContainText('۱ حرکت')

  // e2 is empty on the board the queue has been played onto: the pawn that lived
  // there now stands on e4, and nothing has been promised to e2. The click that
  // cannot select and cannot be a destination is the one that means take it back.
  await page.getByTestId('chess-square-e2').click()

  await expect(page.getByTestId('premove-queue-bar')).toHaveCount(0)
  await expect(page.getByTestId('chess-square-f3')).not.toHaveAttribute(
    'data-premove-target',
    'true',
  )
  await expect(
    page.getByTestId('chess-square-f3').locator('[data-piece]'),
  ).toHaveCount(0)
  await expect(
    page.getByTestId('chess-square-g1').locator('[data-piece]'),
  ).toHaveAttribute('data-piece', 'wn')

  // And the plan really is gone, not just unlabeled: the move is never played.
  const listBeforeRelease = await page.getByTestId('move-list').innerText()
  held.releaseNow()
  await expect
    .poll(async () => {
      const now = await page.getByTestId('move-list').innerText()
      return now !== listBeforeRelease
    }, { timeout: 30_000 })
    .toBe(true)
  await expect(page.getByTestId('move-list')).not.toContainText('Nf3')
})

test('empty ground still refuses to select a piece when nothing is queued', async ({ page }) => {
  const held = new HeldBotMove()
  await page.route('**/api/chess/rooms/*/bot-move', (route) => held.handle(route))

  await startBotGame(page)
  await clickMove(page, 'e2', 'e4')
  // No pre-move queued, so the click stays what it always was: nothing.
  await page.getByTestId('chess-square-e2').click()
  await expect(page.getByTestId('premove-queue-bar')).toHaveCount(0)

  held.releaseNow()
})

test('game over empties the queue and the result card names the finish', async ({ page }) => {
  const held = new HeldBotMove()
  await page.route('**/api/chess/rooms/*/bot-move', (route) => held.handle(route))

  await startBotGame(page)
  const roomId = new URL(page.url()).searchParams.get('room') ?? ''
  await enablePremoves(page)
  await clickMove(page, 'e2', 'e4')
  await clickMove(page, 'g1', 'f3')
  await expect(page.getByTestId('premove-queue-bar')).toContainText('۱ حرکت')

  // The finish lands while the opponent's reply is still held — the reply held
  // back is what keeps the turn from arriving, which is what keeps the queue
  // waiting instead of firing. The finish goes through the app itself (a
  // resignation), because a room the web process is playing in memory answers
  // polls from that memory: a row patched underneath it would never reach the
  // page.
  const token = await page.evaluate((room) => {
    const raw = localStorage.getItem(`realtime-chess-session:${room}`)
    return raw ? ((JSON.parse(raw) as { session?: { token?: string } }).session?.token ?? '') : ''
  }, roomId)
  expect(token, 'the planted seat should hold a session').toBeTruthy()
  const resigned = await page.request.post(`/api/chess/rooms/${roomId}/resign`, {
    data: { token },
  })
  expect(resigned.status(), 'the resignation should be accepted').toBe(200)

  await expect(page.getByTestId('game-over-modal')).toBeVisible({ timeout: 30_000 })
  // The queue cannot outlive the game it was built for, and no move can be acted
  // on from a card that says the game is over.
  await expect(page.getByTestId('premove-queue-bar')).toHaveCount(0)
  await expect(page.getByTestId('chess-square-f3')).not.toHaveAttribute(
    'data-premove-target',
    'true',
  )
  await expect(page.getByTestId('move-list')).not.toContainText('Nf3')
})

test('a late move answer from the premove in flight cannot hide the result card', async ({ page }) => {
  const heldBot = new HeldBotMove()
  await page.route('**/api/chess/rooms/*/bot-move', (route) => heldBot.handle(route))

  // The move request is sent and answered by the server, but its body is held back
  // until after the game finishes, the way a slow response lands behind a poll.
  let holdMove = false
  let fetchedMove!: () => void
  const moveFetched = new Promise<void>((resolve) => {
    fetchedMove = resolve
  })
  let releaseMove!: () => void
  const moveReleased = new Promise<void>((resolve) => {
    releaseMove = resolve
  })
  await page.route('**/api/chess/rooms/*/move', async (route) => {
    if (!holdMove) {
      await route.continue()
      return
    }
    holdMove = false
    const response = await route.fetch()
    fetchedMove()
    await moveReleased
    await route.fulfill({ response })
  })

  await startBotGame(page)
  const roomId = new URL(page.url()).searchParams.get('room') ?? ''
  await enablePremoves(page)
  await clickMove(page, 'e2', 'e4')
  await clickMove(page, 'g1', 'f3')
  await clickMove(page, 'f3', 'g5')
  await expect(page.getByTestId('premove-queue-bar')).toContainText('۲ حرکت')

  holdMove = true
  heldBot.releaseNow()
  await moveFetched

  const token = await page.evaluate((room) => {
    const raw = localStorage.getItem(`realtime-chess-session:${room}`)
    return raw ? ((JSON.parse(raw) as { session?: { token?: string } }).session?.token ?? '') : ''
  }, roomId)
  expect(token, 'the planted seat should hold a session').toBeTruthy()
  const resigned = await page.request.post(`/api/chess/rooms/${roomId}/resign`, {
    data: { token },
  })
  expect(resigned.status(), 'the resignation should be accepted').toBe(200)

  await expect(page.getByTestId('game-over-modal')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('premove-queue-bar')).toHaveCount(0)

  // The held answer carries the active snapshot from before the resignation. It must
  // not pull the finished game back onto the board or unmount the card.
  releaseMove()
  await page.waitForTimeout(1_000)
  await expect(page.getByTestId('game-over-modal')).toBeVisible()
  await expect(page.getByTestId('premove-queue-bar')).toHaveCount(0)
})

test('the move that ends the game carries its own result card', async ({ page }) => {
  // The player's own finishing move has no opponent reply to wait for, so the card
  // has to come from the move response itself; a poll's beat of silence after mate
  // reads as the page having nothing to say. A finish the player loses rather than
  // wins, because a win against the bot brings the stars card up in the modal's place.
  //
  // The rewrite alone is not enough: the response body is what the page adopts, but
  // the row underneath still says the game is on, and the next poll would overwrite
  // the finished snapshot with an active one — a card that shows for a beat and is
  // gone. So the finish is written into the row in the same breath, version bumped,
  // and every poll after agrees with the card the move response carried.
  await page.route('**/api/chess/rooms/*/move', async (route) => {
    const response = await route.fetch()
    const body = (await response.json()) as {
      snapshot: { status: string; winner: string | null; drawReason: string | null }
    }
    const roomId = new URL(route.request().url()).pathname.split('/')[4] ?? ''
    await finishGameRow(roomId, { status: 'timeout', winner: 'black', draw_reason: null })
    body.snapshot.status = 'timeout'
    body.snapshot.winner = 'black'
    body.snapshot.drawReason = null
    await route.fulfill({
      status: response.status(),
      contentType: 'application/json',
      body: JSON.stringify(body),
    })
  })

  await startBotGame(page)
  await clickMove(page, 'e2', 'e4')

  await expect(page.getByTestId('game-over-modal')).toBeVisible({ timeout: 15_000 })
})
