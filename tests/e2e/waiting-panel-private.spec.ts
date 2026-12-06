import { test, expect, type Page } from '@playwright/test'
import { requireDataApi } from './data-api-guard'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

test.beforeAll(requireDataApi)

/**
 * Closing the waiting panel over a private room hides it; it does not withdraw the
 * room.
 *
 * The panel was written for the quick-match queue, where closing it is the way to
 * leave the search and the row is deleted. A private room — a link sent to a friend,
 * a published lobby game — has no ticket and no queue to leave, but the same close
 * handler ran, so the room was deleted and the friend's link went dead. The panel's
 * backdrop and Escape did the same, so this was one stray click away for every host
 * waiting on a named opponent.
 *
 * Here the host enters a private room directly with the seat token, hides the panel,
 * proves the row is still waiting, and then has a second client take the seat. The
 * game starting is the proof that the room outlived the panel.
 */

const CREATED_ROOMS = new Set<string>()

/** Playwright does not load .env.local, so cleanup needs it explicitly. */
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

const supabaseHeaders = (): Record<string, string> | null => {
  const url = supabaseEnv('SUPABASE_URL')
  const key = supabaseEnv('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) return null
  return { apikey: key, Authorization: `Bearer ${key}` }
}

const deleteTrackedRooms = async () => {
  const roomIds = [...CREATED_ROOMS]
  if (roomIds.length === 0) return
  const url = supabaseEnv('SUPABASE_URL')
  const headers = supabaseHeaders()
  if (!url || !headers) return
  const filter = `room_id=in.(${roomIds.join(',')})`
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

const enterPrivateRoom = async (
  page: Page,
  created: {
    snapshot: { roomId: string }
    session: { token: string; playerId: string; color: string | null; name: string }
  },
): Promise<string> => {
  const roomId = created.snapshot.roomId
  CREATED_ROOMS.add(roomId)

  await page.goto('/')
  await page.evaluate(
    ({ roomId, session }) => {
      localStorage.setItem(
        `realtime-chess-session:${roomId}`,
        JSON.stringify({ roomId, session }),
      )
    },
    { roomId, session: created.session },
  )
  await page.goto(`/online?room=${roomId}`)
  return roomId
}

test('hiding the waiting panel keeps a private invitation alive', async ({
  page,
  request,
}) => {
  const create = await request.post('/api/chess/rooms', {
    data: {
      name: 'میزبان دعوت',
      timeControlMinutes: 41,
      incrementSeconds: 7,
      clientId: `invite-host-${Date.now()}`,
    },
  })
  expect(create.ok(), await create.text()).toBe(true)
  const created = (await create.json()) as {
    snapshot: { roomId: string }
    session: { token: string; playerId: string; color: string | null; name: string }
  }
  const roomId = await enterPrivateRoom(page, created)

  await expect(page.getByTestId('waiting-actions-panel')).toBeVisible({
    timeout: 30_000,
  })
  await expect(page.getByTestId('waiting-panel-body')).toContainText(
    'این اتاق منتظر حریفه',
  )

  await page.getByTestId('waiting-close-btn').click()
  await expect(page.getByTestId('waiting-actions-panel')).toBeHidden()

  const url = supabaseEnv('SUPABASE_URL')
  const headers = supabaseHeaders()
  expect(url && headers, 'the database must be reachable for this assertion').toBeTruthy()
  const rows = (await (
    await fetch(`${url}/rest/v1/games?room_id=eq.${roomId}&select=status`, {
      headers: headers ?? {},
    })
  ).json()) as Array<{ status: string }>
  expect(rows, 'closing the panel must not withdraw the room').toHaveLength(1)
  expect(rows[0]?.status).toBe('waiting')

  const join = await request.post(`/api/chess/rooms/${roomId}/join`, {
    data: { name: 'دوست', clientId: `invite-friend-${Date.now()}` },
  })
  expect(join.ok(), await join.text()).toBe(true)

  // The friend followed the same link and was seated; the host is still white and
  // the game that was advertised is the game being played.
  await expect(page.getByTestId('first-move-timer')).toBeVisible({
    timeout: 30_000,
  })
  await expect(page.getByTestId('waiting-actions-panel')).toBeHidden()
  await expect(page.getByTestId('room-not-found')).toHaveCount(0)
})
