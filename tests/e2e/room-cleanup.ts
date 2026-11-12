import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Page } from '@playwright/test'

/**
 * Deleting the rooms a test run made.
 *
 * Every bot game is four rows in a shared database that belongs to nobody in
 * particular, and a run of these leaves one per test behind. Left alone they are not
 * merely untidy: a room whose test walked away from it mid-request holds a Postgres
 * transaction open, and enough of those stop PostgREST loading its schema cache, which
 * takes the whole Data API down and fails every other suite for reasons that have
 * nothing to do with them.
 *
 * Playwright does not load `.env.local`, so the keys are read from it directly rather
 * than from `process.env`.
 */
const CREATED_ROOMS = new Set<string>()

const env = (key: string): string => {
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

/** Children before parents: the sessions and moves reference the room. */
const TABLES = ['game_moves', 'game_chat', 'game_sessions', 'games'] as const

/** Deletes everything created so far and forgets it. Safe to call when there is none. */
export const cleanupRooms = async (): Promise<void> => {
  const url = env('SUPABASE_URL')
  const key = env('SUPABASE_SECRET_KEY') || env('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key || CREATED_ROOMS.size === 0) return

  const headers = { apikey: key, Authorization: `Bearer ${key}` }
  const filter = `room_id=in.(${[...CREATED_ROOMS].join(',')})`
  for (const table of TABLES) {
    await fetch(`${url}/rest/v1/${table}?${filter}`, { method: 'DELETE', headers })
  }
  CREATED_ROOMS.clear()
}

/** Remembers the room a test just landed in, so `cleanupRooms` can delete it. */
export const trackRoom = (page: Page): void => {
  const room = new URL(page.url()).searchParams.get('room')
  if (room) CREATED_ROOMS.add(room)
}

/** For API-level tests, which have no page to read the room id from. */
export const trackRoomId = (roomId: string): void => {
  if (roomId) CREATED_ROOMS.add(roomId)
}
