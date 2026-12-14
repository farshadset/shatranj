import { test, expect, type APIRequestContext, type Browser } from '@playwright/test'
import { requireDataApi } from './data-api-guard'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

test.beforeAll(requireDataApi);

/**
 * Guards the self-match defect: clicking "تلاش مجدد" repeatedly used to leave a
 * waiting room behind on every click, and a later matchmaking pass claimed the
 * oldest of those rooms and seated the same client in the black seat, so the
 * player ended up playing their own earlier attempt.
 *
 * These tests drive the real matchmaking API because the defect lives in the
 * server's claim path. They create rooms on the shared database, so every room
 * they touch is tracked and deleted afterwards.
 */

const CREATED_ROOMS = new Set<string>()

/** Playwright does not load .env.local, so the cleanup needs it explicitly. */
const supabaseEnv = (key: string): string => {
  const fromProcess = process.env[key]?.trim()
  if (fromProcess) return fromProcess
  try {
    const contents = readFileSync(resolve(process.cwd(), '.env.local'), 'utf8')
    for (const line of contents.split('\n')) {
      const [name, ...rest] = line.trim().split('=')
      if (name?.trim() === key) {
        return rest.join('=').trim().replace(/^["']|["']$/g, '')
      }
    }
  } catch {
    // No .env.local; cleanup degrades to a no-op.
  }
  return ''
}

interface MatchResult {
  http: number
  roomId?: string
  color?: string
  status?: string
  whiteName?: string
  blackName?: string
  token?: string
  playerId?: string
  error?: string
}

const quickMatch = async (
  request: APIRequestContext,
  options: { name: string; clientId: string; minutes: number; excludeRoomId?: string; abandonRoomId?: string }
): Promise<MatchResult> => {
  const response = await request.post('/api/chess/rooms', {
    data: {
      name: options.name,
      timeControlMinutes: options.minutes,
      incrementSeconds: 2,
      quickMatch: true,
      clientId: options.clientId,
      excludeRoomId: options.excludeRoomId ?? '',
      abandonRoomId: options.abandonRoomId ?? '',
    },
  })
  const body = await response.json()
  if (body?.snapshot?.roomId) {
    CREATED_ROOMS.add(body.snapshot.roomId)
  }
  return {
    http: response.status(),
    roomId: body?.snapshot?.roomId,
    color: body?.session?.color,
    status: body?.snapshot?.status,
    whiteName: body?.snapshot?.players?.white?.name,
    blackName: body?.snapshot?.players?.black?.name,
    token: body?.session?.token,
    playerId: body?.session?.playerId,
    error: body?.error?.message,
  }
}

const isSelfMatch = (result: MatchResult, name: string): boolean =>
  result.whiteName === name && result.blackName === name

/**
 * Reads a room straight from the database. The HTTP route requires a session
 * token, so it answers 401 for a deleted room and for a live one alike and cannot
 * be used to tell the two apart.
 */
const roomRowExists = async (roomId: string): Promise<boolean> => {
  const url = supabaseEnv('SUPABASE_URL')
  const key = supabaseEnv('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for this test.')
  }
  const response = await fetch(`${url}/rest/v1/games?room_id=eq.${roomId}&select=room_id`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  })
  const rows = (await response.json()) as unknown[]
  return rows.length > 0
}

/**
 * A browser that arrives already holding a seat, the way a reload does.
 *
 * The seat is written straight into localStorage under the room's own key, so
 * the page starts from exactly the state a client that lost a reply is in: a
 * room id and a token, and no idea whether either still leads anywhere.
 */
const contextWithStoredSeat = async (
  browser: Browser,
  seat: {
    roomId: string
    token: string
    playerId: string
    color: 'white' | 'black'
    name: string
  },
) => {
  const context = await browser.newContext()
  await context.addInitScript(
    ([key, value]: [string, string]) => window.localStorage.setItem(key, value),
    [
      `realtime-chess-session:${seat.roomId}`,
      JSON.stringify({
        roomId: seat.roomId,
        session: {
          token: seat.token,
          playerId: seat.playerId,
          color: seat.color,
          name: seat.name,
        },
        savedAt: Date.now(),
      }),
    ] as [string, string],
  )
  return context
}

// Each test uses its own time control so unrelated rooms left on the shared
// database by other players cannot be claimed and blur the result.
const timeControl = (() => {
  const base = 50
  let counter = 0
  return () => base + counter++
})()

