import { NextResponse, type NextRequest } from 'next/server'
import {
  ADMIN_COOKIE,
  isAdminConfigured,
  verifyAdminToken,
} from '@/lib/admin/session'
import { safeNextPath } from '@/lib/admin/next-path'

/**
 * Keeping the news desk to the administrator.
 *
 * The desk is the only guarded part now. `/news` and `/api/news` are open, because an
 * article is only visible there once an administrator has published it — the pipeline
 * itself decides nothing about what a reader sees, so there is nothing in the store for
 * an unauthorised request to reach that has not been chosen already. Reading the feed
 * costs a file read and no scraper or translator call: the body of an article is fetched
 * only for a story that is already public.
 *
 * `/api/news/article` is the one reader-facing route that does work on demand, so it is
 * guarded the same way it always was: an unpublished story is a 404 for everybody but the
 * administrator, checked in the handler where the store is in hand.
 *
 * The check lives here rather than in the route handlers so that it cannot be forgotten by
 * the next desk route added under `/api/admin/news`, and so it runs before the handler
 * does: an unauthorised request never reaches the store.
 *
 * Unauthorised readers are sent to the sign-in page rather than shown an error, because
 * the overwhelmingly common reason to arrive here is to have followed the link without
 * being signed in — which is a thing to fix, not a fault to report.
 */

const ADMIN_ONLY = [
  { prefix: '/api/admin/news', api: true },
  { prefix: '/admin/news', api: false },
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
   * The news desk, and nothing else. The reader's `/news` is deliberately absent — it is
   * a public page now, and what it shows is only what an administrator published.
   *
   * `/api/news/article` is not in the matcher either: it is public for published stories
   * and hides drafts in the handler, which is the only place that knows the difference.
   * Guarding the whole `/api/news` prefix here would put the reader's feed back behind a
   * sign-in form, which is what the publishing step exists to avoid.
   */
  matcher: ['/admin/news', '/admin/news/:path*', '/api/admin/news/:path*'],
}