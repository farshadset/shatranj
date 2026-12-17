import { test, expect, type Page } from '@playwright/test'
import { requireDataApi } from './data-api-guard'
import { registerUserViaApi } from './register-via-api'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { adminCookieHeader, adminPassword, signInAsAdmin } from './helpers/admin'
import {
  cleanupGoogleAccounts,
  signInAsGoogleLinkedAccount,
} from './helpers/google-account'

// The news section is not launched yet, and its pipeline needs external feeds and
// the DeepSeek bridge. Its tests are opt-in so the rest of the suite stays honest.
const RUN_NEWS_TESTS = process.env.RUN_NEWS_TESTS === '1'
const newsTestSkip = () =>
  test.skip(!RUN_NEWS_TESTS, 'news tests are opt-in: RUN_NEWS_TESTS=1')

// The selected tile paints itself with the panel's custom palette (inline rgba of
// #749bbf), not an emerald token the class regex used to match.
const SELECTED_TIME_CLASS = /bg-\[rgba\(116,155,191,0\.22\)\]/
// Creating a room round-trips through Next dev compilation on a cold server, so the
// redirect is not instantaneous the way an assertion's 5s default assumes.
const ROOM_URL_TIMEOUT = 30_000

test.beforeAll(requireDataApi);

/**
 * A guest is asked their strength the first time they start an online game, which
 * is what their starting Elo rating is based on. The prompt only shows for a
 * signed-out player, so tests that reach online play without an account have to
 * answer it before the room opens.
 */
const answerLevelPromptIfShown = async (targetPage: Page) => {
  const prompt = targetPage.getByTestId('guest-level-prompt')
  // The question can open a beat after the click — a signed-in player's answer
  // waits for the account's rating key — so it is raced against the room rather
  // than read once. An established account pays nothing when the room wins.
  await Promise.race([
    prompt.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => {}),
    targetPage.waitForURL(/\/online\?room=/, { timeout: 5_000 }).catch(() => {}),
  ])
  if (await prompt.isVisible().catch(() => false)) {
    await targetPage.getByTestId('guest-level-improver').click()
    await prompt.waitFor({ state: 'detached', timeout: 10_000 }).catch(() => {})
  }
}

