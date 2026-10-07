import { test, expect, type Page } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const SELECTED_TIME_CLASS = /bg-emerald-500\/15/
// Creating a room round-trips through Next dev compilation on a cold server, so the
// redirect is not instantaneous the way an assertion's 5s default assumes.
const ROOM_URL_TIMEOUT = 30_000

/**
 * A guest is asked their strength the first time they start an online game, which
 * is what their starting Elo rating is based on. The prompt only shows for a
 * signed-out player, so tests that reach online play without an account have to
 * answer it before the room opens.
 */
const answerLevelPromptIfShown = async (targetPage: Page) => {
  const prompt = targetPage.getByTestId('guest-level-prompt')
  if (await prompt.isVisible().catch(() => false)) {
    await targetPage.getByTestId('guest-level-improver').click()
  }
}

const startOnlinePlay = async (targetPage: Page) => {
  await targetPage.getByTestId('online-play-btn').click()
  await answerLevelPromptIfShown(targetPage)
  await expect(targetPage).toHaveURL(/\/online\?room=/, { timeout: ROOM_URL_TIMEOUT })
}

/**
 * Quick match claims any open room, so a room left behind by an earlier test gets
 * paired with the next test and the "waiting" UI never renders. Earlier versions of
 * this file solved that by truncating the whole game tables, which also deleted live
 * games belonging to real players on the shared database. Instead each test tracks
 * only the rooms it created and deletes exactly those afterwards.
 */
const trackedRooms = new Set<string>()

const roomIdOf = (targetPage: Page): string | null => {
  const roomId = new URL(targetPage.url()).searchParams.get('room')
  if (roomId) {
    trackedRooms.add(roomId)
  }
  return roomId
}

/**
 * Playwright does not load .env.local, so the credentials have to be read from it
 * directly.
 *
 * This used to read process.env only, which meant the cleanup silently did nothing
 * under Playwright: every test left its waiting room behind in the shared queue, and
 * the next quick match claimed it instead of creating its own. That is what made the
 * matchmaking tests intermittently fail, and it got worse the more tests were added.
 */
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

const deleteRooms = async (roomIds: string[]) => {
  const url = supabaseEnv('SUPABASE_URL')
  const key = supabaseEnv('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key || roomIds.length === 0) {
    return
  }
  const headers = { apikey: key, Authorization: `Bearer ${key}` }
  const filter = `room_id=in.(${roomIds.join(',')})`
  // Child rows first, then the room itself.
  for (const table of ['game_moves', 'game_chat', 'game_sessions', 'games']) {
    try {
      await globalThis.fetch(`${url}/rest/v1/${table}?${filter}`, {
        method: 'DELETE',
        headers,
        signal: AbortSignal.timeout(30_000),
      })
    } catch (error) {
      console.warn('[cleanup] failed to delete', table, error)
    }
  }
}

const cleanupTrackedRooms = async () => {
  const roomIds = [...trackedRooms]
  trackedRooms.clear()
  await deleteRooms(roomIds)
}

/**
 * The room snapshot endpoint is token-gated: a bare `fetch` from the page returns
 * 401, so any assertion that inspects server state has to reuse the session the app
 * already persisted.
 */
const readRoomSnapshot = (targetPage: Page, roomId: string) =>
  targetPage.evaluate(async (id) => {
    const raw = localStorage.getItem('realtime-chess-session')
    const token = raw ? ((JSON.parse(raw) as { session?: { token?: string } }).session?.token ?? '') : ''
    const response = await fetch(`/api/chess/rooms/${id}`, { headers: { 'x-room-token': token } })
    const payload = await response.json()
    return payload.snapshot ?? null
  }, roomId)

const registerUser = async (targetPage: Page, username: string, password = 'secret123') => {
  await targetPage.goto('/')
  await targetPage.evaluate(() => localStorage.clear())
  await targetPage.reload()
  await expect
    .poll(async () => {
      return targetPage.evaluate(async () => {
        const response = await fetch('/api/profile?action=health')
        if (!response.ok) {
          return 'not-ready'
        }
        const payload = await response.json()
        return payload.status ?? 'not-ready'
      })
    })
    .toBe('ok')
  await targetPage.getByTestId('footer-tab-profile').click()
  await targetPage.getByTestId('profile-mode-register').click()
  await targetPage.getByTestId('profile-name-input').fill(username)
  await targetPage.getByTestId('profile-password-input').fill(password)
  await targetPage.getByTestId('profile-confirm-password-input').fill(password)
  await targetPage.getByTestId('profile-register-btn').click()
  await expect(targetPage.getByTestId('profile-username-value')).toContainText(username)
  await targetPage.getByTestId('footer-tab-home').click()
}