/**
 * Deletes the rooms these tests created.
 *
 * Run after every test, not only at the end: each of them puts a waiting room into
 * the shared matchmaking queue on purpose, and a room left behind is claimed by
 * whichever test runs next. That is what made this file fail as a group while every
 * test passed on its own — the failures came from each test inheriting the previous
 * one's leftovers, not from the behaviour under test.
 */
const deleteTrackedRooms = async () => {
  const roomIds = [...CREATED_ROOMS]
  const url = supabaseEnv('SUPABASE_URL')
  const key = supabaseEnv('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key || roomIds.length === 0) {
    return
  }
  const headers = { apikey: key, Authorization: `Bearer ${key}` }
  const filter = `room_id=in.(${roomIds.join(',')})`
  // Child rows first, then the rooms themselves.
  for (const table of ['game_moves', 'game_chat', 'game_sessions', 'games']) {
    await fetch(`${url}/rest/v1/${table}?${filter}`, { method: 'DELETE', headers })
  }
  CREATED_ROOMS.clear()
}

test.afterEach(async () => {
  await deleteTrackedRooms()
})

test.afterAll(async () => {
  await deleteTrackedRooms()
})

/**
 * A guest who never typed a name used to reach the board as a bare "Guest", so
 * every anonymous player in a lobby looked identical. The name is generated once
 * and kept in localStorage, which is what makes it a stable identity rather than
 * a fresh stranger on every reload.
 */
test.describe('guest identity', () => {
  test('anonymous guests get distinct Guest-XXXXXX names', async ({ browser }) => {
    // Distinct time controls keep the two guests in separate rooms. Paired into one
    // room they would render each other's names, and the assertion could not tell
    // whose name it was reading.
    const controls = ['1-0', '2-1']
    const names: string[] = []

    for (const control of controls) {
      // A fresh context per guest: no shared localStorage, so each one generates its
      // own code instead of inheriting the other's.
      const context = await browser.newContext()
      const page = await context.newPage()
      await page.goto('/')
      await page.evaluate(() => localStorage.clear())
      await page.reload()
      await page.getByTestId(`online-time-option-${control}`).click()
      await page.getByTestId('guest-level-improver').click()
      await expect(page).toHaveURL(/\/online\?room=/, { timeout: 30_000 })
      CREATED_ROOMS.add(new URL(page.url()).searchParams.get('room') ?? '')
      // The room page connects before the board renders, and the name only reaches
      // the player bar once the snapshot arrives.
      await expect(page.getByTestId('own-name')).not.toHaveText('You', { timeout: 30_000 })
      names.push((await page.getByTestId('own-name').textContent())?.trim() ?? '')
      await context.close()
    }

    for (const name of names) {
      expect(name, 'a guest should be shown as Guest-XXXXXX').toMatch(/^Guest-[A-Z0-9]{6}$/)
    }
    expect(names[0], 'two different browsers should not share a guest name').not.toBe(names[1])
  })
})

