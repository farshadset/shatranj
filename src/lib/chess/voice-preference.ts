/**
 * Whether the player wants to move pieces by talking.
 *
 * A preference and not a per-game setting, on the same reasoning as pre-moves and the
 * board skin: it is about how this browser plays, not about one game.
 *
 * Off by default, and more firmly than the other two. A microphone that starts
 * listening without being asked is not a setting that defaults on — it is a surprise,
 * and it is a surprise that has to be undone by finding the control that turns it off.
 * Nobody should find this switched on by someone else's decision.
 *
 * The module holds the value rather than each hook's own state, for the reason
 * `board-skin-preference.ts` does: the settings panel writes it and the room reads
 * it, and two copies drift the moment the panel closes.
 */

import { useCallback, useEffect, useState } from 'react'

const VOICE_STORAGE_KEY = 'realtime-chess-voice'
const VOICE_LANGUAGE_STORAGE_KEY = 'realtime-chess-voice-language'

/** Null until something reads it, so the value comes from storage rather than a guess. */
let current: boolean | null = null
const listeners = new Set<(enabled: boolean) => void>()

/** Anything other than an explicit `"true"` counts as off. */
export function readVoicePreference(): boolean {
  try {
    return window.localStorage.getItem(VOICE_STORAGE_KEY) === 'true'
  } catch {
    // Storage can be unavailable, e.g. in private browsing. Voice control stays off.
    return false
  }
}

function writeVoicePreference(enabled: boolean): void {
  try {
    window.localStorage.setItem(VOICE_STORAGE_KEY, enabled ? 'true' : 'false')
  } catch {
    // Nothing to do: the choice still applies for this game even if it is forgotten.
  }
}

export function useVoicePreference(): { enabled: boolean; setEnabled: (on: boolean) => void } {
  const [enabled, setEnabledState] = useState(false)

  useEffect(() => {
    if (current === null) current = readVoicePreference()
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
    writeVoicePreference(on)
  }, [])

  return { enabled, setEnabled }
}