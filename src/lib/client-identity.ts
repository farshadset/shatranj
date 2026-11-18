/**
 * The browser's stable id.
 *
 * Kept in its own module because both the chess client and the telemetry beacon
 * need it, and telemetry must not pull the chess API client into every page just
 * to read one localStorage key. `game_sessions.client_id` is the column this id
 * already lands in, so the admin panel can count an event's browsers the same way
 * it counts a room's seats.
 */
const CLIENT_ID_STORAGE_KEY = 'realtime-chess-client-id'

/**
 * Reads the client id, creating it on first use. This is the stable identity the
 * server uses to tell "this browser" apart from "this player", so a guest that
 * retries matchmaking can never be seated in a room it already owns.
 */
export function getClientId(): string {
  if (typeof window === 'undefined') {
    return ''
  }
  const existing = window.localStorage.getItem(CLIENT_ID_STORAGE_KEY)?.trim() ?? ''
  if (existing) {
    return existing
  }
  const generated = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  window.localStorage.setItem(CLIENT_ID_STORAGE_KEY, generated)
  return generated
}