test.describe('the search keeps itself alive', () => {
  test('an expired ticket renews itself instead of reporting no opponent', async ({ page }) => {
    test.setTimeout(150_000)
    // /online quick-matches on arrival and may be seated as black into a room
    // somebody else left waiting. A room we merely joined has no panel, so the
    // loop keeps trying until quick match finds nothing and gives us our own.
    let ownRoomId = ''
    for (let attempt = 0; attempt < 5 && !ownRoomId; attempt += 1) {
      await page.goto('/online')
      await expect(page).toHaveURL(/\/online\?room=/, { timeout: 30_000 })
      const panel = await page
        .getByTestId('waiting-actions-panel')
        .isVisible({ timeout: 12_000 })
        .catch(() => false)
      if (panel) {
        ownRoomId = new URL(page.url()).searchParams.get('room') ?? ''
      } else {
        await page.evaluate(() => localStorage.clear())
      }
    }
    expect(ownRoomId, 'quick match never produced a room this player created').toBeTruthy()
    CREATED_ROOMS.add(ownRoomId)

    // While the search runs the panel offers its ways out; "try again" stays on
    // the panel but resting — visible, faded, unclickable — because the page is
    // requeueing on its own, and it never claims failure.
    await expect(page.getByTestId('waiting-retry-btn')).toBeVisible()
    await expect(page.getByTestId('waiting-retry-btn')).toBeDisabled()
    await expect(page.getByTestId('waiting-share-btn')).toHaveCount(0)
    await expect(page.getByTestId('waiting-bot-btn')).toBeVisible()
    await expect(page.getByTestId('waiting-title-not-found')).toHaveCount(0)

    // The ticket lapses. Nobody presses anything: the page requeues itself, which
    // shows up as the room id changing under the same open panel — the old room
    // handed back, a fresh ticket minted, the countdown running again.
    await expect
      .poll(
        async () => new URL(page.url()).searchParams.get('room'),
        { timeout: 110_000, intervals: [2_000] },
      )
      .not.toBe(ownRoomId)
    const renewedRoomId = new URL(page.url()).searchParams.get('room') ?? ''
    expect(renewedRoomId).toBeTruthy()
    CREATED_ROOMS.add(renewedRoomId)

    await expect(page.getByTestId('waiting-actions-panel')).toBeVisible()
    await expect(page.getByTestId('waiting-retry-btn')).toBeVisible()
    await expect(page.getByTestId('waiting-retry-btn')).toBeDisabled()
    await expect(page.getByTestId('waiting-title-not-found')).toHaveCount(0)
  })

  /**
   * The other half of the search: when nobody was found and the page cannot
   * renew the ticket itself, the reader must be told, and given the retry
   * button back. A search that silently spins forever is the failure this
   * guards - the panel is the only place the outcome can be read.
   */
  test('a renewal that cannot run shows the not-found panel with a working retry', async ({
    page,
  }) => {
    test.setTimeout(180_000)
    let ownRoomId = ''
    for (let attempt = 0; attempt < 5 && !ownRoomId; attempt += 1) {
      await page.goto('/online')
      await expect(page).toHaveURL(/\/online\?room=/, { timeout: 30_000 })
      const panel = await page
        .getByTestId('waiting-actions-panel')
        .isVisible({ timeout: 12_000 })
        .catch(() => false)
      if (panel) {
        ownRoomId = new URL(page.url()).searchParams.get('room') ?? ''
      } else {
        await page.evaluate(() => localStorage.clear())
      }
    }
    expect(ownRoomId, 'quick match never produced a room this player created').toBeTruthy()
    CREATED_ROOMS.add(ownRoomId)

    // A renewal the page cannot carry out, the way a dead network fails it.
    // Only the search POST is cut; polls of the room itself keep running.
    await page.route('**/api/chess/rooms', (route) =>
      route.request().method() === 'POST' ? route.abort() : route.continue(),
    )

    // The ticket lapses and the automatic renewal fails: the panel stops
    // pretending to search and says nobody was found.
    await expect(page.getByTestId('waiting-title-not-found')).toBeVisible({
      timeout: 110_000,
    })
    await expect(page.getByTestId('waiting-retry-btn')).toBeEnabled()

    // The retry is a real way out once the network is back.
    await page.unroute('**/api/chess/rooms')
    await page.getByTestId('waiting-retry-btn').click()
    await expect
      .poll(() => new URL(page.url()).searchParams.get('room'), {
        timeout: 60_000,
      })
      .not.toBe(ownRoomId)
    const renewedRoomId = new URL(page.url()).searchParams.get('room') ?? ''
    CREATED_ROOMS.add(renewedRoomId)
    await expect(page.getByTestId('waiting-actions-panel')).toBeVisible()
  })
})

