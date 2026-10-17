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
 * A Supabase Realtime broadcast replaces that wait with a message. The payload is
 * deliberately empty: it says only "look again", carries no game state, and
 * reveals nothing that the recipient could not already read with their own token.
 * The client responds exactly as it responds to a poll, by asking the
 * authenticated endpoint for the snapshot, so the broadcast is a doorbell rather
 * than a channel for data.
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
 * Rings the doorbell for one room.
 *
 * Never throws and never rejects. The result is reported to the console so a
 * systematically broken configuration is visible in the logs rather than showing
 * up only as a game that feels slow.
 */
export function notifyRoomChanged(roomId: string): void {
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
