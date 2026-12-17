/**
 * Whether the coach comments on moves at all.
 *
 * Off by default: the coach's panel sits beside the board unasked, and a first
 * visit that is already being told what to think about every move is one where
 * the reader never chose to be coached. The switch is a checkbox on the panel
 * itself, remembered per browser so turning it on once does not mean turning it
 * on again every game.
 */

import { useCallback, useEffect, useState } from 'react'

const COACH_ENABLED_STORAGE_KEY = 'chillichess-coach-enabled'

let current: boolean | null = null
const listeners = new Set<(enabled: boolean) => void>()

export function readCoachEnabledPreference(): boolean {
  try {
    return window.localStorage.getItem(COACH_ENABLED_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

function writeCoachEnabledPreference(enabled: boolean): void {
  try {
    window.localStorage.setItem(
      COACH_ENABLED_STORAGE_KEY,
      enabled ? 'true' : 'false',
    )
  } catch {
    // Storage can be unavailable; the choice still applies for this page.
  }
}

export function useCoachEnabledPreference(): {
  enabled: boolean
  setEnabled: (on: boolean) => void
} {
  const [enabled, setEnabledState] = useState(false)

  useEffect(() => {
    if (current === null) current = readCoachEnabledPreference()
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
    writeCoachEnabledPreference(on)
  }, [])

  return { enabled, setEnabled }
}