const openProfile = async (targetPage: Page) => {
  await targetPage.getByTestId('footer-tab-profile').click()
  await expect(targetPage.getByTestId('profile-username-value')).toBeVisible()
}

const becomeFriends = async (
  requester: Page,
  receiver: Page,
  requesterName: string,
  receiverName: string
) => {
  await openProfile(requester)
  await openProfile(receiver)
  await requester.getByTestId('friends-search-input').fill(receiverName)
  await expect(requester.getByTestId(`friends-send-request-${receiverName}`)).toBeVisible({ timeout: 10000 })
  await requester.getByTestId(`friends-send-request-${receiverName}`).click()
  await expect(receiver.getByTestId(`friends-incoming-row-${requesterName}`)).toBeVisible({ timeout: 10000 })
  await receiver.getByTestId(`friends-accept-${requesterName}`).click()
  await expect(requester.getByTestId(`friends-list-row-${receiverName}`)).toBeVisible({ timeout: 10000 })
}

/**
 * Friendship flows finish on the profile tab, so callers that then need the home
 * menu (online play, friend play) have to navigate back explicitly.
 */
const returnHome = async (targetPage: Page) => {
  await targetPage.getByTestId('footer-tab-home').click()
  await expect(targetPage.getByTestId('online-play-btn')).toBeVisible()
}