const startOnlinePlay = async (targetPage: Page) => {
  // The tiles start directly now (the old start button is gone), so the helper
  // presses the default pool to keep its remembered-control meaning.
  await targetPage.getByTestId('online-time-option-3-2').click()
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
 * Profiles created by these tests, removed once each test is done.
 *
 * Registered users were never cleaned up, and the cost was not visible until it
 * was: the profile store persists by rewriting the whole graph, so every
 * registration upserted every user in the table and deleted and rewrote every
 * friendship, invite and notification row. The table filled with test accounts —
 * all 651 rows in it were test residue — and registration went from instant to
 * taking half a minute, which blew the assertions here and had nothing to do with
 * the feature under test.
 *
 * One delete, because the schema cascades. Every foreign key from friendships,
 * game_invites and profile_notifications onto profiles is ON DELETE CASCADE, so
 * naming the children was redundant — and worse than redundant: PostgREST ANDs
 * separate query parameters, so the "delete the friendship rows naming either of
 * these ids" filter was written as an AND and matched almost nothing. It deleted
 * nothing, and the rows it failed to remove were then the reason the profile
 * delete did not happen either. The whole cascade is expressed by the parent.
 */
const trackedProfiles = new Set<string>()

/**
 * The profile id for a username, derived the same way the store derives it.
 *
 * The API does not hand this back, so the tests have to recompute it to find the
 * rows a registration created. Mirrored from stableProfileId in
 * src/lib/profile/supabase-persistence.ts rather than approximated: the digest is
 * truncated to sixteen bytes and the version and variant nibbles are rewritten, so
 * anything that hashes the whole digest lands on a different id and deletes
 * nothing while still reporting success.
 */
const profileIdFor = (username: string): string => {
  const bytes = Buffer.from(
    createHash('sha256')
      .update(`chillichess:profile:${username.trim().toLowerCase()}`)
      .digest()
      .subarray(0, 16)
  )
  bytes[6] = (bytes[6] & 0x0f) | 0x50
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

const cleanupTrackedProfiles = async () => {
  const usernames = [...trackedProfiles]
  trackedProfiles.clear()
  const url = supabaseEnv('SUPABASE_URL')
  const key = supabaseEnv('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key || usernames.length === 0) {
    return
  }
  const ids = usernames.map(profileIdFor).join(',')
  try {
    await globalThis.fetch(`${url}/rest/v1/profiles?id=in.(${ids})`, {
      method: 'DELETE',
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(30_000),
    })
  } catch (error) {
    console.warn('[cleanup] failed to delete profiles', error)
  }
}

/**
 * The per-category Elo rows a test seeded, removed with the rest.
 *
 * `player_category_ratings` is keyed by text (`u:<rating key>`) rather than by a
 * foreign key, so deleting the profile does not take these with it — and the seed
 * that moves a card's number writes all four categories for one account. They are
 * tracked by key because the key is not derivable from the username.
 */
const trackedCategoryKeys = new Set<string>()

const cleanupTrackedCategoryRatings = async () => {
  const keys = [...trackedCategoryKeys]
  trackedCategoryKeys.clear()
  const url = supabaseEnv('SUPABASE_URL')
  const key = supabaseEnv('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key || keys.length === 0) {
    return
  }
  try {
    await globalThis.fetch(
      `${url}/rest/v1/player_category_ratings?player_key=in.(${keys.join(',')})`,
      {
        method: 'DELETE',
        headers: { apikey: key, Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(30_000),
      },
    )
  } catch (error) {
    console.warn('[cleanup] failed to delete player_category_ratings', error)
  }
}

/**
 * The room snapshot endpoint is token-gated: a bare `fetch` from the page returns
 * 401, so any assertion that inspects server state has to reuse the session the app
 * already persisted — under the room's own key, which is where every seat is
 * written since sessions went one-per-room.
 */
const readRoomSnapshot = (targetPage: Page, roomId: string) =>
  targetPage.evaluate(async (id) => {
    const raw = localStorage.getItem(`realtime-chess-session:${id}`)
    const token = raw ? ((JSON.parse(raw) as { session?: { token?: string } }).session?.token ?? '') : ''
    const response = await fetch(`/api/chess/rooms/${id}`, { headers: { 'x-room-token': token } })
    const payload = await response.json()
    return payload.snapshot ?? null
  }, roomId)

/**
 * Navigates by whichever nav is on screen. The layout hook paints the footer
 * first and switches a beat later, so a click decided during that first paint
 * can land on a bar that is already gone; the settled state decides instead —
 * on a desktop viewport that is the rail, on a phone the bar, which is the
 * only nav the phone has.
 */
const navToTab = async (targetPage: Page, tab: string) => {
  // The two bars name the home tab differently: the rail calls it the game
  // tab, the bar keeps "home".
  const sidebarId = tab === 'home' ? 'game' : tab
  const sidebar = targetPage.getByTestId(`sidebar-item-${sidebarId}`)
  const footer = targetPage.getByTestId(`footer-tab-${tab}`)
  for (let waited = 0; waited < 15_000; waited += 250) {
    const sidebarUp = await sidebar.isVisible().catch(() => false)
    const footerUp = await footer.isVisible().catch(() => false)
    if (sidebarUp && !footerUp) {
      await sidebar.click()
      return
    }
    if (footerUp && !sidebarUp) {
      await footer.click()
      return
    }
    await targetPage.waitForTimeout(250)
  }
  throw new Error(`neither nav for ${tab} settled on screen`)
}

const registerUser = async (targetPage: Page, username: string, password = 'secret123') => {
  trackedProfiles.add(username.trim().toLowerCase())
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
  await registerUserViaApi(targetPage, username, password)
  await navToTab(targetPage, 'home')
}

const openProfile = async (targetPage: Page) => {
  await navToTab(targetPage, 'profile')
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
  // The profile section keeps its own inner tabs now: the search box lives under
  // the friends tab, not the overview the section opens on.
  await requester.getByTestId('profile-tab-friends').click()
  await receiver.getByTestId('profile-tab-friends').click()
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
  await navToTab(targetPage, 'home')
  await expect(targetPage.getByTestId('online-time-option-3-2')).toBeVisible()
}

test.afterAll(cleanupGoogleAccounts)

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
    await cleanupTrackedCategoryRatings()
    await cleanupTrackedProfiles()
  })

  test('a guest is asked their strength once, when they first play online', async ({
    page,
  }) => {
    await page.goto('/')
    await page.evaluate(() => localStorage.clear())
    await page.reload()

    // Not on page load: a visitor who only wants to look around is not interrogated.
    await expect(page.getByTestId('guest-level-prompt')).toHaveCount(0)

    await page.getByTestId('online-time-option-3-2').click()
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
    await page.getByTestId('online-time-option-3-2').click()
    await expect(page.getByTestId('guest-level-prompt')).toHaveCount(0)
    await expect(page).toHaveURL(/\/online\?room=/, { timeout: ROOM_URL_TIMEOUT })
    roomIdOf(page)
  })

  test('a login sent before the storage answer still goes through', async ({
    page,
  }) => {
    const user = `early-${String(Date.now()).slice(-8)}`
    trackedProfiles.add(user)

    // The account exists already; the form under test is login.
    const created = await page.request.post('/api/profile/register', {
      data: { username: user, password: 'secret123', confirmPassword: 'secret123' },
    })
    expect(created.ok()).toBeTruthy()

    // Hold the health answer the page asks for at mount. The form used to keep
    // that one answer forever, so a reader who submitted inside this window was
    // refused with the storage-unavailable toast while the backend was fine.
    await page.route(/\/api\/profile\?action=health/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 6_000))
      await route.continue()
    })

    await page.goto('/')
    await page.evaluate(() => localStorage.clear())
    await page.reload()
    await navToTab(page, 'profile')
    await page.getByTestId('profile-name-input').fill(user)
    await page.getByTestId('profile-password-input').fill('secret123')
    await page.getByTestId('profile-login-btn').click()

    await expect(page.getByTestId('profile-username-value')).toContainText(user, {
      timeout: 30_000,
    })
    await expect(page.getByText('ذخیره‌سازی پایدار حساب کاربری')).toHaveCount(0)
  })

  test('a fresh account is asked the same question, and the answer is its rating', async ({
    page,
    context,
  }) => {
    const seed = Date.now()
    const user = `freshask-${seed}`

    await registerUser(page, user)

    // Not before online play: the question belongs to starting a rated game.
    await expect(page.getByTestId('guest-level-prompt')).toHaveCount(0)

    await page.getByTestId('online-time-option-3-2').click()
    await expect(page.getByTestId('guest-level-prompt')).toBeVisible()
    await page.getByTestId('guest-level-improver').click()
    await expect(page).toHaveURL(/\/online\?room=/, { timeout: ROOM_URL_TIMEOUT })
    const roomId = roomIdOf(page)
    expect(roomId).toBeTruthy()
    await expect(page.getByTestId('own-rating')).toHaveText('1400')
    await expect(page.getByTestId('waiting-actions-panel')).toBeVisible()

    // The promise the question made: the account's rating is the answer.
    const rating = await page.evaluate(async (name: string) => {
      const response = await fetch(`/api/profile/rating?username=${name}`)
      if (!response.ok) return null
      const payload = await response.json()
      return payload?.rating ?? null
    }, user)
    expect(rating).toBe(1400)

    await context.close()
  })

  test('the profile cards read again when the player comes back to the tab', async ({
    page,
  }) => {
    const seed = Date.now()
    const user = `cards-${seed}`

    await registerUser(page, user)

    // The cards live on the profile panel, so that is where they are looked at.
    await navToTab(page, 'profile')
    await expect(page.getByTestId('profile-rating-blitz')).toHaveText('1200')

    // Switching to the panel reads it too, and that read has to be over before the
    // rating moves underneath it — otherwise the test would be asserting on an
    // in-flight answer rather than on the page knowing nothing yet.
    await page.waitForTimeout(1_700)

    const ratingKey = await page.evaluate(async (name: string) => {
      const response = await fetch(`/api/profile/rating?username=${encodeURIComponent(name)}`)
      if (!response.ok) return null
      const payload = await response.json()
      return typeof payload?.ratingKey === 'string' ? payload.ratingKey : null
    }, user)
    expect(ratingKey).toBeTruthy()
    trackedCategoryKeys.add(`u:${ratingKey}`)

    // The score of a game that finished while this page was open, arriving the
    // same way it does in play: the database moves and the page does not.
    const seeded = await page.evaluate(async (key: string) => {
      const response = await fetch('/api/profile/rating', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ratingKey: key, rating: 1560 }),
      })
      return response.ok
    }, ratingKey as string)
    expect(seeded).toBe(true)
    await expect(page.getByTestId('profile-rating-blitz')).toHaveText('1200')

    // Coming back to the tab is the arrival the cards wait for. One focus can
    // land inside the panel's 1.5s arrival throttle — a social read re-stamps
    // it — so the arrival is offered again until the cards take it.
    await expect
      .poll(
        async () => {
          await page.evaluate(() => window.dispatchEvent(new Event('focus')))
          await page.waitForTimeout(400)
          return (await page.getByTestId('profile-rating-blitz').textContent())?.trim()
        },
        { timeout: 12_000, intervals: [1_600] },
      )
      .toBe('1560')
  })

  test('the profile keeps the sync screen in its own tab', async ({ page }) => {
    const user = `synctab-${Date.now()}`
    await registerUser(page, user)

    let authorizeReturnTo: string | null = null
    await page.route(/\/api\/sync$/, async (route) => {
      if (route.request().method() !== 'POST') {
        await route.continue()
        return
      }
      const body = route.request().postDataJSON()
      if (body.action === 'lichess-authorize') {
        authorizeReturnTo = body.returnTo ?? null
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ authorizationUrl: 'https://lichess.org/oauth?state=test' }),
        })
        return
      }
      await route.continue()
    })
    await page.route('https://lichess.org/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>lichess</body></html>' })
    )

    await openProfile(page)

    await expect(page.getByTestId('profile-tab-sync')).toBeVisible()
    await page.getByTestId('profile-tab-sync').click()

    await expect(page.getByTestId('profile-tab-sync')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('sync-page')).toBeVisible()
    await expect(page.getByTestId('sync-provider-panel-lichess')).toBeVisible()
    await expect(page.getByTestId('sync-provider-tab-chesscom')).toBeVisible()

    // The embedded screen must not bring the standalone page's rail with it.
    await expect(page.getByTestId('home-sidebar')).toHaveCount(1)

    await page.getByTestId('sync-link-lichess-btn').click()
    await expect.poll(() => authorizeReturnTo).toBe('/?tab=profile&panel=sync')
    await page.waitForURL(/lichess\.org/)
  })

  test('a lichess return lands back on the profile sync tab', async ({ page }) => {
    const user = `syncback-${Date.now()}`
    await registerUser(page, user)

    await page.goto('/?tab=profile&panel=sync&linked=lichess&account=test')

    await expect(page.getByTestId('profile-tab-sync')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('sync-page')).toBeVisible()
    await expect(page.getByTestId('app-toast-message')).toContainText('حساب lichess متصل شد')
    await expect(page).toHaveURL(/\?tab=profile&panel=sync$/)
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
    test.slow()
    // Eight digits keep the name inside USERNAME_MAX_LENGTH: the prefixes are
    // 13 characters and the registration field silently truncates at 24.
    const seed = String(Date.now()).slice(-8)
    const firstUser = `quickmatch-a-${seed}`
    const secondUser = `quickmatch-b-${seed}`

    await registerUser(page, firstUser)
    await page.getByTestId('online-time-option-15-10').click()
    await answerLevelPromptIfShown(page)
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
    await answerLevelPromptIfShown(secondPage)
    await expect(secondPage).toHaveURL(/\/online\?room=/, { timeout: ROOM_URL_TIMEOUT })
    const secondRoomId = roomIdOf(secondPage)
    expect(secondRoomId).toBe(firstRoomId)

    // Quick match consumes the waiting room, so the new arrival is in a live game.
    await expect(secondPage.getByTestId('waiting-actions-panel')).toHaveCount(0, { timeout: 15000 })
    await expect(page.getByTestId('waiting-actions-panel')).toHaveCount(0, { timeout: 15000 })
    await secondContext.close()
  })

  /**
   * A waiting room is a search, not a place: another page is not pulled into
   * it, and pressing play there starts a fresh search that supersedes it.
   */
  test('a waiting room does not take the next page into it', async ({ page, context }) => {
    test.slow()
    const seed = String(Date.now()).slice(-8)
    await registerUser(page, `rejoin-${seed}`)
    await page.getByTestId('online-time-option-15-10').click()
    await answerLevelPromptIfShown(page)
    await expect(page).toHaveURL(/\/online\?room=/, { timeout: ROOM_URL_TIMEOUT })
    const roomId = roomIdOf(page)
    expect(roomId).toBeTruthy()

    const second = await context.newPage()
    await second.goto('/')
    // Long enough for a redirect, if there were one.
    await second.waitForTimeout(2500)
    expect(new URL(second.url()).pathname).toBe('/')

    await second.getByTestId('online-time-option-15-10').click()
    await answerLevelPromptIfShown(second)
    await expect(second).toHaveURL(/\/online\?room=/, { timeout: ROOM_URL_TIMEOUT })
    const secondRoomId = roomIdOf(second)
    expect(secondRoomId).not.toBe(roomId)
    await second.close()
    // Closing the tab loses the note that would withdraw its search, so the
    // row is cleaned up here - a leftover room on this clock would be claimed
    // by the next test's quick match.
    await deleteRooms([roomId, secondRoomId].filter((id): id is string => Boolean(id)))
  })

  /**
   * Leaving a running real-time game is the forfeit itself, so the navigation out
   * of the room is held behind the guard question. The leaving player resigns
   * first, the result is recorded, and only then does the address change.
   */
  test('leaving a running game asks first, and leaving is the forfeiture', async ({ page, context }) => {
    test.setTimeout(240_000)
    // Registration happens on the phone bar, which is the only place the tab
    // buttons exist; the first seat is then widened so its way out is the rail.
    await page.setViewportSize({ width: 390, height: 844 })
    const seed = String(Date.now()).slice(-8)
    const firstUser = `leave-guard-a-${seed}`
    const secondUser = `leave-guard-b-${seed}`
    const url = supabaseEnv('SUPABASE_URL')
    const key = supabaseEnv('SUPABASE_SERVICE_ROLE_KEY')
    if (!url || !key) {
      test.skip()
      return
    }
    const headers = { apikey: key, Authorization: `Bearer ${key}` }
    const readRow = async () => {
      const response = await fetch(
        `${url}/rest/v1/games?room_id=eq.${roomId}&select=fen,status,winner,draw_reason`,
        { headers, signal: AbortSignal.timeout(30_000) }
      )
      expect(response.ok).toBe(true)
      const rows: Array<{ fen: string, status: string, winner: string | null, draw_reason: string | null }> = await response.json()
      expect(rows.length).toBe(1)
      return rows[0]
    }
    const boardOf = async () => (await readRow()).fen.split(' ')[0]
    const expectBoard = async (part: string, timeout = 20_000) => {
      await expect.poll(boardOf, { timeout, intervals: [500] }).toContain(part)
    }

    await registerUser(page, firstUser)
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.getByTestId('online-time-option-15-10').click()
    await answerLevelPromptIfShown(page)
    await expect(page).toHaveURL(/\/online\?room=/, { timeout: ROOM_URL_TIMEOUT })
    const roomId = roomIdOf(page)
    expect(roomId).toBeTruthy()

    // The second player arrives from a phone-sized context, so the resign path
    // here is the tab bar rather than the rail.
    const secondContext = await context.browser()?.newContext({ viewport: { width: 390, height: 844 } })
    if (!secondContext) {
      throw new Error('Could not create second browser context')
    }
    const secondPage = await secondContext.newPage()
    await registerUser(secondPage, secondUser)
    await secondPage.getByTestId('mobile-online-time-option-15-10').click()
    await answerLevelPromptIfShown(secondPage)
    await expect(secondPage).toHaveURL(new RegExp(`room=${roomId}`), { timeout: ROOM_URL_TIMEOUT })
    await expect(secondPage.getByTestId('waiting-actions-panel')).toHaveCount(0, { timeout: 15000 })
    await expect(page.getByTestId('waiting-actions-panel')).toHaveCount(0, { timeout: 15000 })
    expect(roomIdOf(secondPage)).toBe(roomId)

    // The guard's forfeit only counts once a game is actually being played:
    // giving up inside the opening is an abort instead. Two real moves are made
    // first. Which seat is white is not known here, so one player tries the pawn
    // move — if the board never moves, that click was black clicking nothing and
    // the other player is white.
    const initialBoard = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR'
    const pawnMove = async (target: Page) => {
      await target.getByTestId('chess-square-e2').click()
      await target.getByTestId('chess-square-e4').click()
    }
    const boardMovesOn = async () => (await boardOf()) !== initialBoard
    const whenTrue = async (
      predicate: () => Promise<boolean>,
      timeout = 10_000,
    ): Promise<boolean> => {
      const deadline = Date.now() + timeout
      while (Date.now() < deadline) {
        if (await predicate()) return true
        await page.waitForTimeout(400)
      }
      return false
    }

    // A black seat clicking e2 clicks an opposing piece, which is nothing — so
    // the attempt is harmless whichever seat `page` holds.
    await pawnMove(page)
    let whiteSide: Page
    if (await whenTrue(boardMovesOn)) {
      whiteSide = page
    } else {
      whiteSide = secondPage
    }
    await pawnMove(whiteSide)
    expect(await whenTrue(boardMovesOn), 'no seat managed the first pawn move').toBe(true)
    await expectBoard('4P3')
    const blackSide = whiteSide === page ? secondPage : page
    const blackMove = async (target: Page) => {
      await target.getByTestId('chess-square-e7').click()
      await target.getByTestId('chess-square-e5').click()
    }
    // The mover's next click is only legal once their client has applied the
    // opponent's move; the database landing first is not the same moment.
    await expect(blackSide.getByTestId('chess-square-e4')).toHaveAttribute(
      'data-last-move',
      'true',
      { timeout: 15_000 },
    )
    await blackMove(blackSide)
    await expectBoard('4p3/4P3')

    // The phone bar asks first too.
    await secondPage.getByTestId('footer-tab-home').click()
    await expect(secondPage.getByTestId('leave-guard-modal')).toBeVisible()
    await expect(secondPage.getByTestId('leave-guard-message')).toContainText('از بازی خارج می‌شوید؟')
    await expect(secondPage.getByTestId('leave-guard-note')).toContainText('تسلیم')
    await secondPage.getByTestId('leave-guard-stay').click()
    await expect(secondPage.getByTestId('leave-guard-modal')).toHaveCount(0)
    await expect(secondPage).toHaveURL(new RegExp(`room=${roomId}`))

    // Browser Back asks too: the room keeps a history entry of its own, so a
    // back press only pops that entry and the question opens.
    await page.evaluate(() => window.history.back())
    await expect(page.getByTestId('leave-guard-modal')).toBeVisible()
    await page.getByTestId('leave-guard-stay').click()
    await expect(page.getByTestId('leave-guard-modal')).toHaveCount(0)
    await expect(page).toHaveURL(new RegExp(`room=${roomId}`))

    // The rail asks, and "yes" settles the game before going anywhere.
    await page.getByTestId('sidebar-item-game').click()
    await expect(page.getByTestId('leave-guard-modal')).toBeVisible()
    await page.getByTestId('leave-guard-leave').click()
    await expect(page.getByTestId('online-time-option-3-2')).toBeVisible({ timeout: 30_000 })
    await expect
      .poll(async () => (await readRow()).status, { timeout: 20_000 })
      .not.toBe('active')
    const finished = await readRow()
    expect(finished.winner).toBeTruthy()
    expect(finished.draw_reason).toContain('resigned')

    await secondContext.close()
  })

  /**
   * Giving up inside the opening is not a forfeit: neither side has really
   * played, so leaving asks nothing and the game ends with no result.
   */
  test('leaving before the opening aborts without asking and without a winner', async ({
    page,
    context,
  }) => {
    test.setTimeout(240_000)
    const seed = String(Date.now()).slice(-8)
    const firstUser = `opening-a-${seed}`
    const secondUser = `opening-b-${seed}`
    const url = supabaseEnv('SUPABASE_URL')
    const key = supabaseEnv('SUPABASE_SERVICE_ROLE_KEY')
    if (!url || !key) {
      test.skip()
      return
    }
    const headers = { apikey: key, Authorization: `Bearer ${key}` }

    await registerUser(page, firstUser)
    await page.getByTestId('online-time-option-15-10').click()
    await answerLevelPromptIfShown(page)
    await expect(page).toHaveURL(/\/online\?room=/, { timeout: ROOM_URL_TIMEOUT })
    const roomId = roomIdOf(page)
    expect(roomId).toBeTruthy()

    const secondContext = await context.browser()?.newContext({ viewport: { width: 390, height: 844 } })
    if (!secondContext) {
      throw new Error('Could not create second browser context')
    }
    const secondPage = await secondContext.newPage()
    await registerUser(secondPage, secondUser)
    await secondPage.getByTestId('mobile-online-time-option-15-10').click()
    await answerLevelPromptIfShown(secondPage)
    await expect(secondPage).toHaveURL(new RegExp(`room=${roomId}`), { timeout: ROOM_URL_TIMEOUT })
    await expect(secondPage.getByTestId('waiting-actions-panel')).toHaveCount(0, { timeout: 15000 })

    // No move has been made: leaving goes straight out, with no question.
    await secondPage.getByTestId('footer-tab-home').click()
    await expect(secondPage.getByTestId('leave-guard-modal')).toHaveCount(0)
    await expect(secondPage).not.toHaveURL(new RegExp(`room=${roomId}`), { timeout: 30_000 })

    // The game is aborted, not decided: no winner, no loser, no rating.
    const readRow = async () => {
      const response = await fetch(
        `${url}/rest/v1/games?room_id=eq.${roomId}&select=status,winner,draw_reason`,
        { headers, signal: AbortSignal.timeout(30_000) }
      )
      const rows: Array<{ status: string; winner: string | null; draw_reason: string | null }> =
        await response.json()
      return rows[0]
    }
    await expect
      .poll(async () => (await readRow())?.status, { timeout: 30_000 })
      .toBe('draw')
    const finished = await readRow()
    expect(finished.winner).toBeNull()
    expect(finished.draw_reason).toContain('opening conceded')

    await secondContext.close()
  })

  test('waiting actions panel appears with bot option and no retry button', async ({ page }) => {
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
    // The page renews and repairs the search itself; there is no retry button.
    await expect(page.getByTestId('waiting-retry-btn')).toHaveCount(0)
    await expect(page.getByTestId('waiting-share-btn')).toHaveCount(0)

    // Closing the panel minimizes the search rather than ending it: the panel
    // goes away, the room stays, and the opponent strip carries the countdown.
    await page.getByTestId('waiting-close-btn').click()
    await expect(page.getByTestId('waiting-actions-panel')).toHaveCount(0)
    await expect(page.getByTestId('opponent-search-progress')).toBeVisible()
    await expect(page.getByTestId('opponent-name')).toContainText('در انتظار حریف')
  })

  test('the sidebar shows either the chat or the move history, never both', async ({ page, context }) => {
    test.slow()
    const seed = Date.now()
    const firstUser = `tabs-a-${seed}`
    const secondUser = `tabs-b-${seed}`

    await registerUser(page, firstUser)
    await page.getByTestId('online-time-option-3-2').click()
    await answerLevelPromptIfShown(page)
    await expect(page).toHaveURL(/\/online\?room=/, { timeout: ROOM_URL_TIMEOUT })

    const secondContext = await context.browser()?.newContext()
    if (!secondContext) {
      throw new Error('Could not create second browser context')
    }
    const secondPage = await secondContext.newPage()
    await registerUser(secondPage, secondUser)
    await secondPage.getByTestId('online-time-option-3-2').click()
    await answerLevelPromptIfShown(secondPage)
    await expect(secondPage).toHaveURL(/\/online\?room=/, { timeout: ROOM_URL_TIMEOUT })

    // The panel is one space, so it opens on the moves: a game is read by its moves
    // first, and the chat is one click away.
    await expect(page.getByTestId('move-list')).toBeVisible()
    await expect(page.getByTestId('chat-panel')).toBeHidden()

    await page.getByTestId('chat-toggle-btn').click()
    await expect(page.getByTestId('chat-panel')).toBeVisible()
    await expect(page.getByTestId('move-list')).toBeHidden()

    await page.getByTestId('history-toggle-btn').click()
    await expect(page.getByTestId('move-list')).toBeVisible()
    await expect(page.getByTestId('chat-panel')).toBeHidden()
  })

  test('online game shows messenger-style chat with sticker categories', async ({ page, context }) => {
    test.slow()
    const seed = Date.now()
    const firstUser = `chat-a-${seed}`
    const secondUser = `chat-b-${seed}`

    await registerUser(page, firstUser)
    await page.getByTestId('online-time-option-3-2').click()
    await answerLevelPromptIfShown(page)
    await expect(page).toHaveURL(/\/online\?room=/, { timeout: ROOM_URL_TIMEOUT })
    const roomId = roomIdOf(page)
    expect(roomId).toBeTruthy()

    const secondContext = await context.browser()?.newContext()
    if (!secondContext) {
      throw new Error('Could not create second browser context')
    }
    const secondPage = await secondContext.newPage()
    await registerUser(secondPage, secondUser)
    await secondPage.getByTestId('online-time-option-3-2').click()
    await answerLevelPromptIfShown(secondPage)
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
    // The ladder page is still reachable at /bot; the sidebar entry into it is gone,
    // so a direct navigation is what remains to check the page itself.
    await page.goto('/bot')
    await expect(page).toHaveURL(/\/bot$/)
    await expect(page.getByTestId('bot-level-picker')).toBeVisible()

    // Personal play asks for a clock first; choosing one is what opens the board.
    await page.goto('/')
    await expect(page.getByTestId('personal-play-btn')).toContainText('بازی شخصی')
    await page.getByTestId('personal-play-btn').click()
    await expect(page).toHaveURL(/\/personal\/setup$/)
    await page.getByTestId('personal-time-option-10-0').click()
    await expect(page).toHaveURL(/\/personal\?minutes=10&increment=0$/)
    await expect(page.getByTestId('chess-square-e2')).toBeVisible()

    await page.setViewportSize({ width: 430, height: 900 })
    await page.goto('/')
    await expect(page.getByTestId('mobile-offline-play-btn')).toContainText('بازی با ربات')
    await page.getByTestId('mobile-offline-play-btn').click()
    await expect(page).toHaveURL(/\/bot$/)
    await expect(page.getByTestId('bot-level-picker')).toBeVisible()

    await page.goto('/')
    await expect(page.getByTestId('mobile-personal-play-btn')).toContainText('بازی شخصی')
    await page.getByTestId('mobile-personal-play-btn').click()
    await expect(page).toHaveURL(/\/personal\/setup$/)
    await page.getByTestId('personal-mobile-time-option-10-0').click()
    await expect(page).toHaveURL(/\/personal\?minutes=10&increment=0$/)
    await expect(page.getByTestId('chess-square-e2')).toBeVisible()
  })

  // The reader's news is announced but not open yet: a nobody who opens it sees a
  // «به زودی» screen, and the feed itself is kept behind the administrator cookie. What
  // stays closed in every case is the desk that decides what the page shows — the pages
  // under `/admin/news` and that API, which still bounce a visitor to the sign-in form,
  // because publishing is the administrator's decision.
  // These are the tests that actually cover that guard: every other news test signs in
  // first and would pass just as happily if the guard were not there.
  test('the news desk is closed to everyone who is not signed in; the reader page shows coming soon', async ({ page, request }) => {
    newsTestSkip()
    // Typed straight into the address. The reader page is deliberately NOT redirected:
    // what a nobody sees there is the coming-soon screen.
    await page.goto('/news')
    await expect(page).toHaveURL(/\/news$/)
    await expect(page.getByTestId('news-coming-soon')).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('[data-testid="news-page"]')).toHaveCount(0)

    // The desk is the guarded surface, and so is everything it can do.
    await page.goto('/admin/news')
    await expect(page).toHaveURL(/\/admin\?next=/)
    // A configured desk asks for the password; an unconfigured one says so. Both
    // are a closed door — what must never be on screen is the desk itself.
    await expect(
      page.getByTestId('admin-login-form').or(page.getByTestId('admin-not-configured')),
    ).toBeVisible()
    for (const path of ['/api/admin/news', '/api/admin/news/backfill']) {
      const response = await request.get(path)
      expect(response.status(), `${path} must be refused`).toBe(401)
    }

    // The reader's API answers a nobody with the list it has — empty or not — rather
    // than with a lock. Publishing decides what is in it, not who may ask.
    expect((await request.get('/api/news')).status()).toBe(200)
    expect((await request.get('/api/news/article?slug=x')).status()).toBe(404)
  })

  test('the news link is drawn for everybody', async ({ page }) => {
    newsTestSkip()
    // The page announces itself as coming soon and the desk is guarded, so a link a
    // visitor can follow is the honest kind: it leads to the news page's «به زودی»
    // screen. What is not drawn for a visitor is nothing — the desk lives under /admin.
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/')
    await expect(page.getByTestId('sidebar-item-news')).toBeVisible()

    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
    await expect(page.getByTestId('footer-tab-news')).toBeVisible()
  })

  // A guard whose cookie can be forged is not a guard, so the ways of getting one without
  // the password are checked directly against the desk's API — the reader's own API is
  // deliberately open, so a locked-looking response there would prove nothing.
  test('the news cookie cannot be forged or stretched', async ({ page, request }) => {
    newsTestSkip()
    test.skip(!adminPassword(), 'ADMIN_PASSWORD is not configured')
    const cookie = await adminCookieHeader(page)
    expect(cookie).not.toBe('chilli-admin=')

    // A signature that is not the one this server would write.
    const tampered = await request.get('/api/admin/news', {
      headers: { cookie: 'chilli-admin=99999999999999.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' },
    })
    expect(tampered.status()).toBe(401)

    // A real expiry with the signature replaced, which is what moving the clock on the
    // cookie itself would look like. The timestamp is inside the signature, so a longer
    // one does not verify.
    const genuine = cookie.replace('chilli-admin=', '')
    const [expiry] = genuine.split('.')
    const stretched = await request.get('/api/admin/news', {
      headers: { cookie: `chilli-admin=${Number(expiry) + 10 * 365 * 24 * 3600 * 1000}.${genuine.split('.')[1]}` },
    })
    expect(stretched.status()).toBe(401)

    // Nothing at all, and the empty value a cleared cookie leaves behind.
    for (const value of ['', 'nonsense', genuine.split('.')[0]]) {
      const response = await request.get('/api/admin/news', { headers: { cookie: `chilli-admin=${value}` } })
      expect(response.status(), `"${value}" must be refused`).toBe(401)
    }
  })

  test('a wrong password is refused and the right one opens the section', async ({ page }) => {
    newsTestSkip()
    test.skip(!adminPassword(), 'ADMIN_PASSWORD is not configured')
    await page.goto('/admin')
    await page.getByTestId('admin-password-input').fill('definitely-not-the-password')
    await page.getByTestId('admin-login-submit').click()
    await expect(page.getByTestId('admin-login-error')).toBeVisible()
    // Still on the sign-in page, with no cookie granted.
    await expect(page).toHaveURL(/\/admin/)
    expect((await page.context().cookies()).some((c) => c.name === 'chilli-admin')).toBe(false)

    await signInAsAdmin(page)
    await expect(page.getByTestId('news-page')).toBeVisible()

    // Signing out takes the cookie away again, so the control has to undo what signing in
    // did — and the link has to go with it, or the page looks like it did nothing.
    await page.getByTestId('admin-signout-btn').click()
    await expect(page).toHaveURL(/\/admin/)
    expect((await page.context().cookies()).some((c) => c.name === 'chilli-admin')).toBe(false)
    await page.goto('/')
    // The news destination is public now; signing out only takes the admin cookie.
    await expect(page.getByTestId('sidebar-item-news')).toBeVisible()
  })

  // The sign-in page carries a `next` so signing in returns the reader to where they were
  // headed. It has to be a path on this site and nothing else, or the sign-in page becomes
  // a way of sending anyone anywhere they like wearing this site's name.
  test('signing in only ever returns to a path on this site', async ({ page }) => {
    newsTestSkip()
    test.skip(!adminPassword(), 'ADMIN_PASSWORD is not configured')
    // Taken after the first navigation: the page starts on about:blank, which has no host
    // to compare against.
    await page.goto('/admin?next=https://evil.example.com/steal')
    const base = new URL(page.url()).host

    for (const next of ['https://evil.example.com/steal', '//evil.example.com/steal']) {
      // Signed out before each case: a browser still holding the cookie is shown the
      // "already signed in" panel instead of the form, and this is about the form.
      await page.context().clearCookies()
      await page.goto(`/admin?next=${encodeURIComponent(next)}`)
      await expect(page.getByTestId('admin-login-form')).toBeVisible()

      await page.getByTestId('admin-password-input').fill(supabaseEnv('ADMIN_PASSWORD'))
      await page.getByTestId('admin-login-submit').click()
      await page.waitForURL(/\/news$/)

      // Same host, so nothing was forwarded to anywhere else.
      expect(new URL(page.url()).host).toBe(base)
    }
  })

  // News is its own page rather than a section of the home screen, so both the phone's
  // bottom bar and the desktop rail have to navigate rather than switch a tab. The
  // scraping and translation behind it are covered by the API route's own tests; what this
  // asserts is that the destination exists and is wired to it.
  //
  // The two controls are checked at two widths because exactly one of them is on screen
  // at a time: the bar is hidden from the `lg` breakpoint up, and the rail is hidden below
  // it. Checking one at the other's width waits for an element that is never rendered.
  test('news opens the news page from the phone bar and the desktop rail', async ({ page }) => {
    newsTestSkip()
    // The destination is drawn for everybody; the feed itself is still the
    // administrator's, so a visitor lands on the «به زودی» screen. What this
    // asserts is that both controls point at that page.
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
    await page.getByTestId('footer-tab-news').click()
    await expect(page).toHaveURL(/\/news$/)
    await expect(page.getByTestId('news-coming-soon')).toBeVisible({ timeout: 30_000 })

    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/')
    await page.getByTestId('sidebar-item-news').click()
    await expect(page).toHaveURL(/\/news$/)
    await expect(page.getByTestId('news-coming-soon')).toBeVisible({ timeout: 30_000 })
  })

  test('news shows the four publishers as filters', async ({ page, request }) => {
    newsTestSkip()
    test.skip(!adminPassword(), 'ADMIN_PASSWORD is not configured')
    await signInAsAdmin(page)

    // Waiting on the feed having been read, which is also what puts a card on screen —
    // or, when nothing has been published yet, the empty page the reader is owed. Which
    // of the two arrives is not the test's business; the wire format is.
    await expect(
      page
        .locator('[data-testid="news-empty"], [data-testid="news-filter-all"]')
        .first(),
    ).toBeVisible({ timeout: 30_000 })

    // The filter row is rendered from the API payload, and the publishers are properties
    // of that payload rather than of what the store happens to hold approved today. When
    // nothing is published the page does not draw them, so they are asserted where they
    // come from.
    const response = await request.get('/api/news')
    expect(response.status()).toBe(200)
    const feed = await response.json()
    const sourceIds = (feed.sources ?? []).map((s: { id: string }) => s.id)
    for (const sourceId of ['chess-com', 'chessbase', 'fide', 'guardian']) {
      expect(sourceIds).toContain(sourceId)
    }

    // The scraping can fail or be slow depending on what the publishers are doing, so the
    // list is allowed to be empty. What must not happen is the page breaking.
    await expect(page.getByTestId('news-page')).toBeVisible()
  })

  // The store is the reason the news pipeline is cheap: an article already read is never
  // translated again. This is asserted on the endpoint rather than the page because that
  // is where the decision is made, and a page-level check would pass just as happily if
  // the work were being done twice behind the same markup.
  test('news is stored and an article already read is not fetched again', async ({ page, request }) => {
    newsTestSkip()
    test.skip(!adminPassword(), 'ADMIN_PASSWORD is not configured')
    // The API is guarded as firmly as the page, so this needs a session of its own. It
    // borrows the cookie from a signed-in browser rather than building one, so there is
    // still only one way to be signed in.
    const cookie = await adminCookieHeader(page)
    const auth = { headers: { cookie } }

    const first = await request.get('/api/news', auth)
    expect(first.status()).toBe(200)
    const before = await first.json()

    // Nothing new can have appeared in the seconds between the two calls, so a second
    // forced refresh has to find nothing to do.
    const second = await request.get('/api/news?refresh=1', auth)
    expect(second.status()).toBe(200)
    const after = await second.json()

    expect(after.newArticleCount).toBe(0)
    expect(after.storedCount).toBe(before.storedCount)

    // Same articles, in the same order, and the page still shows a list rather than
    // emptying itself once everything has been seen.
    expect(after.articles.map((a: { id: string }) => a.id)).toEqual(
      before.articles.map((a: { id: string }) => a.id)
    )
    expect(after.storedCount).toBeGreaterThanOrEqual(before.articles.length)

    // And nothing is repeated, which is what "not fetched again" has to mean to a reader.
    const ids = after.articles.map((a: { id: string }) => a.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  // A card opens the story on this site rather than sending the reader away. The scraping
  // behind it depends on the publisher, so what is asserted here is the destination and the
  // shape of what comes back — a publisher being down has to leave a readable page with a
  // link out, not a broken one.
  //
  // Nothing is guaranteed to be published when the suite runs — silence before the first
  // publish is the state the reader page is built around — so the test makes its own
  // card: one draft published here, and unticked again on the way out, so the reader's
  // page is left exactly as the suite found it.
  test('a news card opens the story on this site, not on the publisher', async ({ page, request }) => {
    newsTestSkip()
    test.skip(!adminPassword(), 'ADMIN_PASSWORD is not configured')
    await signInAsAdmin(page)
    const cookie = await adminCookieHeader(page)
    const auth = { headers: { cookie } }

    const drafts = await request.get('/api/admin/news?limit=5', auth)
    expect(drafts.status()).toBe(200)
    const draft = (await drafts.json()).articles.find(
      (a: { approvedAt: string | null }) => a.approvedAt === null,
    )
    test.skip(!draft, 'no draft is waiting to be published for this run')

    const published = await request.post('/api/admin/news', {
      ...auth,
      data: { publish: [draft.id] },
    })
    expect(published.status()).toBe(200)

    try {
      await page.goto('/news')
      await expect(page.getByTestId('news-filter-all')).toBeVisible({ timeout: 30_000 })
      // One story in the feed is drawn as the lead card above the grid, so the test is
      // on the card the feed actually rendered, whichever of the two that is.
      const card = page
        .locator('[data-testid="news-card"], [data-testid="news-lead-card"]')
        .first()
      await expect(card).toBeVisible()
      const href = await card.getAttribute('href')
      // On this site, and not the publisher's page.
      expect(href).toMatch(/^\/news\/.+/)
      expect(href).not.toContain('http')

      await card.click()
      await expect(page).toHaveURL(/\/news\/.+/)
      await expect(page.getByTestId('news-article-page')).toBeVisible()
      await expect(page.getByTestId('news-article-title')).not.toBeEmpty()

      // However the fetch went, there is a way back and a way out.
      await expect(page.getByTestId('news-article-back')).toBeVisible()
      await expect(page.getByTestId('news-article-source-link')).toBeVisible()

      await page.getByTestId('news-article-back').click()
      await expect(page).toHaveURL(/\/news$/)
    } finally {
      // Unticked again: the reader's page goes back to the waiting message the suite
      // found it in, and the draft stays a draft for the desk to decide on.
      await request.post('/api/admin/news', {
        ...auth,
        data: { unpublish: [draft.id] },
      })
    }
  })

  // The image proxy fetches a URL it is handed, so it must not fetch anything that is not
  // a publisher's. An open proxy here would be a request forgery against the whole server.
  test('the news image proxy only serves the publishers it scrapes', async ({ page, request }) => {
    newsTestSkip()
    test.skip(!adminPassword(), 'ADMIN_PASSWORD is not configured')
    const cookie = await adminCookieHeader(page)
    const auth = { headers: { cookie } }

    const denied = [
      'http://169.254.169.254/latest/meta-data/',
      'http://127.0.0.1:3001/api/news',
      'http://localhost:4000/health',
      'file:///etc/passwd',
      // A domain that merely ends with an allowed one.
      'https://guim.co.uk.example.com/x.jpg',
      'https://not-a-publisher.example/x.jpg',
    ]
    for (const url of denied) {
      const response = await request.get(`/api/news/image?url=${encodeURIComponent(url)}`, auth)
      expect(response.status(), `${url} must be refused`).toBe(400)
    }

    // The referrer is a second URL the route acts on, so it is checked too.
    const response = await request.get(
      `/api/news/image?url=${encodeURIComponent('https://www.fide.com/x.jpg')}&ref=${encodeURIComponent('http://169.254.169.254/')}`,
      auth
    )
    expect(response.status()).not.toBe(500)
  })

  // A translation that is not written down is repeated on every fresh process — every
  // restart, every deployment, every serverless cold start — and the translator is the part
  // that rate-limits. The flag is the difference between "this was translated once" and
  // "this was translated again just now", which is the whole guarantee.
  test('a translated article is kept, not translated again', async ({ page, request }) => {
    newsTestSkip()
    test.skip(!adminPassword(), 'ADMIN_PASSWORD is not configured')
    await signInAsAdmin(page)
    const cookie = await adminCookieHeader(page)
    const auth = { headers: { cookie } }

    // Nothing is guaranteed to be published when the suite runs — the filters, and with
    // them the card this test reads, only exist once at least one story is live. One
    // draft published here, unticked again on the way out.
    const drafts = await request.get('/api/admin/news?limit=5', auth)
    expect(drafts.status()).toBe(200)
    const draft = (await drafts.json()).articles.find(
      (a: { approvedAt: string | null }) => a.approvedAt === null,
    )
    test.skip(!draft, 'no draft is waiting to be published for this run')
    await request.post('/api/admin/news', { ...auth, data: { publish: [draft.id] } })

    try {
      // The sign-in left the page on /news from before the publish — a reload
      // picks up the story the way the card test picks its own up.
      await page.goto('/news')
      await expect(page.getByTestId('news-filter-all')).toBeVisible({ timeout: 30_000 })
      const href = await page.getByTestId('news-card').first().getAttribute('href')
      expect(href).toMatch(/^\/news\/.+/)

      // The body is translated in the background now: the first call answers with
      // the readable original and starts the Persian work, so the stored answer is
      // waited for rather than assumed — the translator is the rate-limited part.
      const articleResponse = async () =>
        request.get(`/api/news/article?slug=${href!.replace('/news/', '')}`, auth)
      let firstBody: { title: string; blocks: unknown[] } | null = null
      await expect
        .poll(
          async () => {
            const response = await articleResponse()
            if (!response.ok) return false
            const body = await response.json()
            if (!body.wasTranslatedEarlier) return false
            firstBody = body
            return true
          },
          { timeout: 90_000, intervals: [3_000] },
        )
        .toBe(true)

      const second = await articleResponse()
      expect(second.status()).toBe(200)
      const secondBody = await second.json()

      // And the two answers are the same stored article, not two different renderings.
      expect(secondBody.wasTranslatedEarlier).toBe(true)
      expect(secondBody.title).toBe(firstBody!.title)
      expect(secondBody.blocks).toEqual(firstBody!.blocks)

      // A publisher that cannot be read still answers, with a body of nothing rather than
      // an error — otherwise one slow site takes the article page down with it.
      const missing = await request.get('/api/news/article?slug=not-a-real-article', auth)
      expect(missing.status()).toBe(404)
    } finally {
      await request.post('/api/admin/news', {
        ...auth,
        data: { unpublish: [draft.id] },
      })
    }
  })

  test('friend play shows friends with online indicator', async ({ page, context }) => {
    const seed = String(Date.now()).slice(-8)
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
    // Online paints #80B84B, offline #4A5758 (home-shell friend row dot).
    await expect(page.getByTestId(`friend-play-status-dot-${userB}`)).toHaveClass(/bg-\[#80B84B\]/)

    await secondContext.close()
  })

  test('friend play sends invite with selected time and starts both players equal', async ({ page, context }) => {
    test.slow()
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
      activeSince: number | null
    } | null

    expect(snapshot).not.toBeNull()
    expect(snapshot?.timeControlMs).toBe(600000)
    expect(snapshot?.incrementMs).toBe(2000)
    expect(snapshot?.status).toBe('active')
    // Both clocks start together at `activeSince`; only the side to move has
    // spent any of that time by the moment this reads. Comparing the two raw
    // numbers would call a normal 9-second navigation gap a clock mismatch.
    const elapsedMs =
      typeof snapshot?.activeSince === 'number'
        ? Math.max(0, Date.now() - snapshot.activeSince)
        : 0
    const floor = 600000 - elapsedMs - 2000
    expect(snapshot?.whiteTimeMs).toBeLessThanOrEqual(600000)
    expect(snapshot?.blackTimeMs).toBeLessThanOrEqual(600000)
    expect(snapshot?.whiteTimeMs).toBeGreaterThanOrEqual(floor)
    expect(snapshot?.blackTimeMs).toBeGreaterThanOrEqual(floor)
    expect(Math.abs((snapshot?.whiteTimeMs ?? 0) - (snapshot?.blackTimeMs ?? 0))).toBeLessThanOrEqual(
      elapsedMs + 2000,
    )

    await secondContext.close()
  })

  test('the bot game starts and Maia answers a move', async ({ page }) => {
    // Bot games run server-side live analysis, which is closed to guests.
    await signInAsGoogleLinkedAccount(page, 'botgame')
    await page.goto('/bot')
    await page.getByTestId('bot-level-1500').click()

    await expect(page).toHaveURL(/\/online\?room=/)
    await expect(page.getByTestId('move-list')).toContainText('هنوز حرکتی انجام نشده')
    // The opponent is marked as a bot by the picture at the end of its row, and
    // named for the rung that was chosen rather than for a person.
    await expect(page.getByTestId('opponent-avatar-bot')).toBeVisible()
    // The 1500 rung's own ladder name (bot-ladder.ts), not a difficulty word.
    await expect(page.getByTestId('opponent-name')).toHaveText('کاوه')

    await page.getByTestId('chess-square-e2').click()
    await page.getByTestId('chess-square-e4').click()

    // Maia runs in the browser, so its first move has to download a 44MB model.
    //
    // Waiting for the text 'e4' here waited for nothing: it is the player's own
    // move, so the assertion was already true the moment the click landed and the
    // generous timeout below it was never spent — the check that followed ran while
    // the model was still downloading.
    //
    // Counting the moves themselves: the list is two columns wide, so a round is
    // numbered once however many sides have played in it, and counting numbers
    // would count rounds rather than plies.
    const plies = async () => page.locator('[data-testid^="move-list-row-"]').count()

    await expect
      .poll(plies, { timeout: 90_000, message: 'the bot should have replied' })
      .toBeGreaterThanOrEqual(2)
  })

  test('profile supports register, notifications, cancel request, unfriend, and online game', async ({ page, context }) => {
    test.slow()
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
    await page.getByTestId('profile-tab-friends').click()
    await secondPage.getByTestId('profile-tab-friends').click()
    await page.getByTestId('friends-search-input').fill(userB)
    await expect(page.getByTestId(`friends-send-request-${userB}`)).toBeVisible()
    await page.getByTestId(`friends-send-request-${userB}`).click()
    await expect(page.getByTestId(`friends-outgoing-row-${userB}`)).toBeVisible()
    await page.getByTestId(`friends-cancel-request-${userB}`).click()
    await expect(page.getByTestId('app-toast-message')).toContainText(`درخواست ارسالی به ${userB} لغو شد.`)
    await expect(page.getByTestId(`friends-outgoing-row-${userB}`)).toHaveCount(0)

    // Send request again and accept it on B.
    await page.getByTestId(`friends-send-request-${userB}`).click()
    await expect(secondPage.getByTestId('app-toast-message')).toContainText(
      `${userA} برای شما درخواست دوستی فرستاد.`,
      { timeout: 10000 }
    )
    await expect(secondPage.getByTestId(`friends-incoming-row-${userA}`)).toBeVisible({ timeout: 10000 })
    await secondPage.getByTestId(`friends-accept-${userA}`).click()
    await expect(secondPage.getByTestId('friends-list')).toContainText(userA)

    // B sees notification from A and marks all read.
    await secondPage.getByTestId('profile-tab-notifications').click()
    await expect(secondPage.getByTestId('notifications-list')).toContainText('درخواست دوستی')

    // The actor's name is a link into their profile, not just part of the text.
    const actorLink = secondPage.locator('[data-testid^="notification-profile-"]').first()
    await expect(actorLink).toHaveText(userA)
    await actorLink.click()
    await expect(secondPage).toHaveURL(new RegExp(`/profile/${userA}$`))
    await expect(secondPage.getByTestId('profile-username-value')).toContainText(userA)
    await secondPage.goBack()
    await openProfile(secondPage)
    await secondPage.getByTestId('profile-tab-notifications').click()

    await secondPage.getByTestId('notifications-mark-all-read').click()
    await expect(secondPage.getByTestId('notifications-unread-count')).toHaveCount(0)

    // A sees acceptance notification.
    await page.getByTestId('profile-tab-notifications').click()
    await expect(page.getByTestId('notifications-list')).toContainText('درخواست دوستی شما را تایید کرد')

    // Unfriend from A and verify removal.
    await page.getByTestId('profile-tab-friends').click()
    await page.getByTestId(`friends-remove-${userB}`).click()
    await expect(page.getByTestId(`friends-list-row-${userB}`)).toHaveCount(0)

    await secondPage.getByTestId('profile-tab-friends').click()
    await expect(secondPage.getByTestId(`friends-list-row-${userA}`)).toHaveCount(0)

    await secondPage.getByTestId('profile-tab-notifications').click()
    await expect(secondPage.getByTestId('notifications-list')).toContainText('از لیست دوستان حذف کرد')

    await page.getByTestId('profile-logout-btn').click()
    await expect(page.getByTestId('profile-login-btn')).toBeVisible()
    await navToTab(page, 'home')
    await navToTab(page, 'profile')
    await expect(page.getByTestId('profile-login-btn')).toBeVisible()

    await navToTab(page, 'home')
    // The strength question starts the clock whose tile was pressed once it is
    // answered, so one start is enough: pressing a second tile would target a
    // page that is already navigating to the room.
    await startOnlinePlay(page)
    await expect(page.getByTestId('waiting-actions-panel')).toBeVisible()

    await secondContext.close()
  })
})

test.describe('the phone bar', () => {
  test('the navigation bar sits on the bottom edge rather than floating above it', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 900 })
    await page.goto('/?tab=puzzle')
    await expect(page.getByTestId('puzzle-content')).toBeVisible({ timeout: 60_000 })

    // A floor under the safe-area inset left the bar a finger-width short of the
    // bottom on every phone that reports no inset — which is every phone that is not
    // notched — and the gap read as the page stopping short of the screen.
    const edges = await page.evaluate(() => {
      const bar = document.querySelector('footer')!.firstElementChild as HTMLElement
      return {
        bar: Math.round(bar.getBoundingClientRect().bottom),
        viewport: window.innerHeight,
      }
    })
    expect(edges.bar).toBe(edges.viewport)
  })
})

