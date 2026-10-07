import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * End-to-end cover for the Maia bot opponent.
 *
 * The model runs in the browser, so almost everything worth testing about it can only
 * be checked in a real browser: that the room is created with a bot seat, that the bot
 * is labelled rather than passed off as a person, that it actually answers a move, and
 * that none of it touches anybody's rating.
 */

const CREATED_ROOMS = new Set<string>()
const CREATED_GUESTS: string[] = []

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

test.afterEach(async () => {
  await cleanupRooms()
})

test.afterAll(async () => {
  await cleanupRooms()
  const url = supabaseEnv('SUPABASE_URL')
  const key = supabaseEnv('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key || CREATED_GUESTS.length === 0) return
  const headers = { apikey: key, Authorization: `Bearer ${key}` }
  await fetch(`${url}/rest/v1/guest_ratings?client_id=in.(${CREATED_GUESTS.join(',')})`, {
    method: 'DELETE',
    headers,
  })
})

const gameRow = async (roomId: string) => {
  const url = supabaseEnv('SUPABASE_URL')
  const key = supabaseEnv('SUPABASE_SERVICE_ROLE_KEY')
  const response = await fetch(
    `${url}/rest/v1/games?room_id=eq.${roomId}&select=status,turn,fen,opponent_is_bot,bot_rating,rated_applied,black_player_id`,
    { headers: { apikey: key, Authorization: `Bearer ${key}` } }
  )
  const rows = (await response.json()) as Record<string, unknown>[]
  return rows[0]
}

/**
 * What the client is about to hand the model as elo_self.
 *
 * Read out of the rendered page rather than out of the database, because the
 * database is only the input: the question is whether the number survives all the
 * way to inference. The strength the engine actually receives is stashed on window
 * by the engine module while it runs, which is the only place it is visible without
 * opening the model up.
 */
const maiaRatingsInFlight = (page: Page): Promise<number[]> =>
  page.evaluate(() =>
    ((window as unknown as { __maiaRatings?: number[] }).__maiaRatings ?? []).slice()
  )

const storedMoves = async (roomId: string) => {
  const url = supabaseEnv('SUPABASE_URL')
  const key = supabaseEnv('SUPABASE_SERVICE_ROLE_KEY')
  const response = await fetch(
    `${url}/rest/v1/game_moves?room_id=eq.${roomId}&select=ply,from_square,to_square&order=ply.asc`,
    { headers: { apikey: key, Authorization: `Bearer ${key}` } }
  )
  return (await response.json()) as { ply: number; from_square: string; to_square: string }[]
}

const startBotGame = async (page: Page, levelId: string): Promise<string> => {
  await page.goto('/')
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await page.getByTestId('online-time-option-30-0').click()
  await page.getByTestId(`bot-level-${levelId}`).click()
  await expect(page).toHaveURL(/\/online\?room=/, { timeout: 60_000 })
  const roomId = new URL(page.url()).searchParams.get('room') ?? ''
  CREATED_ROOMS.add(roomId)
  await expect(page.getByTestId('chess-square-e2')).toBeVisible({ timeout: 60_000 })
  return roomId
}

/**
 * Puts the player in a waiting room they own, without going through the queue.
 *
 * The waiting panel this test needs is reachable from any room that is still
 * `waiting`, and quick match cannot reliably provide one on a shared database: it
 * claims whatever is already queued, seats this browser as black, and then there is
 * no panel to act on. Creating the room directly gives a room nobody else is in, so
 * the panel and its buttons are guaranteed to be this player's to use.
 */
const startInWaitingRoom = async (page: Page): Promise<string> => {
  // A relative fetch only resolves on a real origin, so the page has to be somewhere
  // first. evaluate() runs before the first goto would leave it on about:blank.
  await page.goto('/')
  // The room has to be created under the identity the room page will send, because
  // releasing an abandoned waiting room only works for the client that owns it. The
  // page's own guest id is used for exactly that reason; an arbitrary one here would
  // leave the room queued forever and the handover below would be a lie.
  const created = await page.evaluate(async () => {
    const stored = localStorage.getItem('realtime-chess-client-id')
    const clientId = `g:${stored ?? `wait-widget-${Date.now()}`}`
    localStorage.setItem('realtime-chess-client-id', stored ?? clientId.slice(2))
    const response = await fetch('/api/chess/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Wait-Widget',
        timeControlMinutes: 5,
        incrementSeconds: 3,
        clientId,
      }),
    })
    const body = await response.json()
    localStorage.setItem(
      'realtime-chess-session',
      JSON.stringify({ roomId: body.snapshot.roomId, session: body.session })
    )
    return body.snapshot.roomId as string
  })

  // Tracked so a failed run cannot leave a waiting room behind for the next one to
  // find. The test that uses this hands the room back to the bot, which deletes it,
  // but a failure partway through would otherwise skip that.
  CREATED_ROOMS.add(created)

  await page.goto(`/online?room=${created}`)
  await expect(page.getByTestId('waiting-actions-panel')).toBeVisible({ timeout: 60_000 })
  return created
}

