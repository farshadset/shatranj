/**
 * A room this tab is leaving, recorded so the page it lands on can close it.
 *
 * `pagehide` cannot tell a reload from a navigation away, and the two need
 * opposite answers: a reload keeps the search, leaving ends it. So the leaving
 * page only leaves a note - in sessionStorage, which is per tab, survives a
 * reload and dies with the tab - and the next page decides: loading the same
 * room clears the note, any other page closes the room.
 *
 * Closing the tab outright loses the note, and that case is already covered
 * without it: the ticket has a deadline, and the claim refuses a host whose
 * session has not been seen for a couple of minutes.
 */

const LEAVE_PREFIX = 'realtime-chess-leave:'

/**
 * Rooms this tab is closing right now.
 *
 * The cancel is a request, not a lock: the seat check that runs on the same
 * page load could read the room before the cancel lands and pull the player
 * back into a room they just left. In memory because it only has to outlive
 * this tab's own page load.
 */
const closingRooms = new Set<string>()

export function isRoomBeingClosed(roomId: string): boolean {
  return closingRooms.has(roomId)
}

export function markRoomClosing(roomId: string): void {
  closingRooms.add(roomId)
}

export interface PendingRoomLeave {
  roomId: string
  clientId: string
}

function leaveStorage(): Storage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.sessionStorage
  } catch {
    // Storage disabled: the deadline and the presence check still apply.
    return null
  }
}

/** Records that this tab is walking away from `roomId`. */
export function markRoomLeave(roomId: string, clientId: string): void {
  const store = leaveStorage()
  if (!store) return
  try {
    store.setItem(LEAVE_PREFIX + roomId, JSON.stringify({ roomId, clientId }))
  } catch {
    // Full or refused storage is not a reason to hold the navigation.
  }
}

export function clearRoomLeave(roomId: string): void {
  const store = leaveStorage()
  if (!store) return
  try {
    store.removeItem(LEAVE_PREFIX + roomId)
  } catch {
    // Nothing to do: the note is already unreachable.
  }
}

/** Every note left in this tab, oldest first is not needed: each is independent. */
export function listPendingRoomLeaves(): PendingRoomLeave[] {
  const store = leaveStorage()
  if (!store) return []
  const leaves: PendingRoomLeave[] = []
  try {
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index)
      if (!key?.startsWith(LEAVE_PREFIX)) continue
      const raw = store.getItem(key)
      if (!raw) continue
      try {
        const parsed = JSON.parse(raw) as PendingRoomLeave
        if (parsed?.roomId && parsed?.clientId) leaves.push(parsed)
      } catch {
        // A note this browser cannot read is a note it does not have.
      }
    }
  } catch {
    return []
  }
  return leaves
}
