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
 * The key carries `REVIEW_VERSION`, the same signal the server's rows carry, so a
 * change to the review's shape invalidates both stores at once.
 */

const STORE_KEY = `chillichess.client-reviews.v1.${REVIEW_VERSION}`
const MAX_ENTRIES = 12

interface StoredReview {
  payload: GameAnalysis
  at: number
}

type Store = Record<string, StoredReview>

function storage(): Storage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function load(): Store {
  const store = storage()
  if (!store) return {}
  try {
    const raw = store.getItem(STORE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Store
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function save(store: Store): void {
  const client = storage()
  if (!client) return
  try {
    const entries = Object.entries(store)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, MAX_ENTRIES)
    client.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(entries)))
  } catch {
    // Quota exceeded or storage disabled. The review is still shown; it just will not
    // be there on the next visit.
  }
}

function keyOf(roomId: string, engineDepth: number): string {
  return `${roomId}:${engineDepth}`
}

/** The stored review for this room at this depth, or null when there is none. */
export function readClientReview(
  roomId: string,
  engineDepth: number
): GameAnalysis | null {
  const entry = load()[keyOf(roomId, engineDepth)]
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
export function writeClientReview(
  roomId: string,
  engineDepth: number,
  payload: GameAnalysis
): void {
  const store = load()
  store[keyOf(roomId, engineDepth)] = { payload, at: Date.now() }
  save(store)
}
