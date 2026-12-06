import { NextResponse, type NextRequest } from 'next/server'
import {
  ADMIN_COOKIE,
  isAdminConfigured,
  verifyAdminToken,
} from '@/lib/admin/session'
import { safeNextPath } from '@/lib/admin/next-path'

/**
 * Keeping the admin panel to the administrator.
 *
 * The panel — dashboard, games, players, anti-cheat, chat, news — is the guarded surface.
 * `/news` and `/api/news` stay open, because an article is visible there once an
 * administrator has published it — the publishing step decides nothing further about
 * what a reader sees. `/api/news/article` is the one reader-facing route that does work
 * on demand, so it is guarded the same way it always was: an unpublished story is a 404
 * for everybody but the administrator, checked in the handler where the store is in hand.
 *
 * `/admin` itself is not in this list: it is the sign-in page, whose job is to turn an
 * unauthentic visitor into an authenticated one. Everything under it is.
 *
 * The check lives here rather than in the route handlers so that it cannot be forgotten
 * when the next admin route is added under its prefix, and so it runs before the handler
 * does: an unauthorised request never reaches the store. (Each handler and page re-checks
 * the cookie anyway — defence in depth, and self-checking pages survive a matcher slip.)
 *
 * Unauthorised readers are sent to the sign-in page rather than shown an error, because
 * the overwhelmingly common reason to arrive here is to have followed the link without
 * being signed in — which is a thing to fix, not a fault to report.
 */

const ADMIN_ONLY = [
  { prefix: '/api/admin/overview', api: true },
  { prefix: '/api/admin/games', api: true },
  { prefix: '/api/admin/players', api: true },
  { prefix: '/api/admin/sessions', api: true },
  { prefix: '/api/admin/anti-cheat', api: true },
  { prefix: '/api/admin/chat', api: true },
  { prefix: '/api/admin/news', api: true },
  { prefix: '/api/admin/scale', api: true },
  { prefix: '/api/admin/discounts', api: true },
  { prefix: '/api/admin/clubs', api: true },
  { prefix: '/api/admin/deepseek', api: true },
  { prefix: '/api/admin/password', api: true },
  // Registration is signed-in-only; signing in with a passkey is not, and stays out of
  // this list on purpose.
  { prefix: '/api/admin/webauthn/register', api: true },
  { prefix: '/api/admin/webauthn/passkeys', api: true },
  { prefix: '/admin/games', api: false },
  { prefix: '/admin/sessions', api: false },
  { prefix: '/admin/errors', api: false },
  { prefix: '/admin/players', api: false },
  { prefix: '/admin/anti-cheat', api: false },
  { prefix: '/admin/chat', api: false },
  { prefix: '/admin/news', api: false },
  { prefix: '/admin/scale', api: false },
  { prefix: '/admin/discounts', api: false },
  { prefix: '/admin/clubs', api: false },
  { prefix: '/admin/settings', api: false },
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
    safeNextPath(`${pathname}${request.nextUrl.search}`, '/admin'),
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
  matcher: [
    '/admin/news',
    '/admin/news/:path*',
    '/admin/scale',
    '/admin/scale/:path*',
    '/admin/discounts',
    '/admin/discounts/:path*',
    '/admin/clubs',
    '/admin/clubs/:path*',
    '/admin/games',
    '/admin/games/:path*',
    '/admin/sessions',
    '/admin/sessions/:path*',
    '/admin/errors',
    '/admin/errors/:path*',
    '/admin/players',
    '/admin/players/:path*',
    '/admin/anti-cheat',
    '/admin/anti-cheat/:path*',
    '/admin/chat',
    '/admin/chat/:path*',
    '/admin/settings',
    '/admin/settings/:path*',
    '/api/admin/overview/:path*',
    '/api/admin/games/:path*',
    '/api/admin/players/:path*',
    '/api/admin/sessions/:path*',
    '/api/admin/anti-cheat/:path*',
    '/api/admin/chat/:path*',
    '/api/admin/news/:path*',
    '/api/admin/scale/:path*',
    '/api/admin/discounts/:path*',
    '/api/admin/clubs/:path*',
    '/api/admin/deepseek/:path*',
    '/api/admin/password/:path*',
    '/api/admin/webauthn/register/:path*',
    '/api/admin/webauthn/passkeys/:path*',
  ],
}