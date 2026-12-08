import {
  clearPlayerSessionCookie,
  readPlayerSessionToken,
  verifyPlayerToken,
} from '@/lib/auth/session'
import { normalizeUsername } from '@/lib/profile/constants'
import { stableProfileId } from '@/lib/profile/profile-id'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { apiRateLimitResponse, consumeApiRateLimit } from '@/lib/security/api-rate-limit'
import { crossOriginRejection } from '@/lib/security/request-guards'

/**
 * Deletes the signed-in player's account.
 *
 * The session is the proof of identity; typing the username again is the
 * deliberate-confirmation step, because the operation cannot be undone. The
 * database work lives in `delete_player_account` so it happens in one
 * transaction.
 */

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: Request): Promise<Response> {
  const crossOrigin = crossOriginRejection(request)
  if (crossOrigin) return crossOrigin

  const username = await verifyPlayerToken(readPlayerSessionToken(request))
  if (!username) {
    return Response.json(
      { error: { code: 'NO_SESSION', message: 'برای حذف حساب باید وارد شده باشی.' } },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const limited = consumeApiRateLimit({
    scope: 'account-delete',
    request,
    identity: `user:${username}`,
  })
  if (!limited.allowed) return apiRateLimitResponse(limited)

  let confirm = ''
  try {
    const body = (await request.json()) as { confirm?: unknown }
    confirm = typeof body.confirm === 'string' ? body.confirm : ''
  } catch {
    confirm = ''
  }

  if (!confirm.trim() || normalizeUsername(confirm) !== normalizeUsername(username)) {
    return Response.json(
      {
        error: {
          code: 'CONFIRMATION_MISMATCH',
          message: 'برای تأیید، نام کاربری حسابت را دقیق بنویس.',
        },
      },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const admin = getSupabaseAdmin()
  if (!admin) {
    return Response.json(
      { error: { code: 'UNAVAILABLE', message: 'حذف حساب فعلاً ممکن نیست.' } },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const { error } = await admin.rpc('delete_player_account' as never, {
    p_profile_id: stableProfileId(normalizeUsername(username)),
    p_username: username,
  } as never)

  if (error) {
    console.warn('[account-delete] rpc failed:', error.message)
    return Response.json(
      { error: { code: 'DELETE_FAILED', message: 'حذف حساب انجام نشد؛ بعداً تلاش کن.' } },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const response = Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } })
  response.headers.append('Set-Cookie', clearPlayerSessionCookie())
  return response
}
