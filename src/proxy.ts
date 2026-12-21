import { NextResponse, type NextRequest } from 'next/server'
import {
  ADMIN_COOKIE,
  isAdminConfigured,
  verifyAdminPrincipal,
  type AdminPrincipal,
} from '@/lib/admin/session'
import { hasPermission, landingPath } from '@/lib/admin/permissions'
import { safeNextPath } from '@/lib/admin/next-path'

/**
 * Keeping each part of the panel to the administrators who may use it.
 *
 * This file answers two questions cheaply, from the signed cookie only: is this a valid
 * session, and does its permission list contain the section's capability? It deliberately
 * does not read the database (one query per asset request is too expensive, and the
 * proxy runs before every matched page and API call). The route handlers and pages re-read the administrator row, so revocation
 * and permission edits take effect immediately even while a signed cookie still verifies.
 *
 * `/admin` itself is not in this list: it is the sign-in page, and for a signed-in
 * administrator it is the owner's dashboard — the page itself redirects non-owners to a
 * section they can use. `/api/admin/join`, `/api/admin/session` and the passkey sign-in
 * routes stay out too: they run before there is a cookie, and the invite token they carry
 * is the credential.
 *
 * Unauthorised readers are sent to the sign-in page rather than shown an error, because
 * the overwhelmingly common reason to arrive here is to have followed the link without
 * being signed in — which is a thing to fix, not a fault to report.
 */

type Rule = {
  prefix: string
  api: boolean
  ownerOnly?: boolean
  anyAdmin?: boolean
  read?: string
  write?: string
}

const RULES: Rule[] = [
  { prefix: '/api/admin/overview', api: true, ownerOnly: true },
  { prefix: '/api/admin/games', api: true, read: 'games.view', write: 'games.manage' },
  { prefix: '/api/admin/players', api: true, read: 'players.view', write: 'players.manage' },
  { prefix: '/api/admin/play-bans', api: true, read: 'players.view', write: 'players.manage' },
  { prefix: '/api/admin/sessions', api: true, read: 'sessions.view', write: 'sessions.manage' },
  { prefix: '/api/admin/anti-cheat', api: true, read: 'anti-cheat.view', write: 'anti-cheat.manage' },
  { prefix: '/api/admin/chat', api: true, read: 'chat.view', write: 'chat.manage' },
  { prefix: '/api/admin/news', api: true, read: 'news.view', write: 'news.manage' },
  { prefix: '/api/admin/deepseek', api: true, read: 'news.manage', write: 'news.manage' },
  { prefix: '/api/admin/discounts', api: true, read: 'discounts.view', write: 'discounts.manage' },
  { prefix: '/api/admin/clubs', api: true, read: 'clubs.view', write: 'clubs.manage' },
  { prefix: '/api/admin/arena', api: true, read: 'arena.view', write: 'arena.manage' },
  { prefix: '/api/admin/unmatched', api: true, read: 'unanswered.view' },
  { prefix: '/api/admin/errors', api: true, read: 'errors.view' },
  { prefix: '/api/admin/scale', api: true, read: 'scale.view' },
  { prefix: '/api/admin/backups', api: true, read: 'backups.view', write: 'backups.manage' },
  { prefix: '/api/admin/password', api: true, ownerOnly: true },
  // Registration and revocation of the owner's own passkeys; the team's devices are
  // managed per-admin under /api/admin/users.
  { prefix: '/api/admin/webauthn/register', api: true, ownerOnly: true },
  { prefix: '/api/admin/webauthn/passkeys', api: true, ownerOnly: true },
  { prefix: '/api/admin/users', api: true, ownerOnly: true },
  { prefix: '/api/admin/audit', api: true, ownerOnly: true },
  { prefix: '/api/admin/activity', api: true, anyAdmin: true },
  { prefix: '/admin/admins', api: false, ownerOnly: true },
  { prefix: '/admin/settings', api: false, ownerOnly: true },
  { prefix: '/admin/games', api: false, read: 'games.view' },
  { prefix: '/admin/unmatched', api: false, read: 'unanswered.view' },
  { prefix: '/admin/sessions', api: false, read: 'sessions.view' },
  { prefix: '/admin/visits', api: false, read: 'sessions.view' },
  { prefix: '/admin/errors', api: false, read: 'errors.view' },
  { prefix: '/admin/players', api: false, read: 'players.view' },
  { prefix: '/admin/anti-cheat', api: false, read: 'anti-cheat.view' },
  { prefix: '/admin/chat', api: false, read: 'chat.view' },
  { prefix: '/admin/learn', api: false, read: 'learn.view' },
  { prefix: '/admin/news', api: false, read: 'news.view' },
  { prefix: '/admin/discounts', api: false, read: 'discounts.view' },
  { prefix: '/admin/clubs', api: false, read: 'clubs.view' },
  { prefix: '/admin/arena', api: false, read: 'arena.view' },
  { prefix: '/admin/scale', api: false, read: 'scale.view' },
  { prefix: '/admin/backups', api: false, read: 'backups.view' },
]

