import { jsonResponse } from '@/lib/chess/http'
import { requireAdminApi } from '@/lib/admin/guard'
import { recordAdminAudit } from '@/lib/admin/audit'
import { crossOriginRejection } from '@/lib/security/request-guards'
import { hashPassword, passwordProblem, verifyAdminPassword } from '@/lib/admin/password'
import { writeStoredPasswordHash } from '@/lib/admin/credentials'

/**
 * Changing the administrator's password from the panel.
 *
 * The current password is asked for again even though the request already carries an
 * admin cookie: a browser left signed in on a shared machine should not be enough to
 * lock the owner out. The new password is stored hashed in the database; the environment
 * password remains the fallback until this row exists.
 *
 * Existing cookies stay valid until they expire (twelve hours): they are signed with the
 * environment password, which this route does not change. That limitation is stated in
 * the settings screen rather than hidden.
 */

export const dynamic = 'force-dynamic'

export async function POST(request: Request): Promise<Response> {
  const crossOrigin = crossOriginRejection(request)
  if (crossOrigin) return crossOrigin

  const guard = await requireAdminApi('owner')
  if (!guard.ok) return guard.response

  let currentPassword = ''
  let newPassword = ''
  try {
    const body = (await request.json()) as {
      currentPassword?: unknown
      newPassword?: unknown
    }
    currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : ''
    newPassword = typeof body.newPassword === 'string' ? body.newPassword : ''
  } catch {
    return jsonResponse({ error: { code: 'INVALID_BODY', message: 'درخواست نامعتبر است.' } }, 400)
  }

  if (!currentPassword) {
    return jsonResponse(
      { error: { code: 'MISSING_CURRENT', message: 'رمز فعلی را وارد کنید.' } },
      400,
    )
  }

  const problem = passwordProblem(newPassword)
  if (problem) {
    return jsonResponse({ error: { code: 'WEAK_PASSWORD', message: problem } }, 400)
  }

  if (currentPassword === newPassword) {
    return jsonResponse(
      { error: { code: 'SAME_PASSWORD', message: 'رمز جدید باید با رمز فعلی متفاوت باشد.' } },
      400,
    )
  }

  if (!(await verifyAdminPassword(currentPassword))) {
    return jsonResponse(
      { error: { code: 'INVALID_CREDENTIALS', message: 'رمز فعلی اشتباه است.' } },
      401,
    )
  }

  try {
    await writeStoredPasswordHash(await hashPassword(newPassword))
  } catch (error) {
    console.error('[admin/password]', error)
    return jsonResponse(
      {
        error: {
          code: 'PASSWORD_NOT_SAVED',
          message:
            'ذخیرهٔ رمز جدید ناموفق بود. اگر مهاجرت admin_credentials هنوز اعمال نشده، اول آن را اجرا کنید.',
        },
      },
      500,
    )
  }

  await recordAdminAudit({
    actor: guard.principal,
    action: 'admin.password.changed',
    targetType: 'owner',
    request,
  })

  return jsonResponse({ ok: true }, 200)
}
