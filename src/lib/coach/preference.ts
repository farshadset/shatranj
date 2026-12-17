/**
 * Which coach this browser reads reviews with.
 *
 * A preference and not a per-game setting, on the same reasoning as the board skin:
 * it is about how this reader likes to be told, not about one game, and a picker
 * that reset between games would be one that gets switched once and then forgotten.
 *
 * Starts on the professor rather than reading storage during the first render,
 * because the analysis page renders on the server too and the server has no storage.
 * The default is the voice that explains rather than the one that scolds, so a
 * first visit is not a first scolding.
 */

import { useCallback, useEffect, useState } from 'react'
import { isCoachId, type CoachId } from './personas'

const COACH_STORAGE_KEY = 'chillichess-coach'
const DEFAULT_COACH: CoachId = 'babak'

function readCoachPreference(): CoachId {
  try {
    const stored = window.localStorage.getItem(COACH_STORAGE_KEY)
    return isCoachId(stored) ? stored : DEFAULT_COACH
  } catch {
    return DEFAULT_COACH
  }
}

export function useCoachPreference(): {
  coachId: CoachId
  setCoachId: (id: CoachId) => void
} {
  const [coachId, setCoachIdState] = useState<CoachId>(DEFAULT_COACH)

  useEffect(() => {
    setCoachIdState(readCoachPreference())
  }, [])

  const setCoachId = useCallback((id: CoachId) => {
    setCoachIdState(id)
    try {
      window.localStorage.setItem(COACH_STORAGE_KEY, id)
    } catch {
      // Storage can be unavailable, e.g. in private browsing. The choice still
      // applies for this page even if it is forgotten.
    }
  }, [])

  return { coachId, setCoachId }
}