function allowed(principal: AdminPrincipal, rule: Rule, method: string): boolean {
  if (principal.owner || principal.permissions.includes('*')) return true
  if (rule.anyAdmin) return true
  if (rule.ownerOnly) return false

  const reading = method === 'GET' || method === 'HEAD' || method === 'OPTIONS'
  const permission = reading ? rule.read ?? rule.write : rule.write ?? rule.read
  if (!permission) return false
  return hasPermission(principal.permissions, permission)
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl

  const rule = RULES.find(
    (entry) => pathname === entry.prefix || pathname.startsWith(`${entry.prefix}/`),
  )
  if (!rule) return NextResponse.next()

  const principal =
    isAdminConfigured()
      ? await verifyAdminPrincipal(request.cookies.get(ADMIN_COOKIE)?.value)
      : null

  if (principal && allowed(principal, rule, request.method)) {
    return NextResponse.next()
  }

  if (rule.api) {
    return NextResponse.json(
      {
        error: {
          code: principal ? 'FORBIDDEN' : 'UNAUTHORISED',
          message: principal ? 'برای این بخش دسترسی ندارید.' : 'دسترسی مجاز نیست.',
        },
      },
      { status: principal ? 403 : 401 },
    )
  }

  if (!principal) {
    const signIn = new URL('/admin', request.url)
    // Built from the path that was asked for, so it is on this site already; checked
    // anyway because it is about to be handed to a navigation, and `safeNextPath` is the
    // one place that knows what a dangerous path looks like.
    signIn.searchParams.set(
      'next',
      safeNextPath(`${pathname}${request.nextUrl.search}`, '/admin'),
    )
    return NextResponse.redirect(signIn)
  }

  // Signed in but not allowed: sending them to the sign-in page would be a loop. Their
  // first permitted section is the useful destination; with none, the dashboard explains
  // the situation.
  return NextResponse.redirect(new URL(landingPath(principal.permissions) ?? '/admin', request.url))
}

export const config = {
  matcher: [
    '/admin/admins',
    '/admin/admins/:path*',
    '/admin/settings',
    '/admin/settings/:path*',
    '/admin/news',
    '/admin/news/:path*',
    '/admin/scale',
    '/admin/scale/:path*',
    '/admin/discounts',
    '/admin/discounts/:path*',
    '/admin/clubs',
    '/admin/clubs/:path*',
    '/admin/arena',
    '/admin/arena/:path*',
    '/admin/learn',
    '/admin/learn/:path*',
    '/admin/games',
    '/admin/games/:path*',
    '/admin/unmatched',
    '/admin/unmatched/:path*',
    '/admin/sessions',
    '/admin/sessions/:path*',
    '/admin/visits',
    '/admin/visits/:path*',
    '/admin/errors',
    '/admin/errors/:path*',
    '/admin/players',
    '/admin/players/:path*',
    '/admin/anti-cheat',
    '/admin/anti-cheat/:path*',
    '/admin/chat',
    '/admin/chat/:path*',
    '/admin/backups',
    '/admin/backups/:path*',
    '/api/admin/overview',
    '/api/admin/overview/:path*',
    '/api/admin/games',
    '/api/admin/games/:path*',
    '/api/admin/players',
    '/api/admin/players/:path*',
    '/api/admin/play-bans',
    '/api/admin/play-bans/:path*',
    '/api/admin/sessions',
    '/api/admin/sessions/:path*',
    '/api/admin/anti-cheat',
    '/api/admin/anti-cheat/:path*',
    '/api/admin/chat',
    '/api/admin/chat/:path*',
    '/api/admin/news',
    '/api/admin/news/:path*',
    '/api/admin/deepseek',
    '/api/admin/deepseek/:path*',
    '/api/admin/discounts',
    '/api/admin/discounts/:path*',
    '/api/admin/clubs',
    '/api/admin/clubs/:path*',
    '/api/admin/arena',
    '/api/admin/arena/:path*',
    '/api/admin/unmatched',
    '/api/admin/unmatched/:path*',
    '/api/admin/errors',
    '/api/admin/errors/:path*',
    '/api/admin/scale',
    '/api/admin/scale/:path*',
    '/api/admin/backups',
    '/api/admin/backups/:path*',
    '/api/admin/password',
    '/api/admin/password/:path*',
    '/api/admin/webauthn/register',
    '/api/admin/webauthn/register/:path*',
    '/api/admin/webauthn/passkeys',
    '/api/admin/webauthn/passkeys/:path*',
    '/api/admin/users',
    '/api/admin/users/:path*',
    '/api/admin/audit',
    '/api/admin/audit/:path*',
    '/api/admin/activity',
    '/api/admin/activity/:path*',
  ],
}
