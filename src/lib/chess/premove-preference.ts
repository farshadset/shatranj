/**
 * Whether the player wants pre-moves.
 *
 * A preference and not a per-game setting, on the same reasoning as the board skin:
 * it is about how this browser plays, not about one game, and a box that resets
 * between games is a box that gets switched on once and then forgotten.
 *
 * Off by default. Pre-moves exist to save time in bullet, and a player who has not
 * asked for them should not have the opponent's turn quietly accept clicks that
 * would otherwise be ignored — on a site with slow games that reads as a board that
 * drops moves.
 *
 * The module holds the value rather than each hook's own state, for the reason
 * `board-skin-preference.ts` does: the settings panel writes it and the room
 * reads it, and two copies drift the moment the panel closes.
 */

import { useCallback, useEffect, useState } from 'react'

const PREMOVE_STORAGE_KEY = 'realtime-chess-premove'

/** Null until something reads it, so the value comes from storage rather than a guess. */
let current: boolean | null = null
const listeners = new Set<(enabled: boolean) => void>()

/** Anything other than an explicit `"true"` counts as off. */
export function readPremovePreference(): boolean {
  try {
    return window.localStorage.getItem(PREMOVE_STORAGE_KEY) === 'true'
  } catch {
    // Storage can be unavailable, e.g. in private browsing. Pre-moves stay off and
    // the game is unaffected.
    return false
  }
}

function writePremovePreference(enabled: boolean): void {
  try {
    window.localStorage.setItem(PREMOVE_STORAGE_KEY, enabled ? 'true' : 'false')
  } catch {
    // Nothing to do: the choice still applies for this game even if it is forgotten.
  }
}

/**
 * Whether pre-moves are on, and a way to turn them on or off.
 *
 * Starts at `false` rather than reading storage during the first render, because the
 * room renders on the server too and the server has no storage. Reading after
 * mount is safe here — the default simply refuses the clicks, it does not change
 * what is on the board — but it is done in one effect anyway so the value cannot
 * differ between two components that mounted at different moments.
 */
export function usePremovePreference(): { enabled: boolean; setEnabled: (on: boolean) => void } {
  const [enabled, setEnabledState] = useState(false)

  useEffect(() => {
    if (current === null) current = readPremovePreference()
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
    writePremovePreference(on)
  }, [])

  return { enabled, setEnabled }
}