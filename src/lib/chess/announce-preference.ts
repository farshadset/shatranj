/**
 * Whether the opponent's moves are read aloud.
 *
 * A separate preference from voice control on purpose, and the reason is the whole
 * reason the feature exists. Reading the opponent's moves needs no microphone and no
 * speech recognition: it is speech synthesis, which every browser has, and it is
 * useful to somebody who has never heard of the microphone and never will be — a
 * player who is driving, or washing up, or simply not looking at the screen.
 *
 * Tying it to voice control would have meant the one setting that helps the most
 * people was locked behind the one that helps the fewest, and behind a permission
 * prompt.
 *
 * Off by default, because a page that starts talking is startling, and because a game
 * that announces every move of a long game is a game nobody will switch this on for.
 */

import { useCallback, useEffect, useState } from 'react'

const ANNOUNCE_STORAGE_KEY = 'realtime-chess-announce'

/** Null until something reads it, so the value comes from storage rather than a guess. */
let current: boolean | null = null
const listeners = new Set<(enabled: boolean) => void>()

export function readAnnouncePreference(): boolean {
  try {
    return window.localStorage.getItem(ANNOUNCE_STORAGE_KEY) === 'true'
  } catch {
    // Storage can be unavailable. Nothing is read aloud and nothing else breaks.
    return false
  }
}

function writeAnnouncePreference(enabled: boolean): void {
  try {
    window.localStorage.setItem(ANNOUNCE_STORAGE_KEY, enabled ? 'true' : 'false')
  } catch {
    // Nothing to do: the choice still applies for this game even if it is forgotten.
  }
}

export function useAnnouncePreference(): { enabled: boolean; setEnabled: (on: boolean) => void } {
  const [enabled, setEnabledState] = useState(false)

  useEffect(() => {
    if (current === null) current = readAnnouncePreference()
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
    writeAnnouncePreference(on)
  }, [])

  return { enabled, setEnabled }
}