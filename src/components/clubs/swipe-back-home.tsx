'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useRef, type ReactNode } from 'react'

import { SWIPE_ENTER_LEFT_FLAG, SWIPE_SETTLE_EASING } from '@/lib/ui/swipe'

/**
 * The way back from the clubs page on a phone: drag the page right and it
 * slides off, the home page taking its place.
 *
 * The mirror of `SwipeToClubs`, without a preview: the page being revealed is
 * the home page, which is heavier than everything else on the site and is not
 * worth rendering twice for a gesture that lasts a quarter of a second. So the
 * current page slides away, the home page plays its entrance, and the route
 * changes behind them.
 *
 * The drag paints the DOM through a ref, one write per frame, so the page
 * follows the finger instead of a React render behind it.
 */

const MOBILE_QUERY = '(max-width: 1023px)'
const COMMIT_RATIO = 0.25
const SETTLE_MS = 220

const IGNORE_SELECTOR = [
  'button',
  'a',
  'input',
  'textarea',
  'select',
  'label',
  'summary',
  '[contenteditable="true"]',
  '[role="dialog"]',
  '[role="slider"]',
  '[data-swipe-ignore]',
  '[data-testid="chess-board"]',
  'canvas',
].join(',')

interface DragStart {
  x: number
  y: number
  tracking: boolean
  horizontal: boolean
}

export function SwipeBackHome({ children }: { children: ReactNode }) {
  const router = useRouter()
  const wrapperRef = useRef<HTMLDivElement | null>(null)
  const offset = useRef(0)
  const start = useRef<DragStart | null>(null)
  const lastPoint = useRef<{ x: number; t: number } | null>(null)
  const velocity = useRef(0)
  const width = useRef(1)
  const frame = useRef<number | null>(null)
  const commitTimer = useRef<number | null>(null)
  const resetTimer = useRef<number | null>(null)

  useEffect(() => {
    router.prefetch('/')
  }, [router])

  useEffect(
    () => () => {
      if (frame.current !== null) window.cancelAnimationFrame(frame.current)
      if (commitTimer.current) window.clearTimeout(commitTimer.current)
      if (resetTimer.current) window.clearTimeout(resetTimer.current)
    },
    [],
  )

  useEffect(() => {
    if (typeof window === 'undefined') return

    const paint = () => {
      if (!wrapperRef.current) return
      wrapperRef.current.style.transform =
        offset.current !== 0 ? `translateX(${offset.current}px)` : ''
    }

    const schedule = (value: number) => {
      offset.current = value
      if (frame.current !== null) return
      frame.current = window.requestAnimationFrame(() => {
        frame.current = null
        paint()
      })
    }

    const settle = (target: number) => {
      offset.current = target
      if (!wrapperRef.current) return
      wrapperRef.current.style.transition = `transform ${SETTLE_MS}ms ${SWIPE_SETTLE_EASING}`
      wrapperRef.current.style.transform = `translateX(${target}px)`
    }

    const onStart = (event: TouchEvent) => {
      if (event.touches.length !== 1 || offset.current !== 0) {
        start.current = null
        return
      }
      if (!window.matchMedia(MOBILE_QUERY).matches) {
        start.current = null
        return
      }
      const target = event.target
      if (!(target instanceof Element) || target.closest(IGNORE_SELECTOR)) {
        start.current = null
        return
      }
      if (wrapperRef.current) wrapperRef.current.style.transition = 'none'
      const touch = event.touches[0]
      start.current = { x: touch.clientX, y: touch.clientY, tracking: true, horizontal: false }
      width.current = Math.max(1, window.innerWidth)
      lastPoint.current = { x: touch.clientX, t: performance.now() }
      velocity.current = 0
    }

    const onMove = (event: TouchEvent) => {
      const state = start.current
      if (!state?.tracking || event.touches.length !== 1) return
      const touch = event.touches[0]
      const dx = touch.clientX - state.x
      const dy = touch.clientY - state.y

      if (!state.horizontal) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return
        if (Math.abs(dy) >= Math.abs(dx) || dx < 0) {
          state.tracking = false
          return
        }
        state.horizontal = true
      }

      const now = performance.now()
      const previous = lastPoint.current
      if (previous && now > previous.t) {
        velocity.current = (touch.clientX - previous.x) / (now - previous.t)
      }
      lastPoint.current = { x: touch.clientX, t: now }

      schedule(Math.min(width.current, dx))
    }

    const onEnd = () => {
      const state = start.current
      start.current = null
      if (!state?.horizontal) return

      const flicked = velocity.current > 0.45 && offset.current > width.current * 0.06
      if (offset.current >= width.current * COMMIT_RATIO || flicked) {
        settle(width.current)
        // The home page plays its entrance when it mounts; the flag is what
        // tells it this was a swipe and not a link.
        sessionStorage.setItem(SWIPE_ENTER_LEFT_FLAG, 'left')
        commitTimer.current = window.setTimeout(() => router.push('/'), SETTLE_MS)
      } else {
        settle(0)
        resetTimer.current = window.setTimeout(() => {
          if (!wrapperRef.current) return
          wrapperRef.current.style.transition = 'none'
          wrapperRef.current.style.transform = ''
          offset.current = 0
        }, SETTLE_MS)
      }
    }

    window.addEventListener('touchstart', onStart, { passive: true })
    window.addEventListener('touchmove', onMove, { passive: true })
    window.addEventListener('touchend', onEnd, { passive: true })
    window.addEventListener('touchcancel', onEnd, { passive: true })
    return () => {
      window.removeEventListener('touchstart', onStart)
      window.removeEventListener('touchmove', onMove)
      window.removeEventListener('touchend', onEnd)
      window.removeEventListener('touchcancel', onEnd)
    }
  }, [router])

  return (
    <div ref={wrapperRef} data-testid="clubs-swipe-back">
      {children}
    </div>
  )
}