test.describe('the address follows the rail', () => {
  test('a section picked in the rail is named in the address, so a refresh comes back to it', async ({ page }) => {
    await page.goto('/')
    // The puzzle section opens its level question over a fresh guest, and that
    // overlay swallows every rail click this test makes. This test is about the
    // address, not the question, so the answer is planted the way the puzzle
    // tests plant it — the same key the pick would have written.
    await page.evaluate(() => {
      const clientId =
        window.localStorage.getItem('realtime-chess-client-id') ??
        window.crypto.randomUUID()
      window.localStorage.setItem('realtime-chess-client-id', clientId)
      window.localStorage.setItem(`chilli-puzzle-start-level:g:${clientId}`, 'all')
    })
    await expect(page.getByTestId('puzzle-content')).toHaveCount(0)

    await page.getByTestId('sidebar-item-puzzle').click()
    await expect(page.getByTestId('puzzle-content')).toBeVisible({ timeout: 60_000 })
    expect(page.url()).toContain('tab=puzzle')

    // The complaint this covers: a refresh used to drop the reader on the start page,
    // because the rail named the section in state and nowhere else.
    await page.reload()
    await expect(page.getByTestId('puzzle-content')).toBeVisible({ timeout: 60_000 })

    // And back again, so the address does not go stale and keep claiming a section
    // that is no longer on screen.
    await page.getByTestId('sidebar-item-game').click()
    await expect(page.getByTestId('puzzle-content')).toHaveCount(0)
    expect(page.url()).toContain('tab=game')
    await page.reload()
    await expect(page.getByTestId('puzzle-content')).toHaveCount(0)
  })
})