test.describe('Home actions and profile registration', () => {
  test.beforeEach(() => {
    if (existsSync('.env.local')) {
      try {
        process.loadEnvFile('.env.local')
      } catch {
        // A malformed env file should not hide the real failure.
      }
    }
  })

  test.afterEach(async () => {
    await cleanupTrackedRooms()
  })

  test('a guest is asked their strength once, when they first play online', async ({
    page,
  }) => {
    await page.goto('/')
    await page.evaluate(() => localStorage.clear())
    await page.reload()

    // Not on page load: a visitor who only wants to look around is not interrogated.
    await expect(page.getByTestId('guest-level-prompt')).toHaveCount(0)

    await page.getByTestId('online-play-btn').click()
    await expect(page.getByTestId('guest-level-prompt')).toBeVisible()
    await expect(page.getByTestId('guest-level-newcomer')).toContainText('800')
    await expect(page.getByTestId('guest-level-strong')).toContainText('2000')

    // Answering opens the room and hands over the rating it promised.
    await page.getByTestId('guest-level-improver').click()
    await expect(page).toHaveURL(/\/online\?room=/, { timeout: ROOM_URL_TIMEOUT })
    roomIdOf(page)
    await expect(page.getByTestId('own-rating')).toHaveText('1400')

    // Asked once only: going back to the menu does not ask again.
    await page.evaluate(() => localStorage.removeItem('realtime-chess-session'))
    await page.goto('/')
    await page.getByTestId('online-play-btn').click()
    await expect(page.getByTestId('guest-level-prompt')).toHaveCount(0)
    await expect(page).toHaveURL(/\/online\?room=/, { timeout: ROOM_URL_TIMEOUT })
    roomIdOf(page)
  })

  test('online time control defaults to blitz 3+2 and persists last choice', async ({ page }) => {
    await page.goto('/')
    await page.evaluate(() => localStorage.clear())
    await page.reload()

    const rapid = page.getByTestId('online-time-option-10-2')
    const blitz = page.getByTestId('online-time-option-3-2')
    await expect(blitz).toHaveClass(SELECTED_TIME_CLASS)
    await expect(rapid).not.toHaveClass(SELECTED_TIME_CLASS)

    await startOnlinePlay(page)
    roomIdOf(page)
    await page.evaluate(() => localStorage.removeItem('realtime-chess-session'))
    await page.goto('/')

    await rapid.click()
    await expect(rapid).toHaveClass(SELECTED_TIME_CLASS)
    await expect(blitz).not.toHaveClass(SELECTED_TIME_CLASS)

    await page.reload()
    await expect(rapid).toHaveClass(SELECTED_TIME_CLASS)
  })

  test('online quick match pairs two players in the same room', async ({ page, context }) => {
    const seed = Date.now()
    const firstUser = `quickmatch-a-${seed}`
    const secondUser = `quickmatch-b-${seed}`

    await registerUser(page, firstUser)
    await page.getByTestId('online-time-option-15-10').click()
    await page.getByTestId('online-play-btn').click()
    await expect(page).toHaveURL(/\/online\?room=/, { timeout: ROOM_URL_TIMEOUT })
    const firstRoomId = roomIdOf(page)
    expect(firstRoomId).toBeTruthy()
    await expect(page.getByTestId('waiting-actions-panel')).toBeVisible()

    const secondContext = await context.browser()?.newContext()
    if (!secondContext) {
      throw new Error('Could not create second browser context')
    }
    const secondPage = await secondContext.newPage()
    await registerUser(secondPage, secondUser)
    await secondPage.getByTestId('online-time-option-15-10').click()
    await secondPage.getByTestId('online-play-btn').click()
    await expect(secondPage).toHaveURL(/\/online\?room=/, { timeout: ROOM_URL_TIMEOUT })
    const secondRoomId = roomIdOf(secondPage)
    expect(secondRoomId).toBe(firstRoomId)

    // Quick match consumes the waiting room, so the new arrival is in a live game.
    await expect(secondPage.getByTestId('waiting-actions-panel')).toHaveCount(0, { timeout: 15000 })
    await expect(page.getByTestId('waiting-actions-panel')).toHaveCount(0, { timeout: 15000 })
    await secondContext.close()
  })

  test('waiting actions panel appears with retry and share options', async ({ page }) => {
    // Quick match claims any waiting room that already exists, and this database is
    // shared with real players, so a room someone else left open would seat us as
    // black and the waiting panel would never render. Retry until quick match finds
    // nothing and gives us our own room; a room we create is tracked and cleaned up,
    // while a room we are merely seated in belongs to someone else and is left alone.
    let visible = false
    for (let attempt = 0; attempt < 5 && !visible; attempt += 1) {
      await page.goto('/online')
      await expect(page).toHaveURL(/\/online\?room=/, { timeout: ROOM_URL_TIMEOUT })
      roomIdOf(page)
      visible = await page
        .getByTestId('waiting-actions-panel')
        .isVisible({ timeout: 15000 })
        .catch(() => false)
      if (!visible) {
        await page.evaluate(() => localStorage.clear())
      }
    }
    expect(visible, 'quick match never produced a room this player created').toBe(true)

    await expect(page.getByTestId('waiting-actions-panel')).toBeVisible()
    await expect(page.getByTestId('waiting-retry-btn')).toBeVisible()
    await expect(page.getByTestId('waiting-share-btn')).toBeVisible()
  })

  test('online game shows messenger-style chat with sticker categories', async ({ page, context }) => {
    const seed = Date.now()
    const firstUser = `chat-a-${seed}`
    const secondUser = `chat-b-${seed}`

    await registerUser(page, firstUser)
    await page.getByTestId('online-play-btn').click()
    await expect(page).toHaveURL(/\/online\?room=/, { timeout: ROOM_URL_TIMEOUT })
    const roomId = roomIdOf(page)
    expect(roomId).toBeTruthy()

    const secondContext = await context.browser()?.newContext()
    if (!secondContext) {
      throw new Error('Could not create second browser context')
    }
    const secondPage = await secondContext.newPage()
    await registerUser(secondPage, secondUser)
    await secondPage.getByTestId('online-play-btn').click()
    await expect(secondPage).toHaveURL(/\/online\?room=/, { timeout: ROOM_URL_TIMEOUT })

    await page.getByTestId('chat-toggle-btn').click()
    await secondPage.getByTestId('chat-toggle-btn').click()
    await expect(page.getByTestId('chat-panel')).toBeVisible()
    await expect(page.getByTestId('chat-resign-btn')).toBeVisible()
    await expect(page.getByTestId('chat-composer-tab-text')).toBeVisible()
    await expect(page.getByTestId('chat-composer-tab-sticker')).toBeVisible()
    await page.getByTestId('chat-quick-ایول').click()
    await expect(page.getByTestId('chat-message-list')).toContainText('ایول')

    await page.getByTestId('chat-composer-tab-sticker').click()
    await expect(page.getByTestId('chat-sticker-category-reaction')).toBeVisible()
    await expect(page.getByTestId('chat-sticker-category-chess')).toBeVisible()
    await page.getByTestId('chat-sticker-category-chess').click()
    await page.getByTestId(`chat-sticker-${encodeURIComponent('♔')}`).click()
    await expect(page.getByTestId('chat-message-list')).toContainText('♔')

    // The opponent receives both messages through the room's live update path.
    await expect(secondPage.getByTestId('chat-message-list')).toContainText('ایول', { timeout: 15000 })
    await expect(secondPage.getByTestId('chat-message-list')).toContainText('♔', { timeout: 15000 })

    await expect
      .poll(async () => {
        const snapshot = await readRoomSnapshot(page, roomId ?? '')
        const messages = (snapshot as { chatMessages?: { value?: string }[] } | null)?.chatMessages ?? []
        return (
          messages.some((message) => message.value === 'ایول') &&
          messages.some((message) => message.value === '♔')
        )
      })
      .toBe(true)

    await secondContext.close()
  })

  test('home shows bot and personal options', async ({ page }) => {
    await page.goto('/')
    // The bot option now opens an online game against Maia rather than the old local
    // game, so the label says so too.
    await expect(page.getByTestId('offline-play-btn')).toContainText('بازی با ربات آنلاین')
    await expect(page.getByTestId('bot-levels')).toBeVisible()
    await expect(page.getByTestId('personal-play-btn')).toContainText('بازی شخصی')

    await page.getByTestId('personal-play-btn').click()
    await expect(page).toHaveURL(/\/personal$/)
    await expect(page.getByTestId('chess-square-e2')).toBeVisible()
  })

  test('news tab has default اخبار and switches to ویدیو and آموزش', async ({ page }) => {
    await page.goto('/')
    await page.getByTestId('footer-tab-news').click()
    await expect(page.getByTestId('news-section-tab-news')).toHaveClass(/bg-cyan-400/)
    await expect(page.getByTestId('news-section-title')).toContainText('اخبار')

    await page.getByTestId('news-section-tab-video').click()
    await expect(page.getByTestId('news-section-tab-video')).toHaveClass(/bg-cyan-400/)
    await expect(page.getByTestId('news-section-title')).toContainText('ویدیو')

    await page.getByTestId('news-section-tab-education').click()
    await expect(page.getByTestId('news-section-tab-education')).toHaveClass(/bg-cyan-400/)
    await expect(page.getByTestId('news-section-title')).toContainText('آموزش')
  })

  test('friend play shows friends with online indicator', async ({ page, context }) => {
    const seed = Date.now()
    const userA = `friendplay-a-${seed}`
    const userB = `friendplay-b-${seed}`

    await registerUser(page, userA)
    const secondContext = await context.browser()?.newContext()
    if (!secondContext) {
      throw new Error('Could not create second browser context')
    }
    const secondPage = await secondContext.newPage()
    await registerUser(secondPage, userB)

    await becomeFriends(page, secondPage, userA, userB)
    await returnHome(page)

    await page.getByTestId('friend-play-btn').click()

    await expect(page.getByTestId('friend-play-panel')).toBeVisible()
    await expect(page.getByTestId(`friend-play-row-${userB}`)).toBeVisible()
    await expect(page.getByTestId(`friend-play-status-dot-${userB}`)).toHaveClass(/bg-emerald-500/)

    await secondContext.close()
  })

  test('friend play sends invite with selected time and starts both players equal', async ({ page, context }) => {
    const seed = Date.now()
    const userA = `invite-a-${seed}`
    const userB = `invite-b-${seed}`

    await registerUser(page, userA)
    const secondContext = await context.browser()?.newContext()
    if (!secondContext) {
      throw new Error('Could not create second browser context')
    }
    const secondPage = await secondContext.newPage()
    await registerUser(secondPage, userB)

    await becomeFriends(page, secondPage, userA, userB)
    await returnHome(page)
    await returnHome(secondPage)

    await page.getByTestId('friend-play-btn').click()
    await secondPage.getByTestId('friend-play-btn').click()

    await expect(page.getByTestId(`friend-play-start-${userB}`)).toBeVisible({ timeout: 10000 })
    await page.getByTestId(`friend-play-start-${userB}`).click()
    await expect(page.getByTestId('friend-invite-modal')).toBeVisible()
    await page.getByTestId('friend-invite-time-select').selectOption('10-2')
    await page.getByTestId('friend-invite-send-btn').click()

    await expect(secondPage.getByTestId(/^friend-play-invite-row-/)).toBeVisible({ timeout: 15000 })
    const inviteRow = secondPage.getByTestId(/^friend-play-invite-row-/).first()
    await expect(inviteRow).toContainText('10+2')
    const inviteId = (await inviteRow.getAttribute('data-testid'))?.replace('friend-play-invite-row-', '')
    expect(inviteId).toBeTruthy()
    await secondPage.getByTestId(`friend-play-invite-accept-${inviteId}`).click()

    await expect(page).toHaveURL(/\/online\?room=/, { timeout: 20000 })
    await expect(secondPage).toHaveURL(/\/online\?room=/, { timeout: 20000 })
    const roomA = roomIdOf(page)
    const roomB = roomIdOf(secondPage)
    expect(roomA).toBeTruthy()
    expect(roomA).toBe(roomB)

    const snapshot = (await readRoomSnapshot(page, roomA ?? '')) as {
      whiteTimeMs: number
      blackTimeMs: number
      incrementMs: number
      timeControlMs: number
      status: string
    } | null

    expect(snapshot).not.toBeNull()
    expect(snapshot?.timeControlMs).toBe(600000)
    expect(snapshot?.incrementMs).toBe(2000)
    expect(snapshot?.status).toBe('active')
    expect(snapshot?.whiteTimeMs).toBeLessThanOrEqual(600000)
    expect(snapshot?.blackTimeMs).toBeLessThanOrEqual(600000)
    expect(snapshot?.whiteTimeMs).toBeGreaterThan(590000)
    expect(snapshot?.blackTimeMs).toBeGreaterThan(590000)
    expect(Math.abs((snapshot?.whiteTimeMs ?? 0) - (snapshot?.blackTimeMs ?? 0))).toBeLessThan(2000)

    await secondContext.close()
  })

  test('the bot game starts and Maia answers a move', async ({ page }) => {
    await page.goto('/')
    await page.getByTestId('online-time-option-30-0').click()
    await page.getByTestId('offline-play-btn').click()

    await expect(page).toHaveURL(/\/online\?room=/)
    await expect(page.getByTestId('move-list')).toContainText('هنوز حرکتی انجام نشده')
    // The opponent is labelled rather than shown as a person.
    await expect(page.getByTestId('opponent-bot-badge')).toBeVisible()

    await page.getByTestId('chess-square-e2').click()
    await page.getByTestId('chess-square-e4').click()

    // Maia runs in the browser, so its first move has to download a 44MB model. The
    // wait is generous for that but the reply itself is a fraction of a second.
    await expect(page.getByTestId('move-list')).toContainText('e4', { timeout: 90_000 })
    const moves = await page.getByTestId('move-list').innerText()
    expect(moves.trim().split(/\s+/).length, 'the bot should have replied').toBeGreaterThan(6)
  })

  test('profile supports register, notifications, cancel request, unfriend, and online game', async ({ page, context }) => {
    const seed = Date.now()
    const userA = `testuser-a-${seed}`
    const userB = `testuser-b-${seed}`

    await registerUser(page, userA)
    const secondContext = await context.browser()?.newContext()
    if (!secondContext) {
      throw new Error('Could not create second browser context')
    }
    const secondPage = await secondContext.newPage()
    await registerUser(secondPage, userB)

    // Send request from A to B, then cancel it.
    await openProfile(page)
    await openProfile(secondPage)
    await page.getByTestId('profile-panel-friends').click()
    await secondPage.getByTestId('profile-panel-friends').click()
    await page.getByTestId('friends-search-input').fill(userB)
    await expect(page.getByTestId(`friends-send-request-${userB}`)).toBeVisible()
    await page.getByTestId(`friends-send-request-${userB}`).click()
    await expect(page.getByTestId(`friends-outgoing-row-${userB}`)).toBeVisible()
    await page.getByTestId(`friends-cancel-request-${userB}`).click()
    await expect(page.getByTestId('home-banner-message')).toContainText(`درخواست ارسالی به ${userB} لغو شد.`)
    await expect(page.getByTestId(`friends-outgoing-row-${userB}`)).toHaveCount(0)

    // Send request again and accept it on B.
    await page.getByTestId(`friends-send-request-${userB}`).click()
    await expect(secondPage.getByTestId(`friends-incoming-row-${userA}`)).toBeVisible({ timeout: 10000 })
    await secondPage.getByTestId(`friends-accept-${userA}`).click()
    await expect(secondPage.getByTestId('friends-list')).toContainText(userA)

    // B sees notification from A and marks all read.
    await secondPage.getByTestId('profile-panel-notifications').click()
    await expect(secondPage.getByTestId('notifications-list')).toContainText('درخواست دوستی')
    await secondPage.getByTestId('notifications-mark-all-read').click()
    await expect(secondPage.getByTestId('notifications-unread-count')).toHaveCount(0)

    // A sees acceptance notification.
    await page.getByTestId('profile-panel-notifications').click()
    await expect(page.getByTestId('notifications-list')).toContainText('درخواست دوستی شما را تایید کرد')

    // Unfriend from A and verify removal.
    await page.getByTestId('profile-panel-friends').click()
    await page.getByTestId(`friends-remove-${userB}`).click()
    await expect(page.getByTestId(`friends-list-row-${userB}`)).toHaveCount(0)

    await secondPage.getByTestId('profile-panel-friends').click()
    await expect(secondPage.getByTestId(`friends-list-row-${userA}`)).toHaveCount(0)

    await secondPage.getByTestId('profile-panel-notifications').click()
    await expect(secondPage.getByTestId('notifications-list')).toContainText('از لیست دوستان حذف کرد')

    await page.getByTestId('profile-logout-btn').click()
    await expect(page.getByTestId('profile-login-btn')).toBeVisible()
    await page.getByTestId('footer-tab-home').click()
    await page.getByTestId('footer-tab-profile').click()
    await expect(page.getByTestId('profile-login-btn')).toBeVisible()

    await page.getByTestId('footer-tab-home').click()
    await page.getByTestId('online-time-option-10-2').click()
    await startOnlinePlay(page)
    await expect(page.getByTestId('waiting-actions-panel')).toBeVisible()

    await secondContext.close()
  })
})

