'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { fetchRoom } from '@/lib/chess/client'
import {
  clearStoredSession,
  listStoredSessions,
  roomResultSeen,
} from '@/lib/chess/session-storage'
import { ChessApiError } from '@/lib/chess/api-error'
import { isRoomBeingClosed } from '@/lib/chess/room-exit'
import { isCorrespondenceTimeControlMs } from '@/lib/chess/time-control'
import { reportAutoRecovery } from '@/lib/telemetry/recovery'

/** A finished game older than this is history, not something to be pulled into. */
const RESULT_RETURN_WINDOW_MS = 24 * 60 * 60 * 1000

/**
 * Takes the player back to a game this browser holds a seat in.
 *
 * A closed browser or a lost tab leaves a live game behind; without this, the
 * player lands on the home page and has to find the room again while the clock
 * runs. Mounted at the root so any page brings them back, and it stays out of
 * the room itself, which already owns that decision.
 *
 * Waiting rooms are not followed: a search left behind is ended, not resumed,
 * and home is where a new game starts. Two other cases are deliberately left
 * alone. Correspondence games are played over days, so being pulled out of
 * whatever page one opens would be wrong - the online button still offers
 * them. And a finished game is only followed until its result has been shown
 * once (the room marks it seen), so browsing the site after a game does not
 * keep reopening it.
 */
export function SeatReturn() {
  const router = useRouter()

  useEffect(() => {
    if (typeof window === 'undefined') return
    if (window.location.pathname.startsWith('/online')) return

    let cancelled = false
    void (async () => {
      for (const stored of listStoredSessions().slice(0, 5)) {
        // The room this tab just walked away from is being closed; returning
        // to it would undo the leave.
        if (isRoomBeingClosed(stored.roomId)) continue
        try {
          const { snapshot } = await fetchRoom(stored.roomId, stored.session.token)
          if (cancelled) return
          const botGame = Boolean(
            snapshot.players.white?.isBot || snapshot.players.black?.isBot,
          )
          if (botGame) continue
          if (isCorrespondenceTimeControlMs(snapshot.timeControlMs)) continue

          // A waiting room is a search, not a place to be pulled back into:
          // leaving it ends it, and the site's home is where a new game starts.
          // A running game is the opposite - the clock is going - so only that
          // one takes the page over.
          if (snapshot.status === 'active') {
            router.push(`/online?room=${stored.roomId}`)
            return
          }
          if (snapshot.status === 'waiting') continue
          // Finished: follow it once so the result is not lost unseen, but not
          // when it ended long ago or was already shown.
          const endedRecently =
            Date.now() - snapshot.updatedAt < RESULT_RETURN_WINDOW_MS
          if (endedRecently && !roomResultSeen(stored.roomId)) {
            router.push(`/online?room=${stored.roomId}`)
            return
          }
        } catch (error: unknown) {
          // A room the server says is gone will never come back, and a refused
          // token is just as final; a network failure might not be, so it is the
          // only answer that leaves the seat in storage.
          if (
            error instanceof ChessApiError &&
            (error.status === 401 ||
              error.status === 404 ||
              error.status === 410)
          ) {
            clearStoredSession(stored.roomId)
            if (error.status === 401) {
              reportAutoRecovery('stale-seat-token', {
                roomId: stored.roomId,
                detail: { status: 401, context: 'seat-return' },
              })
            }
          }
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [router])

  return null
}