test.describe('matchmaking self-match guard', () => {
  test('repeated retries never seat a client opposite itself', async ({ request }) => {
    const name = 'Guest-SelfMatch'
    const clientId = `selfmatch-${Date.now()}`
    const minutes = timeControl()

    let previousRoomId = ''
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      // Deliberately no abandonRoomId: this is the worst case, a client that
      // leaves every room behind, which is what used to cause the defect.
      const result = await quickMatch(request, { name, clientId, minutes, excludeRoomId: previousRoomId })
      expect(result.http).toBe(200)
      expect(
        isSelfMatch(result, name),
        `attempt ${attempt} seated ${name} against itself in room ${result.roomId}`
      ).toBe(false)
      previousRoomId = result.roomId ?? ''
    }
  })

  test('retrying abandons the previous room so none accumulate', async ({ request }) => {
    const name = 'Guest-Retry'
    const clientId = `retry-${Date.now()}`
    const minutes = timeControl()

    const first = await quickMatch(request, { name, clientId, minutes })
    expect(first.color).toBe('white')
    expect(first.blackName).toBeUndefined()

    // abandonRoomId mirrors what the retry button sends.
    const second = await quickMatch(request, {
      name,
      clientId,
      minutes,
      excludeRoomId: first.roomId,
      abandonRoomId: first.roomId,
    })

    expect(second.color).toBe('white')
    expect(second.roomId).not.toBe(first.roomId)
    expect(isSelfMatch(second, name)).toBe(false)

    // The abandoned room must be gone, not left in the queue.
    expect(
      await roomRowExists(first.roomId!),
      `abandoned room ${first.roomId} should no longer exist`
    ).toBe(false)
    expect(
      await roomRowExists(second.roomId!),
      'the current room must still exist'
    ).toBe(true)
  })

  test('two different clients still match each other normally', async ({ request }) => {
    const minutes = timeControl()

    const first = await quickMatch(request, {
      name: 'Guest-Alice',
      clientId: `alice-${Date.now()}`,
      minutes,
    })
    expect(first.color).toBe('white')
    expect(first.status).toBe('waiting')

    const second = await quickMatch(request, {
      name: 'Guest-Bob',
      clientId: `bob-${Date.now()}`,
      minutes,
    })

    // The guard must block self-matching without breaking real matchmaking.
    expect(second.roomId).toBe(first.roomId)
    expect(second.color).toBe('black')
    expect(second.status).toBe('active')
    expect(second.whiteName).toBe('Guest-Alice')
    expect(second.blackName).toBe('Guest-Bob')
  })

  test('a different client can still claim a waiting room', async ({ request }) => {
    const minutes = timeControl()

    const waiting = await quickMatch(request, {
      name: 'Guest-Waiting',
      clientId: `waiting-${Date.now()}`,
      minutes,
    })
    expect(waiting.status).toBe('waiting')

    const joiner = await quickMatch(request, {
      name: 'Guest-Joiner',
      clientId: `joiner-${Date.now()}`,
      minutes,
    })

    expect(joiner.roomId).toBe(waiting.roomId)
    expect(joiner.color).toBe('black')
    expect(joiner.status).toBe('active')
  })

  /**
   * The seat has to survive the loss of the response that announced it.
   *
   * A claim deletes the waiting room the claimant was watching, so the reply is
   * the only thing that would tell their page where it now sits. If that reply is
   * lost (a dropped connection, a late poll for the old room), the game runs with
   * one player seated and blind, and its opening clock aborts it. Keeping the old
   * token valid in the matched room is what gives the page a way back: it asks
   * where its token lives and is told the room it was matched into.
   */
  test('the token of the room a claim replaced still opens the matched room', async ({ request }) => {
    const minutes = timeControl()

    const host = await quickMatch(request, {
      name: 'Guest-SeatHost',
      clientId: `seat-host-${Date.now()}`,
      minutes,
    })
    expect(host.status).toBe('waiting')
    expect(host.token).toBeTruthy()

    const seekerClientId = `seat-seeker-${Date.now()}`
    const own = await quickMatch(request, {
      name: 'Guest-SeatSeeker',
      clientId: seekerClientId,
      minutes: timeControl(),
    })
    expect(own.status).toBe('waiting')
    expect(own.token).toBeTruthy()

    // What the retry button sends: give up the room above and be matched.
    const matched = await quickMatch(request, {
      name: 'Guest-SeatSeeker',
      clientId: seekerClientId,
      minutes,
      abandonRoomId: own.roomId,
      excludeRoomId: own.roomId,
    })
    expect(matched.roomId).toBe(host.roomId)
    expect(matched.color).toBe('black')

    // The page that never saw that reply still holds the old token. It must
    // lead to the game, not to a deleted room.
    const seat = await request.get('/api/chess/seat', {
      headers: { 'x-room-token': own.token! },
    })
    expect(seat.status()).toBe(200)
    expect((await seat.json()).roomId).toBe(host.roomId)
  })
})