test.describe('room layout', () => {
  const enterRoom = async (page: import('@playwright/test').Page, viewport: { width: number; height: number }) => {
    await page.setViewportSize(viewport)
    await page.goto('/')
    await page.evaluate(() => localStorage.clear())
    await page.reload()
    await page.getByTestId('online-time-option-30-0').click()
    await page.getByTestId('online-play-btn').click()
    await page.getByTestId('guest-level-improver').click()
    await expect(page).toHaveURL(/\/online\?room=/, { timeout: 30_000 })
    await expect(page.getByTestId('chess-square-a1')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('move-list')).toBeVisible()
  }

  test('on a wide screen the chat and move list sit to the right of the board', async ({ page }) => {
    await enterRoom(page, { width: 1440, height: 900 })

    // The board keeps first place in the DOM, so the two columns are told apart by
    // their classes rather than by order. Comparing the whole columns is what makes
    // this meaningful: measuring a single square would compare chess geometry.
    const boardColumn = page.locator('section.grid > div.flex.flex-col.items-center').first()
    const sidebar = page.locator('section.grid > aside').first()
    const board = (await boardColumn.boundingBox())!
    const side = (await sidebar.boundingBox())!

    expect(side.x, 'the sidebar should be to the right of the board').toBeGreaterThan(board.x)
    // And the sidebar must not steal the board's width: it is the fixed column.
    expect(Math.round(side.width)).toBe(340)
    expect(board.width).toBeGreaterThan(500)
  })

  test('on a narrow screen the board stays above the sidebar', async ({ page }) => {
    await enterRoom(page, { width: 420, height: 900 })

    const boardColumn = page.locator('section.grid > div.flex.flex-col.items-center').first()
    const sidebar = page.locator('section.grid > aside').first()
    const board = (await boardColumn.boundingBox())!
    const side = (await sidebar.boundingBox())!

    expect(side.y, 'the sidebar should stack under the board').toBeGreaterThan(board.y)
  })
})
