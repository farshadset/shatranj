'use client'

import { useEffect } from 'react'

/**
 * Counts page views and the seconds they were on screen.
 *
 * Sends only the path and a rounded number of seconds - no id, no cookie - and
 * the server resolves device and city from the request itself. Admin and API
 * paths are not an audience, so they are not counted. Mounted once at the root;
 * the layout survives client-side navigation, which is why the path is watched
 * rather than read once.
 */
export function VisitBeacon() {
  useEffect(() => {
    const send = (path: string, seconds: number, keepalive: boolean) => {
      if (!path || path.startsWith('/admin') || path.startsWith('/api')) return
      if (seconds < 2) return
      try {
        void fetch('/api/visits', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ path, seconds }),
          keepalive,
        }).catch(() => undefined)
      } catch {
        // The page is going away; there is nobody left to tell.
      }
    }

    let path = window.location.pathname
    let enteredAt = Date.now()
    const flush = (keepalive: boolean) => {
      send(path, Math.round((Date.now() - enteredAt) / 1000), keepalive)
      enteredAt = Date.now()
    }

    const onRouteChange = () => {
      if (window.location.pathname === path) return
      flush(false)
      path = window.location.pathname
      enteredAt = Date.now()
    }
    const onVisibilityChange = () => {
      // A hidden tab may never come back: count what it has, and start over if
      // it does.
      if (document.visibilityState === 'hidden') flush(true)
      else enteredAt = Date.now()
    }
    const onPageHide = () => flush(true)

    const timer = window.setInterval(onRouteChange, 1000)
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('pagehide', onPageHide)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('pagehide', onPageHide)
    }
  }, [])

  return null
}
