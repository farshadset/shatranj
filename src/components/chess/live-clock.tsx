'use client'

import { memo, useEffect, useRef, useState } from 'react'

import { formatClock } from '@/lib/chess/clock-format'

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

/**
 * A drop smaller than this is the clock ticking; anything larger is a correction
 * arriving from the server, and making that correction in one frame reads as time
 * vanishing.
 */
const SNAP_MS = 250

/** Longer than this and the correction is too large to be a latency artefact. */
const MAX_SMOOTHED_MS = 4_000

/**
 * How long a correction is spread over. Long enough to read as motion, short
 * enough that the player is not watching a number that disagrees with the game.
 */
const SMOOTH_MS = 400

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
    // Re-seeded on every start. `now` is written only by the interval, so without
    // this the first frame after a turn begins is measured from whenever the
    // previous interval was last cleared.
    setNow(Date.now())
    // A tenth of a second is what the display needs: it renders centiseconds.
    const timer = window.setInterval(() => setNow(Date.now()), 100)
    return () => window.clearInterval(timer)
  }, [running, activeSince])

  // A clock that is not running shows exactly what the server last reported, so the
  // elapsed time is only subtracted while this seat holds the turn.
  const elapsed = running && activeSince !== null ? Math.max(0, now - activeSince) : 0
  const targetMs = Math.max(0, remainingMs - elapsed)

  // The server stamps its anchor the moment it records a move, but this client only
  // hears about it a moment later. Everything in between is real elapsed time, and
  // subtracting it in one frame is what made a turn appear to begin a second or two
  // lower than it should. The shown value therefore closes that gap over a few
  // frames instead of jumping to it.
  const [shownMs, setShownMs] = useState(targetMs)
  const shownRef = useRef(targetMs)
  const targetRef = useRef(targetMs)
  targetRef.current = targetMs
  /** Where the ramp started and when: kept across ticks so it measures its own
   *  progress instead of restarting on every snapshot. */
  const rampRef = useRef<{ fromMs: number; startedAt: number } | null>(null)
  const frameRef = useRef<number | null>(null)

  useEffect(() => {
    // A ramp already in flight reads the target through a ref on every frame, so it
    // follows a moving target by itself. Restarting it here would reset its progress
    // ten times a second and it would never arrive.
    if (rampRef.current !== null) return

    const drop = shownRef.current - targetMs
    if (drop <= SNAP_MS || drop > MAX_SMOOTHED_MS) {
      shownRef.current = targetMs
      setShownMs(targetMs)
      return
    }

    rampRef.current = { fromMs: shownRef.current, startedAt: performance.now() }
    const step = () => {
      const ramp = rampRef.current
      if (ramp === null) {
        frameRef.current = null
        return
      }
      const progress = Math.min(1, (performance.now() - ramp.startedAt) / SMOOTH_MS)
      // Interpolated against the live target rather than a captured one, so the ramp
      // lands exactly on the truth instead of trailing it by however much the clock
      // ticked while it ran.
      shownRef.current = ramp.fromMs + (targetRef.current - ramp.fromMs) * progress
      setShownMs(shownRef.current)
      if (progress < 1) {
        frameRef.current = requestAnimationFrame(step)
      } else {
        rampRef.current = null
        frameRef.current = null
      }
    }
    frameRef.current = requestAnimationFrame(step)
  }, [targetMs])

  // The ramp outlives the effect that started it, so it is cancelled on unmount
  // rather than in a cleanup that would also fire on every tick.
  useEffect(
    () => () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
    },
    []
  )

  const displayMs = Math.max(0, shownMs)
  const isLow = running && targetMs < LOW_TIME_MS
  const label = formatClock(displayMs)

  return (
    <div
      className={[
        'flex h-[40px] min-w-[90px] shrink-0 items-center justify-center rounded-[4px] px-2',
        label.length > 6 ? 'font-mono text-base font-semibold' : 'font-mono text-2xl font-semibold',
        'tabular-nums transition-colors',
        isLow
          ? 'bg-[#e05252] text-[#fff1f0]'
          : running
            ? 'bg-[#ebe9e5] text-[#262421]'
            : 'bg-[#403d39] text-[#7e766f]',
      ].join(' ')}
      data-testid={testId}
      role="timer"
    >
      <span dir="ltr">{label}</span>
    </div>
  )
})