/**
 * Whether the board turns to face whoever has the move.
 *
 * A preference and not a per-game setting, on the same reasoning as the board skin:
 * it is about how this browser reads a game, not about one game, and a box that
 * resets between games is a box that gets switched once and then forgotten.
 *
 * On by default — the personal room, where one reader plays both sides, is unreadable
 * without it. Off only by an explicit `"false"`, which is the user's own hand: once
 * they switch it off the page stops turning everywhere, and it stays off until they
 * switch it back.
 *
 * The module holds the value rather than each hook's own state, for the reason
 * `premove-preference.ts` does: the settings panel writes it and the room reads it,
 * and two copies drift the moment the panel closes.
 */

import { useCallback, useEffect, useState } from 'react'

const BOARD_ROTATION_STORAGE_KEY = 'realtime-chess-board-rotation'

/** Null until something reads it, so the value comes from storage rather than a guess. */
let current: boolean | null = null
const listeners = new Set<(enabled: boolean) => void>()

/** Anything other than an explicit `"false"` counts as on. */
export function readBoardRotationPreference(): boolean {
  try {
    return window.localStorage.getItem(BOARD_ROTATION_STORAGE_KEY) !== 'false'
  } catch {
    return true
  }
}

function writeBoardRotationPreference(enabled: boolean): void {
  try {
    window.localStorage.setItem(BOARD_ROTATION_STORAGE_KEY, enabled ? 'true' : 'false')
  } catch {
    // Storage can be unavailable, e.g. in private browsing. The choice still applies
    // for this game even if it is forgotten.
  }
}

/**
 * Whether the board rotates with the move, and a way to turn it off or on.
 *
 * Starts at `true` rather than reading storage during the first render, because the
 * room renders on the server too and the server has no storage. The default is the
 * state the personal page would otherwise show after the user's own first visit set
 * it, so a first paint does not disagree with what the reader will already expect.
 */
export function useBoardRotationPreference(): {
  enabled: boolean
  setEnabled: (on: boolean) => void
} {
  const [enabled, setEnabledState] = useState(true)

  useEffect(() => {
    if (current === null) current = readBoardRotationPreference()
    setEnabledState(current)
    const listener = (next: boolean) => setEnabledState(next)
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }, [])

  const setEnabled = useCallback((on: boolean) => {
    // Told to everyone before being stored, so the room follows the click even where
    // storage refuses to write.
    current = on
    listeners.forEach((listener) => listener(on))
    writeBoardRotationPreference(on)
  }, [])

  return { enabled, setEnabled }
}
