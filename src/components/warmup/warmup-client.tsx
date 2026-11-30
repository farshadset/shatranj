'use client'

import { useEffect } from 'react'
import { usePathname, useRouter } from 'next/navigation'

import { fetchClientEntitlements } from '@/lib/plans/client-entitlements'

/**
 * The pages a visitor is most likely to open from wherever they landed, in the
 * order the downloads should happen. The current page is skipped.
 */
const ROUTES = ['/bot', '/analysis', '/online', '/settings']

/**
 * Where the engine is worth starting before a question needs it. The home page is
 * here because its play controls lead straight to a board or a review; the bot and
 * personal ladders lead there even faster.
 */
const ENGINE_ROUTES = ['/', '/online', '/bot', '/personal', '/offline', '/analysis']

type NetworkInformation = {
  saveData?: boolean
  effectiveType?: string
}

type IdleWindow = Window & {
  requestIdleCallback?: (callback: () => void, options?: { timeout?: number }) => number
  cancelIdleCallback?: (id: number) => void
}

function connection(): NetworkInformation | null {
  const nav = navigator as Navigator & { connection?: NetworkInformation }
  return nav.connection ?? null
}

/**
 * A slow or metered connection should get the plan and nothing else. Route
 * prefetching and a 1.8MB engine download are exactly the things a visitor who
 * asked the browser to save data did not ask for.
 */
function shouldSkipHeavyWarmup(): boolean {
  const info = connection()
  if (!info) return false
  if (info.saveData) return true
  return info.effectiveType === 'slow-2g' || info.effectiveType === '2g'
}

/**
 * Starts the work that makes the first real action feel immediate.
 *
 * The plan lookup is first because every engine decision waits on it. Routes are
 * prefetched one at a time rather than in a burst, so the page the visitor is
 * actually on keeps the connection. The engine is a worker that streams its own
 * wasm; starting it here is the difference between a bot's first move arriving
 * after a download and arriving after a search.
 *
 * Mounted once at the root. It never renders anything and never throws: a warm-up
 * that fails is a warm-up that did not happen, not a page error.
 */
export function WarmupClient() {
  const router = useRouter()
  const pathname = usePathname()

  useEffect(() => {
    let cancelled = false
    const timers = new Set<number>()

    const later = (delay: number, task: () => void) => {
      const id = window.setTimeout(() => {
        timers.delete(id)
        if (!cancelled) task()
      }, delay)
      timers.add(id)
    }

    const heavyAllowed = !shouldSkipHeavyWarmup()

    void fetchClientEntitlements().then(() => {
      if (cancelled || !heavyAllowed) return

      if (ENGINE_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`))) {
        later(500, () => {
          void import('@/lib/chess/browser-engine')
            .then((engine) => engine.preloadBrowserEngine())
            .catch(() => {
              // A warm-up has no reader waiting for an error.
            })
        })
      }

      const pendingRoutes = ROUTES.filter(
        (route) => pathname !== route && !pathname.startsWith(`${route}/`)
      )
      pendingRoutes.forEach((route, index) => {
        later(1_200 + index * 400, () => router.prefetch(route))
      })
    })

    return () => {
      cancelled = true
      timers.forEach((id) => window.clearTimeout(id))
    }
  }, [pathname, router])

  return null
}
