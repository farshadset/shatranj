'use client'

import { useEffect, useState } from 'react'

/**
 * A local note that this browser is signed in as the administrator.
 *
 * This is not permission. The cookie is: middleware refuses the news pages and the news
 * API without it, and nothing in the browser can talk this out of the way. What this is
 * for is deciding whether to draw the news link at all, which the cookie cannot answer —
 * it is `httpOnly` by design, so no script on the page is allowed to read it, and the
 * whole point of that is that nothing here should be able to.
 *
 * The two can disagree, and the direction of the disagreement is chosen. A flag with no
 * cookie behind it shows a link that leads to the sign-in page: mildly confusing for one
 * click. A cookie with no flag behind it hides a link the reader is entitled to use:
 * invisible, and never a way in.
 */

/** The `localStorage` key. Namespaced with the others so it is obvious what it is. */
export const ADMIN_SESSION_FLAG = 'chilli-admin-session'

/** Fired when this tab signs in or out, so the navigation redraws without a reload. */
const CHANGE_EVENT = 'chilli-admin-change'

export function readAdminFlag(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(ADMIN_SESSION_FLAG) === '1'
  } catch {
    // Private browsing and blocked storage both throw here. Neither is a reason to fail
    // the page: the sign-in page will set the flag again if it can.
    return false
  }
}

export function writeAdminFlag(signedIn: boolean): void {
  if (typeof window === 'undefined') return
  try {
    if (signedIn) window.localStorage.setItem(ADMIN_SESSION_FLAG, '1')
    else window.localStorage.removeItem(ADMIN_SESSION_FLAG)
  } catch {
    // As above: nothing to do, and nothing is lost — the cookie is the real answer.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT))
}

/**
 * Whether to draw the administrator's navigation.
 *
 * Read once on mount rather than during render: the value lives in `localStorage`, which
 * does not exist while a server component is rendering, and reading it there would give
 * two different answers for the same page — one on the server and one in the browser.
 *
 * Signing in reloads the page, so the only live change this has to catch is signing out,
 * and out on one tab is worth reflecting on the others. Hence the two listeners.
 */
export function useIsAdmin(): boolean {
  const [isAdmin, setIsAdmin] = useState(false)

  useEffect(() => {
    const read = () => setIsAdmin(readAdminFlag())
    read()

    window.addEventListener(CHANGE_EVENT, read)
    // `storage` only fires in *other* tabs, which is exactly the gap this one cannot see.
    window.addEventListener('storage', read)
    return () => {
      window.removeEventListener(CHANGE_EVENT, read)
      window.removeEventListener('storage', read)
    }
  }, [])

  return isAdmin
}