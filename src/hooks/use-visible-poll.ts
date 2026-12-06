'use client'

import { useEffect, useRef } from 'react'

interface VisiblePollOptions {
  /** Whether the poll should run at all. */
  enabled?: boolean
  /** Run once now when the document is already visible, before the first interval. */
  runOnStart?: boolean
}

/**
 * Repeats a read only while its document is visible.
 *
 * A hidden tab has nobody reading it. Letting its interval keep running spends a
 * request, a database read and an upstream connection on an answer that is not
 * being shown, and a browser left open overnight does that for hours. The return
 * to visibility is also the right time to read again: the tab catches up at once
 * instead of after one more interval.
 */
export function useVisiblePoll(
  callback: () => void | Promise<unknown>,
  intervalMs: number,
  options: VisiblePollOptions = {},
): void {
  const { enabled = true, runOnStart = false } = options
  const callbackRef = useRef(callback)
  const inFlight = useRef(false)

  useEffect(() => {
    callbackRef.current = callback
  }, [callback])

  useEffect(() => {
    if (!enabled) return

    let timer: number | null = null

    const run = () => {
      if (inFlight.current) return
      const result = callbackRef.current()
      if (!result || typeof (result as Promise<unknown>).then !== 'function') return
      inFlight.current = true
      void Promise.resolve(result)
        .catch(() => undefined)
        .finally(() => {
          inFlight.current = false
        })
    }

    const stop = () => {
      if (timer === null) return
      window.clearInterval(timer)
      timer = null
    }

    const start = (immediate: boolean) => {
      if (timer !== null) return
      if (immediate) run()
      timer = window.setInterval(run, intervalMs)
    }

    const sync = (immediate: boolean) => {
      if (document.visibilityState === 'visible') start(immediate)
      else stop()
    }

    sync(runOnStart)

    const onVisibility = () => sync(true)
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [enabled, intervalMs, runOnStart])
}
