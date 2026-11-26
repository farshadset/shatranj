/**
 * Whether the site's move and event sounds play.
 *
 * On by default, because a chess board that is silent while the opponent moves is a
 * board a player keeps checking. Off is remembered, because the site is also opened in
 * places where a chime is unwelcome, and asking again every visit would make the setting
 * a nag rather than a choice.
 *
 * The preference is shared by every page that makes a sound, so muting from a game's
 * settings also mutes the lobby's notifications and the puzzle's hints.
 */

import { useCallback, useEffect, useState } from 'react'

const SOUND_STORAGE_KEY = 'realtime-chess-sound'

/** Null until something reads it, so the value comes from storage rather than a guess. */
let current: boolean | null = null
const listeners = new Set<(enabled: boolean) => void>()

export function readSoundPreference(): boolean {
  try {
    return window.localStorage.getItem(SOUND_STORAGE_KEY) !== 'false'
  } catch {
    // Storage can be unavailable. Sound is on rather than broken, and the choice is
    // simply not remembered.
    return true
  }
}

/**
 * The answer the playback module uses.
 *
 * Read through the module's cached value rather than storage on every sound: a fast
 * game can ask several times a second, and localStorage is synchronous.
 */
export function isSoundEnabled(): boolean {
  if (typeof window === 'undefined') return false
  if (current === null) current = readSoundPreference()
  return current
}

function writeSoundPreference(enabled: boolean): void {
  try {
    window.localStorage.setItem(SOUND_STORAGE_KEY, enabled ? 'true' : 'false')
  } catch {
    // Nothing to do: the choice still applies for this visit even if it is forgotten.
  }
}

export function useSoundPreference(): {
  enabled: boolean
  setEnabled: (on: boolean) => void
} {
  const [enabled, setEnabledState] = useState(true)

  useEffect(() => {
    if (current === null) current = readSoundPreference()
    setEnabledState(current)
    const listener = (next: boolean) => setEnabledState(next)
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }, [])

  const setEnabled = useCallback((on: boolean) => {
    current = on
    listeners.forEach((listener) => listener(on))
    writeSoundPreference(on)
  }, [])

  return { enabled, setEnabled }
}
