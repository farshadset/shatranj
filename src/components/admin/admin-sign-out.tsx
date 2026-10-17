'use client'

import { useRouter } from 'next/navigation'
import { writeAdminFlag } from '@/lib/admin/client-flag'

/**
 * Signing out of the news section.
 *
 * Clearing the cookie is not enough on its own, and forgetting that is what makes a
 * control look broken: the cookie decides whether the news pages open, and a note in
 * `localStorage` decides whether the navigation draws the news link. Clearing only the
 * first leaves the link on screen, pointing at a page that now bounces the reader to the
 * sign-in form — the control appears not to have worked.
 *
 * The local note is cleared first so the link goes even if the request fails; a stale link
 * costs one confused click, whereas a stale cookie would keep the section readable to
 * anyone who later used this machine.
 */
export function AdminSignOut() {
  const router = useRouter()

  async function handleSignOut() {
    writeAdminFlag(false)

    try {
      await fetch('/api/admin/session', { method: 'DELETE' })
    } catch {
      // Nothing useful to say to someone leaving a page they are allowed to leave. The
      // cookie is time-limited anyway, so the worst case is this browser staying signed
      // in until it expires.
    }

    // A full load, not a push: the page being left has to be re-requested without the
    // cookie, and the sign-in page has to be rendered by the server.
    window.location.assign('/admin')
  }

  return (
    <button
      type="button"
      onClick={() => void handleSignOut()}
      data-testid="admin-signout-btn"
      className="shrink-0 rounded-full border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 transition hover:border-slate-500 hover:text-slate-100"
    >
      خروج
    </button>
  )
}