test.describe('quick match claims lobby waiters', () => {
  const createLobbyRoom = async (
    request: APIRequestContext,
    options: { name: string; clientId: string; minutes: number },
  ): Promise<MatchResult> => {
    const response = await request.post('/api/chess/rooms', {
      data: {
        name: options.name,
        timeControlMinutes: options.minutes,
        incrementSeconds: 2,
        clientId: options.clientId,
        lobbyOpen: true,
      },
    })
    const body = await response.json()
    if (body?.snapshot?.roomId) {
      CREATED_ROOMS.add(body.snapshot.roomId)
    }
    return {
      http: response.status(),
      roomId: body?.snapshot?.roomId,
      color: body?.session?.color,
      status: body?.snapshot?.status,
      error: body?.error?.message,
    }
  }

  test('retrying joins a published lobby room with the same clock', async ({ request }) => {
    const minutes = timeControl()

    const host = await createLobbyRoom(request, {
      name: 'Guest-Host',
      clientId: `lobby-host-${Date.now()}`,
      minutes,
    })
    expect(host.status).toBe('waiting')

    // The retry buttons both land here: quickMatch with the same clock, from a
    // client that holds no waiting room (abandonRoomId is what the buttons send).
    const seeker = await quickMatch(request, {
      name: 'Guest-Seeker',
      clientId: `lobby-seeker-${Date.now()}`,
      minutes,
    })

    expect(seeker.roomId, 'the seeker should be seated into the lobby room').toBe(host.roomId)
    expect(seeker.status).toBe('active')
  })

  test('a seeker with a different clock is not seated into the lobby room', async ({ request }) => {
    const host = await createLobbyRoom(request, {
      name: 'Guest-Host2',
      clientId: `lobby-host2-${Date.now()}`,
      minutes: timeControl(),
    })
    expect(host.status).toBe('waiting')

    const seeker = await quickMatch(request, {
      name: 'Guest-Seeker2',
      clientId: `lobby-seeker2-${Date.now()}`,
      minutes: timeControl(),
    })

    expect(seeker.roomId).not.toBe(host.roomId)
    expect(seeker.status).toBe('waiting')
  })
})

test.describe('matchmaking clock guard', () => {
  // Cross-clock matching used to pass because the queue branch of
  // claim_waiting_room had no clock filter: a 1-minute seeker was seated into a
  // 5-minute quick-match room and the game ran on the host's clock.
  test('a different clock is not seated into a queue room', async ({ request }) => {
    const minutes = timeControl()

    const host = await quickMatch(request, {
      name: 'Guest-ClockHost',
      clientId: `clock-host-${Date.now()}`,
      minutes,
    })
    expect(host.status).toBe('waiting')

    const otherMinutes = timeControl()
    const seeker = await quickMatch(request, {
      name: 'Guest-ClockSeeker',
      clientId: `clock-seeker-${Date.now()}`,
      minutes: otherMinutes,
    })

    expect(seeker.roomId).not.toBe(host.roomId)
    expect(seeker.status).toBe('waiting')
  })

  test('the same clock still matches in the queue', async ({ request }) => {
    const minutes = timeControl()

    const host = await quickMatch(request, {
      name: 'Guest-ClockHost2',
      clientId: `clock-host2-${Date.now()}`,
      minutes,
    })
    expect(host.status).toBe('waiting')

    const seeker = await quickMatch(request, {
      name: 'Guest-ClockSeeker2',
      clientId: `clock-seeker2-${Date.now()}`,
      minutes,
    })

    expect(seeker.roomId).toBe(host.roomId)
    expect(seeker.status).toBe('active')
  })
})
/**
 * The page that lost the reply still has to reach the board.
 *
 * Arranged exactly as the failure leaves it: the claimant's waiting room was
 * deleted by the claim, and their browser only knows the old room id and token.
 * The seat lookup is what turns that into the game. A second browser sits in the
 * room normally, so this also checks the two sides see opposite colours and each
 * other's names.
 */
