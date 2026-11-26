/**
 * The level the puzzle tab was asked to start from.
 *
 * A preference rather than a per-puzzle setting, on the same reasoning as the board
 * skin: it is about how this browser practices, not about one puzzle. It is kept in
 * one place now that two pages write it — the puzzle tab's start question and the
 * settings page — because a key written by one and read by the other has to agree on
 * both its name and whose answer it is.
 *
 * Presence of the key is itself the answer: it covers «همه سطوح», which is a
 * legitimate choice and must not be asked about a second time. A browser that cannot
 * store it is asked again on every visit — a nuisance, but a smaller one than serving
 * a fresh 1500 solver a 2400 board.
 *
 * The key carries the player's identity, like the puzzle session key in the tab. A
 * single browser-wide key was read by the next account signed in on that browser, so
 * a brand-new registration inherited the guest's answer and was never asked — the
 * exact person the question exists for.
 */

import { useCallback, useEffect, useState } from 'react'

import { buildPlayerIdentity } from '@/lib/chess/client'
import {
  PUZZLE_DIFFICULTIES,
  type PuzzleDifficultyId,
} from '@/lib/chess/puzzle-selection'

const START_LEVEL_STORAGE_KEY = 'chilli-puzzle-start-level'

export function puzzleStartLevelStorageKey(ratingKey: string | null): string {
  return `${START_LEVEL_STORAGE_KEY}:${buildPlayerIdentity(ratingKey)}`
}

export function readPuzzleStartLevel(
  ratingKey: string | null,
): PuzzleDifficultyId | null {
  if (typeof window === 'undefined') return null
  try {
    const stored = window.localStorage
      .getItem(puzzleStartLevelStorageKey(ratingKey))
      ?.trim()
    if (!stored) return null
    if (stored === 'all') return 'all'
    return PUZZLE_DIFFICULTIES.some((difficulty) => difficulty.id === stored)
      ? (stored as PuzzleDifficultyId)
      : null // a value this module no longer knows is a value never given
  } catch {
    // Storage can be unavailable, e.g. in private browsing. The tab asks again.
    return null
  }
}

export function writePuzzleStartLevel(
  ratingKey: string | null,
  level: PuzzleDifficultyId,
): void {
  try {
    window.localStorage.setItem(puzzleStartLevelStorageKey(ratingKey), level)
  } catch {
    // Unwritable storage loses the answer, not the session.
  }
}

/**
 * The stored level, and a way to change it.
 *
 * Reads in an effect rather than during render because the identity is not known
 * until the rating key arrives: the same tab can begin as the guest this browser
 * used to be and only later learn which account is looking at it. `hasChosen`
 * separates «همه سطوح» from never having answered, which the level alone cannot.
 */
export function usePuzzleStartLevel(ratingKey: string | null): {
  level: PuzzleDifficultyId
  hasChosen: boolean
  setLevel: (level: PuzzleDifficultyId) => void
} {
  const [level, setLevelState] = useState<PuzzleDifficultyId>('all')
  const [hasChosen, setHasChosen] = useState(false)

  useEffect(() => {
    const stored = readPuzzleStartLevel(ratingKey)
    setLevelState(stored ?? 'all')
    setHasChosen(stored !== null)
  }, [ratingKey])

  const setLevel = useCallback(
    (next: PuzzleDifficultyId) => {
      writePuzzleStartLevel(ratingKey, next)
      setLevelState(next)
      setHasChosen(true)
    },
    [ratingKey],
  )

  return { level, hasChosen, setLevel }
}