test.describe('room layout', () => {
  const enterRoom = async (page: import('@playwright/test').Page, viewport: { width: number; height: number }) => {
    await page.setViewportSize(viewport)
    await page.goto('/')
    await page.evaluate(() => localStorage.clear())
    await page.reload()
    // Picking a time control asks the guest their level first, and the question
    // is a fixed overlay — it has to be answered before any further tile
    // responds. On the phone the pool is the mobile bar's own tiles.
    const tileId = viewport.width < 640 ? 'mobile-online-time-option-3-2' : 'online-time-option-3-2'
    await page.getByTestId(tileId).click()
    await expect(page.getByTestId('guest-level-prompt')).toBeVisible({ timeout: 30_000 })
    await page.getByTestId('guest-level-improver').click()
    await expect(page).toHaveURL(/\/online\?room=/, { timeout: 30_000 })
    await expect(page.getByTestId('chess-square-a1')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('move-list')).toBeVisible()
  }

  test('on a wide screen the chat and move list sit beside the board', async ({ page }) => {
    await enterRoom(page, { width: 1440, height: 900 })

    // The board keeps first place in the DOM, so the two columns are told apart by
    // their classes rather than by order. Comparing the whole columns is what makes
    // this meaningful: measuring a single square would compare chess geometry.
    const boardColumn = page.locator('section.grid > div.flex.flex-col.items-center').first()
    const sidebar = page.locator('section.grid > aside').first()
    const board = (await boardColumn.boundingBox())!
    const side = (await sidebar.boundingBox())!

    // The page is RTL, so the grid's first column — the board, `lg:grid-cols-[minmax(0,1fr)_300px]`
    // — starts at the right edge, and the fixed 300px panel sits to the left of it.
    // What matters is that the two share one row and do not overlap.
    expect(side.x, 'the sidebar should be beside the board, not above it').toBeLessThan(board.x)
    expect(side.x + side.width, 'the sidebar should not overlap the board').toBeLessThanOrEqual(
      board.x + 1
    )
    expect(Math.round(board.y)).toBe(Math.round(side.y))
    // And the sidebar must not steal the board's width: it is the fixed column. 300 is
    // what keeps the move list's clock column from being truncated on a 1440px viewport.
    expect(Math.round(side.width)).toBe(300)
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
