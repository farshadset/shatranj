import { expect, test, type Route } from '@playwright/test'

/**
 * A player's own lobby row can outlive the session key in this browser: another
 * tab cleared it, a storage cleanup removed it, or the page that held it was
 * closed before the row was read. Clicking the row used to tell the player to
 * refresh a page that could never recover the seat. It now withdraws the orphan
 * and opens a fresh search on the same clock.
 *
 * The room list and the two room calls are mocked so the test can hold the exact
 * orphan state without a second live tab racing the recovery.
 */

const ORPHAN_ROOM = 'orphan-room'
const FRESH_ROOM = 'fresh-room'

const ownLobbyGame = {
  roomId: ORPHAN_ROOM,
  playerName: 'علی',
  timeControlMs: 5 * 60_000,
  incrementMs: 0,
  createdAt: new Date().toISOString(),
  isOwn: true,
}

const isLobbyList = (route: Route) => route.request().url().includes('/api/chess/rooms/lobby')

test('opening an own lobby row without its session starts a fresh search on the same clock', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.clear()
    localStorage.setItem('chess-profile-name', 'علی')
  })

  await page.route('**/api/chess/rooms/lobby**', async (route) => {
    if (!isLobbyList(route) || route.request().method() !== 'GET') {
      await route.continue()
      return
    }
    const correspondence = new URL(route.request().url()).searchParams.has('correspondence')
    await route.fulfill({ json: { games: correspondence ? [] : [ownLobbyGame] } })
  })

  let cancelCalled = false
  await page.route(`**/api/chess/rooms/${ORPHAN_ROOM}/cancel`, async (route) => {
    cancelCalled = true
    await route.fulfill({ json: { released: true } })
  })

  let createBody: Record<string, unknown> | null = null
  await page.route('**/api/chess/rooms', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }
    createBody = route.request().postDataJSON() as Record<string, unknown>
    await route.fulfill({
      json: {
        snapshot: { roomId: FRESH_ROOM },
        session: {
          token: 'fresh-token',
          playerId: 'fresh-player',
          color: 'white',
          name: 'علی',
        },
      },
    })
  })

  await page.goto('/')
  await page.getByTestId('lobby-tab-lobby').click()

  const ownRow = page.getByTestId(`lobby-game-open-${ORPHAN_ROOM}`).first()
  await expect(ownRow).toBeVisible()
  await ownRow.click()

  await expect(page).toHaveURL(new RegExp(`/online\\?room=${FRESH_ROOM}`))

  expect(cancelCalled, 'the orphan advertisement should be withdrawn first').toBe(true)
  expect(createBody).toMatchObject({
    lobbyOpen: true,
    correspondence: false,
    timeControlMinutes: 5,
    incrementSeconds: 0,
  })
  expect(createBody).not.toBeNull()
  await expect(page.getByText('صفحه را تازه کن')).toHaveCount(0)
})