test.describe('a matched seat is reachable from the room it replaced', () => {
  test('the claimant enters the game from the deleted waiting room', async ({ browser, request }) => {
    test.setTimeout(120_000)
    const minutes = timeControl()

    const host = await quickMatch(request, {
      name: 'Guest-HostSeat',
      clientId: `host-seat-${Date.now()}`,
      minutes,
    })
    expect(host.status).toBe('waiting')

    const seekerClientId = `seeker-seat-${Date.now()}`
    const own = await quickMatch(request, {
      name: 'Guest-SeekerSeat',
      clientId: seekerClientId,
      minutes: timeControl(),
    })
    expect(own.status).toBe('waiting')

    // What the retry button sends, and the reply the browser below never sees.
    const matched = await quickMatch(request, {
      name: 'Guest-SeekerSeat',
      clientId: seekerClientId,
      minutes,
      abandonRoomId: own.roomId,
      excludeRoomId: own.roomId,
    })
    expect(matched.roomId).toBe(host.roomId)
    expect(matched.color).toBe('black')

    const storeSeat = async (
      roomId: string,
      token: string,
      playerId: string,
      color: 'white' | 'black',
      name: string,
    ) =>
      contextWithStoredSeat(browser, { roomId, token, playerId, color, name })

    const hostContext = await storeSeat(
      host.roomId!,
      host.token!,
      host.playerId!,
      'white',
      'Guest-HostSeat',
    )
    // The seeker's stored copy is the one from before the match: a room that no
    // longer exists, and a token that now opens the matched game.
    const seekerContext = await storeSeat(
      own.roomId!,
      own.token!,
      own.playerId!,
      'white',
      'Guest-SeekerSeat',
    )

    const hostPage = await hostContext.newPage()
    const seekerPage = await seekerContext.newPage()
    await hostPage.goto(`/online?room=${host.roomId}`)
    await seekerPage.goto(`/online?room=${own.roomId}`)

    // The host was already in the room: straight to the board.
    await expect(hostPage.getByTestId('chess-board')).toBeVisible({ timeout: 60_000 })
    await expect(hostPage.getByTestId('opponent-name')).toHaveText('Guest-SeekerSeat')

    // The seeker comes in through the old room id, which is gone. The page
    // recovers the seat the claim carried over instead of showing the dead-room
    // banner.
    await expect(seekerPage.getByTestId('chess-board')).toBeVisible({ timeout: 60_000 })
    await expect(seekerPage.getByTestId('room-not-found')).toHaveCount(0)
    await expect(seekerPage.getByTestId('opponent-name')).toHaveText('Guest-HostSeat')

    // Opposite sides: the board is drawn from each player's own colour.
    await expect(hostPage.getByTestId('chess-board')).toHaveAttribute('data-perspective', 'white')
    await expect(seekerPage.getByTestId('chess-board')).toHaveAttribute('data-perspective', 'black')

    await hostContext.close()
    await seekerContext.close()
  })

  /**
   * The dead end has a way out.
   *
   * A room that is gone cannot be retried - handing back its id is refused - so
   * the banner's only useful action is a fresh search on the clock the player
   * chose. Without it the reader is left on a page that says "this room does
   * not exist" and does nothing about it.
   */
  test('a vanished room offers a fresh search on the same clock', async ({ browser, request }) => {
    test.setTimeout(120_000)
    const minutes = timeControl()
    const clientId = `vanish-${Date.now()}`
    const own = await quickMatch(request, { name: 'Guest-Vanished', clientId, minutes })
    expect(own.status).toBe('waiting')

    const context = await contextWithStoredSeat(browser, {
      roomId: own.roomId!,
      token: own.token!,
      playerId: own.playerId!,
      color: 'white',
      name: 'Guest-Vanished',
    })
    const page = await context.newPage()
    await page.goto(`/online?room=${own.roomId}`)
    await expect(page.getByTestId('waiting-actions-panel')).toBeVisible({ timeout: 60_000 })

    // The room is withdrawn underneath the page: the sweep, another tab, a
    // queue row that vanished. Recovery is tried first and has nothing to find.
    const cancel = await request.post(`/api/chess/rooms/${own.roomId}/cancel`, {
      headers: { 'x-chess-client-id': clientId },
    })
    expect(cancel.ok()).toBe(true)

    const banner = page.getByTestId('room-not-found')
    await expect(banner).toBeVisible({ timeout: 60_000 })
    await banner.getByTestId('room-restart-search').click()

    // A new room, on the clock the dead one was played at.
    await expect
      .poll(() => new URL(page.url()).searchParams.get('room'), { timeout: 60_000 })
      .not.toBe(own.roomId)
    const nextRoomId = new URL(page.url()).searchParams.get('room') ?? ''
    expect(nextRoomId).toBeTruthy()
    CREATED_ROOMS.add(nextRoomId)
    await expect(page.getByTestId('waiting-actions-panel')).toBeVisible()

    const snapshot = await request.get(`/api/chess/rooms/${nextRoomId}`, {
      headers: {
        'x-room-token': await page.evaluate((roomId) => {
          const raw = localStorage.getItem(`realtime-chess-session:${roomId}`)
          return raw ? (JSON.parse(raw) as { session?: { token?: string } }).session?.token ?? '' : ''
        }, nextRoomId),
      },
    })
    expect(snapshot.ok()).toBe(true)
    const body = await snapshot.json()
    expect(body.snapshot.timeControlMs).toBe(minutes * 60_000)

    await context.close()
  })
})
