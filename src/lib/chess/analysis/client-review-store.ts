import { REVIEW_VERSION } from './review-version'
import type { GameAnalysis } from './types'

/**
 * A review built in the reader's own browser, kept beside them.
 *
 * The server keeps reviews in `game_reviews` because a finished game cannot change
 * and the review is the same answer for everyone who asks. A browser-built review is
 * the reader's own: it comes from their device's engine answers, so the natural place
 * to keep it is beside them. It also makes the second visit to a review as cheap as
 * the first. Bot games have always been built this way; a human game a player sat in
 * is built from the answers the live cache collected while they played.
 *
 * It is not left in localStorage, where any script on the page - or one glance at the
 * devtools' Application tab - would read the whole verdict. The entries live in this
 * module's memory and, so a revisit still finds them, in an IndexedDB object store
 * under an internal key. That is harder to stumble on, not impossible to reach: code
 * running in the page can still open the same store.
 *
 * The key carries `REVIEW_VERSION`, the same signal the server's rows carry, so a
 * change to the review's shape invalidates both stores at once.
 */

const DB_NAME = 'chillichess-internal'
const STORE_NAME = 'client-reviews'
const KEY_PREFIX = `v1.${REVIEW_VERSION}:`
const MAX_ENTRIES = 12

interface StoredReview {
  payload: GameAnalysis
  at: number
}

let memory: Map<string, StoredReview> | null = null
let dbPromise: Promise<IDBDatabase | null> | null = null

function openDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !window.indexedDB) {
    return Promise.resolve(null)
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const request = window.indexedDB.open(DB_NAME, 1)
        request.onupgradeneeded = () => {
          const db = request.result
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME)
          }
        }
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => resolve(null)
        request.onblocked = () => resolve(null)
      } catch {
        resolve(null)
      }
    })
  }
  return dbPromise
}

function keyOf(roomId: string, engineDepth: number): string {
  return `${roomId}:${engineDepth}`
}

async function loadAll(): Promise<Map<string, StoredReview>> {
  if (memory) return memory
  const entries = new Map<string, StoredReview>()
  const db = await openDb()
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const request = db
          .transaction(STORE_NAME, 'readonly')
          .objectStore(STORE_NAME)
          .openCursor()
        request.onsuccess = () => {
          const cursor = request.result
          if (!cursor) {
            resolve()
            return
          }
          const key = String(cursor.key)
          const value = cursor.value as StoredReview
          if (key.startsWith(KEY_PREFIX) && value && typeof value.at === 'number') {
            entries.set(key.slice(KEY_PREFIX.length), value)
          }
          cursor.continue()
        }
        request.onerror = () => resolve()
      } catch {
        resolve()
      }
    })
  }
  memory = entries
  return entries
}

async function persist(entries: Map<string, StoredReview>): Promise<void> {
  const db = await openDb()
  if (!db) return
  await new Promise<void>((resolve) => {
    try {
      const transaction = db.transaction(STORE_NAME, 'readwrite')
      const store = transaction.objectStore(STORE_NAME)
      store.clear()
      for (const [key, value] of entries) {
        store.put(value, `${KEY_PREFIX}${key}`)
      }
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => resolve()
      transaction.onabort = () => resolve()
    } catch {
      resolve()
    }
  })
}

/** The stored review for this room at this depth, or null when there is none. */
export async function readClientReview(
  roomId: string,
  engineDepth: number
): Promise<GameAnalysis | null> {
  const entry = (await loadAll()).get(keyOf(roomId, engineDepth))
  const payload = entry?.payload
  if (
    !payload ||
    payload.roomId !== roomId ||
    !Array.isArray(payload.whiteMoves) ||
    !Array.isArray(payload.blackMoves)
  ) {
    return null
  }
  return payload
}

/** Stores a review, replacing any earlier one for the same room and depth. */
export async function writeClientReview(
  roomId: string,
  engineDepth: number,
  payload: GameAnalysis
): Promise<void> {
  const entries = await loadAll()
  entries.set(keyOf(roomId, engineDepth), { payload, at: Date.now() })
  const newest = [...entries.entries()]
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, MAX_ENTRIES)
  memory = new Map(newest)
  await persist(memory)
}
