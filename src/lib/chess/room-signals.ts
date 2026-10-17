import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js'

/**
 * Listening for the "something in this room changed" doorbell.
 *
 * The server rings it after every write; this turns the ring into a callback. The
 * callback does nothing but ask the authenticated endpoint for the snapshot
 * again, exactly as a poll would, so no game state passes through the channel and
 * the token remains the only thing that can read a room.
 *
 * Without this the client has to discover a move by asking on a timer, and the
 * wait is charged to the clock of whoever is about to play: the server anchors
 * the clock the moment it records a move, so a turn noticed a poll interval late
 * loses that whole interval in one frame.
 *
 * Absence is not an error. A browser that cannot reach Realtime, or a deploy that
 * has not been given the public key, simply keeps polling on its own — the poll
 * is the fallback and stays in place for exactly this reason.
 */

/** Must match the server's event name; see realtime-notify.ts. */
const CHANGED_EVENT = 'changed'

/** The two env vars are inlined at build time, so they are read once. */
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const SUPABASE_PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY

let browserClient: SupabaseClient | null = null

/**
 * One client for the whole page.
 *
 * Realtime opens a WebSocket per client and reconnects it, so creating one per
 * room would mean a socket per subscription and a reconnect storm when moving
 * between rooms.
 */
function getBrowserClient(): SupabaseClient | null {
  if (browserClient) return browserClient
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) return null
  browserClient = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { params: { eventsPerSecond: 4 } },
  })
  return browserClient
}

/** Whether the doorbell is wired up at all, so the poll can relax when it is. */
export function roomSignalsAvailable(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY)
}

/**
 * Calls `onChanged` whenever the server says this room has moved on.
 *
 * Returns a function that unsubscribes. A failure to subscribe is reported and
 * then treated as "no signal available": the caller keeps polling, so a blocked
 * WebSocket costs the room its fast path and nothing else.
 */
export function subscribeToRoomSignals(roomId: string, onChanged: () => void): () => void {
  const client = getBrowserClient()
  if (!client) return () => {}

  let cancelled = false
  const channel: RealtimeChannel = client
    .channel(`room:${roomId}`)
    .on('broadcast', { event: CHANGED_EVENT }, () => {
      if (!cancelled) onChanged()
    })
    .subscribe((status) => {
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        console.warn('[realtime] could not listen for room changes:', roomId, status)
      }
    })

  return () => {
    cancelled = true
    void client.removeChannel(channel)
  }
}