test.describe('maia bot opponent', () => {
  test('the home page offers labelled strength levels next to the online options', async ({
    page,
  }) => {
    await page.goto('/')
    const picker = page.getByTestId('bot-levels')
    await expect(picker).toBeVisible()
    // Every level is offered with the rating it will actually play at, so the choice
    // is informed rather than a vague "easy/hard".
    for (const [levelId, rating] of [
      ['novice', '1100'],
      ['beginner', '1300'],
      ['casual', '1500'],
      ['club', '1700'],
      ['strong', '1900'],
    ] as const) {
      const button = page.getByTestId(`bot-level-${levelId}`)
      await expect(button).toBeVisible()
      await expect(button).toContainText(rating)
    }
    // It sits with the other ways to start a game rather than hidden elsewhere.
    await expect(page.getByTestId('online-play-btn')).toBeVisible()
    await expect(page.getByTestId('friend-play-btn')).toBeVisible()
  })

  test('a bot game seats a labelled bot and the bot answers a move', async ({ page }) => {
    const roomId = await startBotGame(page, 'novice')

    // The opponent must say what it is. A bot wearing a human name is the one thing
    // this feature must never do.
    await expect(page.getByTestId('opponent-bot-badge')).toBeVisible()
    await expect(page.getByTestId('opponent-name')).toContainText('ربات')

    const seated = await gameRow(roomId)
    expect(seated.opponent_is_bot, 'the room should be flagged as a bot game').toBe(true)
    expect(seated.black_player_id, 'the bot should hold the black seat').toBeTruthy()

    // White plays, and the bot has to answer on its own.
    await page.getByTestId('chess-square-e2').click()
    await page.getByTestId('chess-square-e4').click()

    await expect
      .poll(async () => (await storedMoves(roomId)).length, { timeout: 60_000 })
      .toBeGreaterThanOrEqual(2)

    const moves = await storedMoves(roomId)
    expect(moves[0].from_square + moves[0].to_square).toBe('e2e4')
    // The reply has to be a real move in the position the human left behind. An
    // illegal one would mean the model's output was not checked, and the server
    // refusing it is exactly the failure this guards against.
    expect(moves[1].ply).toBe(2)
    expect(['e7e5', 'e7e6', 'c7c5', 'c7c6', 'd7d5', 'd7d6', 'g8f6', 'g8h6', 'b8c6', 'a7a6', 'a7a5']).toContain(
      moves[1].from_square + moves[1].to_square
    )
  })

  /**
 * Both ends of the range, not just one.
 *
 * A single level would pass even with the strength still hardcoded, as long as the
 * hardcoded value happened to be the one being tested. Checking the weakest and the
 * strongest means no single constant can satisfy both.
 */
for (const [levelId, rating] of [
  ['novice', 1100],
  ['strong', 1900],
] as const) {
  test(`the ${levelId} level is stored and is the rating actually given to the model`, async ({
    page,
  }) => {
    const roomId = await startBotGame(page, levelId)

    // Stored on the game, so the strength is server-side and survives a reload or a
    // shared link rather than depending on this browser's localStorage.
    const stored = await gameRow(roomId)
    expect(stored.bot_rating, 'the chosen strength belongs on the game row').toBe(rating)
    expect(stored.opponent_is_bot).toBe(true)

    await page.getByTestId('chess-square-e2').click()
    await page.getByTestId('chess-square-e4').click()
    await expect
      .poll(async () => (await storedMoves(roomId)).length, { timeout: 60_000 })
      .toBeGreaterThanOrEqual(2)

    // The part that actually matters. Everything above only proves the number was
    // stored; this proves it reached elo_self. When the strength was hardcoded on the
    // client this read [1500] for every level while the stored row said 1100.
    const used = await maiaRatingsInFlight(page)
    expect(used.length, 'the bot should have run the model at least once').toBeGreaterThan(0)
    expect(
      used.every((value) => value === rating),
      `every inference should have run at ${rating}, got ${JSON.stringify(used)}`
    ).toBe(true)
  })
}

  test('a player stuck in matchmaking can switch to the bot from the waiting room', async ({
    page,
  }) => {
    const waitingRoomId = await startInWaitingRoom(page)

    // The panel is already up; the escape hatch appears once the countdown expires.
    const botButton = page.getByTestId('waiting-bot-btn')
    await expect(botButton).toBeVisible({ timeout: 60_000 })
    // It sits with the other two ways out of the search, not somewhere else on screen.
    await expect(page.getByTestId('waiting-retry-btn')).toBeVisible()
    await expect(page.getByTestId('waiting-share-btn')).toBeVisible()

    await botButton.click()
    // The address bar is rewritten in place, so the pattern alone would already
    // match. Waiting for it to differ is what proves a second room was opened.
    await expect
      .poll(() => new URL(page.url()).searchParams.get('room'), { timeout: 60_000 })
      .not.toBe(waitingRoomId)
    const botRoomId = new URL(page.url()).searchParams.get('room') ?? ''
    CREATED_ROOMS.add(botRoomId)

    // The same guarantees as a game started from the home page: the opponent is
    // labelled, and it is seated and rated as a bot game.
    await expect(page.getByTestId('opponent-bot-badge')).toBeVisible({ timeout: 60_000 })
    await expect(page.getByTestId('opponent-name')).toContainText('ربات')

const seated = await gameRow(botRoomId)
    expect(seated.opponent_is_bot).toBe(true)
    expect(seated.black_player_id, 'the bot should hold the black seat').toBeTruthy()

    // The waiting room it replaced is handed back rather than left queued, so the
    // player cannot later be matched into their own abandoned room.
    await expect
      .poll(async () => (await gameRow(waitingRoomId))?.status ?? null, { timeout: 30_000 })
      .not.toBe('waiting')
  })

  test('a finished bot game moves no rating for anyone', async ({ page, request }) => {
    const guest = `bot-unrated-${Date.now()}`
    CREATED_GUESTS.push(guest)
    await request.post('/api/profile/rating', { data: { clientId: guest, rating: 1400 } })

    const roomId = await startBotGame(page, 'novice')

    // Resign, which is the cheapest way to end a rated-eligible game.
    await page.getByTestId('chess-square-e2').click()
    await page.getByTestId('chess-square-e4').click()
    await expect.poll(async () => (await storedMoves(roomId)).length, { timeout: 60_000 }).toBeGreaterThanOrEqual(2)
    await page.getByTestId('chat-resign-btn').click()

    // Settling the rating happens after the result is committed, so it lands a moment
    // after the status flips. Reading too early would see a finished game that has not
    // been written up yet.
    await expect
      .poll(async () => (await gameRow(roomId)).rated_applied, { timeout: 30_000 })
      .toBe(true)
    await expect
      .poll(async () => (await gameRow(roomId)).status, { timeout: 30_000 })
      .not.toBe('active')

    const row = await gameRow(roomId)
    expect(row.rated_applied, 'a bot game is settled without touching a rating').toBe(true)

    // And the player's own stored rating is untouched.
    const ratings = (await (
      await request.get(`/api/chess/rooms/${roomId}/ratings`)
    ).json()) as { white: { rating: number; gamesPlayed: number } | null }
    expect(ratings.white?.rating ?? 1400).toBe(1400)
    expect(ratings.white?.gamesPlayed ?? 0).toBe(0)
  })
})
