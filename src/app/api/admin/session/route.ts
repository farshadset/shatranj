import { jsonResponse } from '@/lib/chess/http'
import {
  ADMIN_COOKIE,
  SESSION_TTL_SECONDS,
  adminCookieOptions,
  createAdminToken,
  isAdminConfigured,
  verifyAdminPrincipal,
  verifyAdminToken,
} from '@/lib/admin/session'
import { verifyAdminPassword } from '@/lib/admin/password'
import { recordAdminAudit } from '@/lib/admin/audit'
import { crossOriginRejection } from '@/lib/security/request-guards'
import {
  checkCredentialRateLimit,
  recordCredentialFailure,
  recordCredentialSuccess,
  tooManyRequests,
} from '@/lib/security/rate-limit'

/**
 * Signing in as the administrator, and out again.
 *
 * One password, one cookie. POST with the password sets the cookie if it is right, DELETE
 * clears it, and GET reports whether this browser already holds a valid one — which is
 * what the sign-in page and the navigation use to decide whether to show the news section
 * at all.
 */

export const dynamic = 'force-dynamic'

export async function GET(request: Request): Promise<Response> {
  const cookie = readCookie(request)
  return jsonResponse(
    { isAdmin: await verifyAdminToken(cookie), configured: isAdminConfigured() },
    200,
  )
}

export async function POST(request: Request): Promise<Response> {
  const crossOrigin = crossOriginRejection(request)
  if (crossOrigin) return crossOrigin

  if (!isAdminConfigured()) {
    return jsonResponse(
      {
        error: {
          code: 'ADMIN_NOT_CONFIGURED',
          message: 'ورود ادمین روی این سرور تنظیم نشده است.',
        },
      },
      503,
    )
  }

  const rate = checkCredentialRateLimit({ scope: 'admin-login', request })
  if (!rate.allowed) {
    return tooManyRequests(rate)
  }

  let password = ''
  try {
    const body = (await request.json()) as { password?: unknown }
    password = typeof body.password === 'string' ? body.password : ''
  } catch {
    password = ''
  }

  if (!password || !(await verifyAdminPassword(password))) {
    recordCredentialFailure({ scope: 'admin-login', request })
    await recordAdminAudit({
      actorName: 'unknown',
      action: 'admin.login.failed',
      targetType: 'owner',
      request,
    })
    // One message and one code for every kind of wrong answer, including no answer: a
    // response that said "that password is nearly right" would be a way of guessing.
    return jsonResponse(
      { error: { code: 'INVALID_CREDENTIALS', message: 'رمز عبور اشتباه است.' } },
      401,
    )
  }

  recordCredentialSuccess({ scope: 'admin-login', request })

  const token = await createAdminToken()
  if (!token) {
    return jsonResponse(
      { error: { code: 'ADMIN_NOT_CONFIGURED', message: 'تنظیم نشده است.' } },
      503,
    )
  }

  await recordAdminAudit({
    actorName: 'owner',
    action: 'admin.login.password',
    targetType: 'owner',
    request,
  })

  const response = jsonResponse({ isAdmin: true }, 200)
  response.headers.append(
    'Set-Cookie',
    serializeCookie(ADMIN_COOKIE, token, adminCookieOptions(SESSION_TTL_SECONDS)),
  )
  return response
}

export async function DELETE(request: Request): Promise<Response> {
  const principal = await verifyAdminPrincipal(readCookie(request))
  await recordAdminAudit({
    actor: principal,
    actorName: principal ? undefined : 'unknown',
    action: 'admin.logout',
    targetType: principal?.role === 'owner' ? 'owner' : 'admin_user',
    targetId: principal?.id ?? undefined,
    request,
  })

  const response = jsonResponse({ isAdmin: false }, 200)
  // Expiring rather than blanking: a cookie that is merely empty is still a cookie, and
  // this way the browser drops it rather than carrying an empty one around.
  response.headers.append(
    'Set-Cookie',
    serializeCookie(ADMIN_COOKIE, '', adminCookieOptions(0)),
  )
  return response
}

function readCookie(request: Request): string | undefined {
  const header = request.headers.get('cookie') ?? ''
  for (const part of header.split(';')) {
    const separator = part.indexOf('=')
    if (separator < 0) continue
    if (part.slice(0, separator).trim() === ADMIN_COOKIE) {
      return decodeURIComponent(part.slice(separator + 1).trim())
    }
  }
  return undefined
}

/**
 * Writes a `Set-Cookie` value.
 *
 * Hand-built rather than taken off a `Response`, because the response is a `Response`
 * that has to be written straight to the client: `cookies().set` only works while
 * rendering or inside a server action, and this runs in a route handler.
 */
function serializeCookie(name: string, value: string, options: Record<string, unknown>): string {
  const attributes = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${options.path}`,
    `Max-Age=${options.maxAge}`,
    `HttpOnly`,
    `SameSite=${options.sameSite}`,
  ]
  if (options.secure) attributes.push('Secure')
  return attributes.join('; ')
}