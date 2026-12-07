/**
 * Telling a room's clients that something changed, so they fetch it.
 *
 * The reason this exists: the room clock is anchored to the instant the server
 * records a move, and a client can only start counting down once it knows the turn
 * has changed hands. With polling alone that knowledge arrived a full poll
 * interval late, and the whole gap was subtracted from the new player's clock in
 * one frame — the "my time just jumped down two seconds" effect. It also made
 * every game cost thousands of serverless invocations just to watch a board that
 * changes a few times a minute.
 *
 * The fast path is now this process's own doorbell: a room page holds a request
 * open on `/api/chess/rooms/<id>/events`, and a write answers it immediately (see
 * `waitForRoomChange`). That is the shortest path between two players, and it does
 * not depend on the browser's WebSocket to Supabase surviving an Iranian network.
 *
 * The Supabase Realtime broadcast is kept as well, for any client from before the
 * doorbell moved here. Its payload is deliberately empty: it says only "look
 * again", carries no game state, and reveals nothing that the recipient could not
 * already read with their own token. The client responds exactly as it responds to
 * a poll, by asking the authenticated endpoint for the snapshot, so it is a
 * doorbell rather than a channel for data.
 *
 * Broadcast rather than `postgres_changes` on purpose. `postgres_changes` would
 * need `games` in the realtime publication, which means granting read access to
 * every row in it — the whole game state, to anyone holding the public key. A
 * broadcast channel is public but carries only what the server chooses to put in
 * it, and needs no table policy at all.
 *
 * Delivery is best effort. Every mutation also bumps `games.version`, and the
 * client still polls, so a broadcast that never arrives costs latency and nothing
 * else. That is why nothing here is awaited into a caller's error path: a game
 * must not fail because a doorbell could not be rung.
 */

/** The event name both ends agree on. */
const CHANGED_EVENT = 'changed'

/** The channel prefix, mirrored by the browser subscriber. */
const TOPIC_PREFIX = 'room:'

/** A doorbell that is never answered is not worth a request hanging around. */
const NOTIFY_TIMEOUT_MS = 2_000

export function roomTopic(roomId: string): string {
  return `${TOPIC_PREFIX}${roomId}`
}

/**
 * The doorbell, inside this process.
 *
 * A room page holds one request open on `/api/chess/rooms/<id>/events`; a write
 * rings it and the held request answers immediately. That is the shortest path
 * between two players, and it does not depend on the browser's WebSocket to
 * Supabase surviving an Iranian network — which is what used to force the client
 * onto its 300ms fallback poll.
 *
 * The held request carries no game state, only "look again", so a stranger who
 * guessed a room id learns nothing they could not already see. The seat is still
 * checked before the request is held, so the waiters belong to the two players.
 *
 * This is per-process memory, so it is a single-instance design: with two servers
 * behind a load balancer, a write on one rings only its own waiters. The client
 * still polls, so a missed ring costs latency and nothing else.
 */
type RoomWaiters = Map<string, Set<(changed: boolean) => void>>

/**
 * The registry lives on `globalThis`, not in this module.
 *
 * Next compiles every route into its own server bundle, so a module-level `Map` is
 * a different map in the route that writes and the route that holds the request:
 * the doorbell would ring in a room with nobody in it. `globalThis` is the one
 * object every bundle in the process shares, and the key is namespaced so nothing
 * else can collide with it.
 */
const HUB_KEY = '__chillichessRoomDoorbells'

function roomWaiters(): RoomWaiters {
  const scope = globalThis as unknown as Record<string, unknown>
  const existing = scope[HUB_KEY] as RoomWaiters | undefined
  if (existing) return existing
  const created: RoomWaiters = new Map()
  scope[HUB_KEY] = created
  return created
}

/** One room cannot hold more than this many open doorbells. */
const MAX_WAITERS_PER_ROOM = 256

/**
 * Waits for a write in one room, or until the timeout, and answers whether one
 * landed. The caller's abort signal (the browser hanging up) releases the waiter.
 */
export function waitForRoomChange(
  roomId: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const hub = roomWaiters()
    const set = hub.get(roomId) ?? new Set<(changed: boolean) => void>()
    if (set.size >= MAX_WAITERS_PER_ROOM) {
      resolve(false)
      return
    }

    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null

    const finish = (changed: boolean): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      set.delete(finish)
      if (set.size === 0) hub.delete(roomId)
      signal?.removeEventListener("abort", onAbort)
      resolve(changed)
    }
    const onAbort = (): void => finish(false)

    hub.set(roomId, set)
    set.add(finish)
    timer = setTimeout(() => finish(false), timeoutMs)
    signal?.addEventListener("abort", onAbort, { once: true })
    // A signal that aborted before this call still has to release the request.
    if (signal?.aborted) finish(false)
  })
}

/** Wakes this process's waiters. Called by every write, before the broadcast. */
function ringLocalWaiters(roomId: string): void {
  const set = roomWaiters().get(roomId)
  if (!set) return
  // Copy first: each finish deletes itself from the live set as it resolves.
  for (const finish of [...set]) finish(true)
}

/**
 * Rings only this process's waiters for an exact key.
 *
 * The classroom client holds a local request and never subscribes to a Supabase
 * broadcast, so its writes must not pay for one. Keeping the local ring separate
 * from `notifyRoomChanged` is the difference between a database write and a
 * database write plus an HTTP call nobody is listening to.
 */
export function notifyLocalRoomChanged(key: string): void {
  ringLocalWaiters(key)
}

/** Rings every local waiter whose key starts with the prefix. */
export function notifyLocalRoomPrefix(prefix: string): void {
  const hub = roomWaiters()
  for (const [key, set] of hub) {
    if (!key.startsWith(prefix)) continue
    for (const finish of [...set]) finish(true)
  }
}

/**
 * Rings the doorbell for one room.
 *
 * Never throws and never rejects. The result is reported to the console so a
 * systematically broken configuration is visible in the logs rather than showing
 * up only as a game that feels slow.
 */
export function notifyRoomChanged(roomId: string): void {
  // The players' own server answers first: it is the shortest path to their page.
  ringLocalWaiters(roomId)

  const base = process.env.SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!base || !key) return

  const url = `${base.replace(/\/+$/, '')}/realtime/v1/api/broadcast/${encodeURIComponent(
    roomTopic(roomId)
  )}/events/${CHANGED_EVENT}`

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), NOTIFY_TIMEOUT_MS)
  void fetch(url, {
    method: 'POST',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    // An empty object is the payload the SDK requires; nothing about the game
    // goes in it.
    body: '{}',
    signal: controller.signal,
    cache: 'no-store',
  })
    .then((response) => {
      if (response.status !== 202) {
        console.warn('[realtime] room doorbell was not accepted:', roomId, response.status)
      }
    })
    .catch((error: unknown) => {
      // AbortError is the timeout above and needs no noise of its own.
      if (error instanceof Error && error.name === 'AbortError') return
      console.warn('[realtime] could not ring the doorbell for room', roomId, error)
    })
    .finally(() => {
      clearTimeout(timer)
    })
}
