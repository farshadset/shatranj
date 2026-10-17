import { NextResponse, type NextRequest } from 'next/server'
import {
  ADMIN_COOKIE,
  isAdminConfigured,
  verifyAdminToken,
} from '@/lib/admin/session'
import { safeNextPath } from '@/lib/admin/next-path'

/**
 * Keeping the news section to the administrator.
 *
 * The news pages and the news API are one feature, so they are guarded together. Guarding
 * only the page would be the worst of both: the list would vanish while
 * `/api/news` went on handing the same stories — translated, scraped and cached — to
 * anyone who asked, and every photograph would still be served through the image proxy.
 * A link that is hidden is not a link that is closed.
 *
 * The check lives here rather than in the page or the route handlers so that it cannot be
 * forgotten by the next route added under `/api/news`, and so it runs before the handler
 * does: an unauthorised request never reaches the scraper, the translator or the store.
 *
 * Unauthorised readers are sent to the sign-in page rather than shown an error, because
 * the overwhelmingly common reason to arrive here is to have followed the link without
 * being signed in — which is a thing to fix, not a fault to report.
 */

const ADMIN_ONLY = [
  { prefix: '/api/news', api: true },
  { prefix: '/news', api: false },
]

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl

  const guarded = ADMIN_ONLY.find(
    (route) => pathname === route.prefix || pathname.startsWith(`${route.prefix}/`),
  )
  if (!guarded) return NextResponse.next()

  // Nothing to check against means nobody can pass, rather than everybody: a guard that
  // opens when it is not configured has silently stopped guarding.
  if (isAdminConfigured() && (await verifyAdminToken(request.cookies.get(ADMIN_COOKIE)?.value))) {
    return NextResponse.next()
  }

  if (guarded.api) {
    return NextResponse.json(
      { error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } },
      { status: 401 },
    )
  }

  const signIn = new URL('/admin', request.url)
  // Built from the path that was asked for, so it is on this site already; checked anyway
  // because it is about to be handed to a navigation, and `safeNextPath` is the one place
  // that knows what a dangerous path looks like.
  signIn.searchParams.set(
    'next',
    safeNextPath(`${pathname}${request.nextUrl.search}`),
  )
  return NextResponse.redirect(signIn)
}

export const config = {
  /**
   * The news pages and the news API, and nothing else. Named rather than written as a
   * negative lookahead over everything, so that a page added later is unprotected by
   * default and has to be added here on purpose — the failure being guarded against here
   * is publishing something by accident, not forgetting to protect it.
   */
  matcher: ['/news', '/news/:path*', '/api/news/:path*'],
}