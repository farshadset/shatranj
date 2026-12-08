'use client'

import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'

import { SWIPE_ENTER_LEFT_FLAG, SWIPE_SETTLE_EASING } from '@/lib/ui/swipe'

/**
 * The page under the home page, reached by dragging the finger left.
 *
 * The gesture is the phone's answer to the rail: on a narrow screen the
 * navigation is a bottom bar, and the next screen is one drag away instead of a
 * tap on a menu. Dragging moves the clubs page in from the right edge over the
 * home page; letting go past a third of the way commits to it, and letting go
 * earlier puts it back.
 *
 * The preview is the real page, not a picture of it: it loads while the finger
 * moves, so the commit is instant. It is imported lazily because the home page
 * is the busiest page on the site and most visits never swipe.
 *
 * The drag is painted straight onto the DOM through refs, one write per frame.
 * Doing it through React state re-renders the wrapper on every touchmove, which
 * on a phone shows up as the page lagging a few pixels behind the finger.
 */

const ClubsPreview = dynamic(
  () => import('@/components/clubs/clubs-page').then((mod) => mod.ClubsPage),
  { ssr: false },
)

const MOBILE_QUERY = '(max-width: 1023px)'
const COMMIT_RATIO = 0.28
const SETTLE_MS = 240
const TRAVEL_RATIO = 0.85
/** How far the page being left slides, as a percentage of its width. */
const HOME_PARALLAX = 22
/** How much it shrinks at full travel. */
const HOME_SHRINK = 0.04

/**
 * Where a drag must not start: anything the reader may be interacting with.
 * The chess board is listed because a horizontal piece drag is a move, not a
 * navigation, and a canvas covers boards that draw themselves.
 */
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

export function SwipeToClubs({ children }: { children: ReactNode }) {
  const router = useRouter()
  const [preview, setPreview] = useState(false)
  const [entering, setEntering] = useState(false)

  const homeRef = useRef<HTMLDivElement | null>(null)
  const overlayRef = useRef<HTMLDivElement | null>(null)
  const progress = useRef(0)
  const start = useRef<DragStart | null>(null)
  const lastPoint = useRef<{ x: number; t: number } | null>(null)
  const velocity = useRef(0)
  const width = useRef(1)
  const frame = useRef<number | null>(null)
  const openTimer = useRef<number | null>(null)
  const closeTimer = useRef<number | null>(null)

  // The element is built once, so painting a frame never re-renders the page
  // inside the sliding layer.
  const previewContent = useMemo(() => <ClubsPreview />, [])

  const paint = useCallback(() => {
    const p = progress.current
    if (homeRef.current) {
      homeRef.current.style.transform =
        p > 0
          ? `translateX(${-p * HOME_PARALLAX}%) scale(${1 - p * HOME_SHRINK})`
          : ''
    }
    if (overlayRef.current) {
      overlayRef.current.style.transform = `translateX(${(1 - p) * 100}%)`
    }
  }, [])

  const schedule = useCallback(
    (next: number) => {
      progress.current = next
      if (frame.current !== null) return
      frame.current = window.requestAnimationFrame(() => {
        frame.current = null
        paint()
      })
    },
    [paint],
  )

  const settle = useCallback((target: number) => {
    progress.current = target
    const transition = `transform ${SETTLE_MS}ms ${SWIPE_SETTLE_EASING}`
    if (homeRef.current) {
      homeRef.current.style.transition = transition
      homeRef.current.style.transform = `translateX(${-target * HOME_PARALLAX}%) scale(${
        1 - target * HOME_SHRINK
      })`
    }
    if (overlayRef.current) {
      overlayRef.current.style.transition = transition
      overlayRef.current.style.transform = `translateX(${(1 - target) * 100}%)`
    }
  }, [])

  // The first horizontal move mounts the overlay; paint it at the finger's
  // position as soon as it exists so it never flashes in from the edge.
  useLayoutEffect(() => {
    if (!preview) return
    if (homeRef.current) homeRef.current.style.transition = 'none'
    if (overlayRef.current) overlayRef.current.style.transition = 'none'
    paint()
  }, [preview, paint])

  useEffect(() => {
    router.prefetch('/clubs')
  }, [router])

  // Arrived from a rightward swipe on the clubs page: play the matching
  // entrance. The class is removed afterwards so it cannot fight a later drag.
  useEffect(() => {
    if (sessionStorage.getItem(SWIPE_ENTER_LEFT_FLAG) !== 'left') return
    sessionStorage.removeItem(SWIPE_ENTER_LEFT_FLAG)
    setEntering(true)
    const timer = window.setTimeout(() => setEntering(false), 380)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(
    () => () => {
      if (frame.current !== null) window.cancelAnimationFrame(frame.current)
      if (openTimer.current) window.clearTimeout(openTimer.current)
      if (closeTimer.current) window.clearTimeout(closeTimer.current)
    },
    [],
  )

  useEffect(() => {
    if (typeof window === 'undefined') return

    const onStart = (event: TouchEvent) => {
      if (event.touches.length !== 1 || progress.current > 0) {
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
      const touch = event.touches[0]
      start.current = {
        x: touch.clientX,
        y: touch.clientY,
        tracking: true,
        horizontal: false,
      }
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
        // A vertical gesture belongs to the page; a rightward one belongs to
        // whatever is to the left of this screen, which is nothing.
        if (Math.abs(dy) >= Math.abs(dx) || dx > 0) {
          state.tracking = false
          return
        }
        state.horizontal = true
        setPreview(true)
      }

      const now = performance.now()
      const previous = lastPoint.current
      if (previous && now > previous.t) {
        velocity.current = (touch.clientX - previous.x) / (now - previous.t)
      }
      lastPoint.current = { x: touch.clientX, t: now }

      schedule(Math.min(1, Math.max(0, -dx / (width.current * TRAVEL_RATIO))))
    }

    const onEnd = () => {
      const state = start.current
      start.current = null
      if (!state?.horizontal) return

      // A short but fast flick commits too: that is how the gesture feels on a
      // phone, and waiting for a third of the screen punishes a quick hand.
      const flicked = velocity.current < -0.45 && progress.current > 0.06
      if (progress.current >= COMMIT_RATIO || flicked) {
        settle(1)
        openTimer.current = window.setTimeout(() => router.push('/clubs'), SETTLE_MS)
      } else {
        settle(0)
        closeTimer.current = window.setTimeout(() => {
          setPreview(false)
          if (homeRef.current) {
            homeRef.current.style.transition = ''
            homeRef.current.style.transform = ''
          }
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
  }, [router, schedule, settle])

  return (
    <>
      {/* The screen being left slides a little and shrinks, so the incoming one
          reads as a layer above it rather than as a page replacing another. */}
      <div
        ref={homeRef}
        data-testid="swipe-home-content"
        className={entering ? 'swipe-enter-left' : undefined}
        style={{ transformOrigin: 'center' }}
      >
        {children}
      </div>

      {preview ? (
        <div
          ref={overlayRef}
          aria-hidden={progress.current < 1}
          data-testid="clubs-swipe-preview"
          className="fixed inset-0 z-[120] overflow-y-auto bg-[#0b0d12] lg:hidden"
          style={{
            transform: 'translateX(100%)',
            transition: 'none',
            // The page beneath must keep receiving the finger's moves; the
            // preview only shows what will be there when the finger lifts.
            pointerEvents: 'none',
            boxShadow: '-16px 0 48px rgba(0,0,0,0.6)',
          }}
        >
          {previewContent}
        </div>
      ) : null}
    </>
  )
}
