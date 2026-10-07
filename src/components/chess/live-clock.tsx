'use client'

import { memo, useEffect, useState } from 'react'
import { Timer } from 'lucide-react'

/**
 * A clock that ticks itself, drawn the way chess.com draws it.
 *
 * The room's clocks used to be driven by a single 100ms timer in ChessRoom that
 * wrote to component state, which re-rendered the whole room — board, move list,
 * chat, both player bars — ten times a second for the entire length of a game. Only
 * these two numbers actually change on that tick, so the timer lives here instead and
 * the room re-renders only when something structural happens.
 *
 * The time is still derived from the server's snapshot rather than counted locally:
 * `remainingMs` is what the server last reported and `activeSince` is when it reported
 * it, so a late poll or a dropped connection cannot make the clock drift away from the
 * truth the moment the next snapshot arrives.
 *
 * `running` means this seat is the one counting down, not merely that the game is
 * under way. Only one clock runs at a time and the server agrees with that: it drains
 * the clock of the side to move. A bar that ran on "the game is active" alone would
 * empty both clocks in step, and the highlight would stop meaning whose turn it is.
 *
 * The clock is the brightest object in the bar, and only for the player to move,
 * because that is the one thing a player looks at most often.
 */

/** Below this, the clock turns red: a player needs to know the game is nearly over. */
const LOW_TIME_MS = 30_000

export const LiveClock = memo(function LiveClock({
  remainingMs,
  activeSince,
  running,
  testId,
}: {
  remainingMs: number
  activeSince: number | null
  /** True while this seat is the side to move. */
  running: boolean
  testId?: string
}) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!running || activeSince === null) return
    // A tenth of a second is what the display needs: it renders centiseconds.
    const timer = window.setInterval(() => setNow(Date.now()), 100)
    return () => window.clearInterval(timer)
  }, [running, activeSince])

  // A clock that is not running shows exactly what the server last reported, so the
  // elapsed time is only subtracted while this seat holds the turn.
  const elapsed = running && activeSince !== null ? Math.max(0, now - activeSince) : 0
  const displayMs = Math.max(0, remainingMs - elapsed)
  const isLow = running && displayMs < LOW_TIME_MS

  return (
    <div
      className={[
        'flex h-11 min-w-[5.5rem] shrink-0 items-center justify-center gap-1.5 rounded-md px-3',
        'font-mono text-[22px] font-bold tabular-nums transition-colors',
        isLow
          ? 'bg-[#e05252] text-[#fff1f0]'
          : running
            ? 'bg-[#ebe9e5] text-[#262421]'
            : 'bg-[#3a3937] text-[#a9a49c]',
      ].join(' ')}
      data-testid={testId}
      role="timer"
    >
      <Timer aria-hidden className="h-5 w-5 shrink-0 opacity-80" />
      <span>{formatClock(displayMs)}</span>
    </div>
  )
})

function formatClock(ms: number): string {
  const clampedMs = Math.max(0, Math.floor(ms))
  const totalSeconds = Math.floor(clampedMs / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  const centiseconds = Math.floor((clampedMs % 1000) / 10)
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60)
    const minutesRemainder = minutes % 60
    return `${String(hours).padStart(2, '0')}:${String(minutesRemainder).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  }
  if (minutes < 1) {
    return `${String(seconds).padStart(2, '0')}.${String(centiseconds).padStart(2, '0')}`
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}