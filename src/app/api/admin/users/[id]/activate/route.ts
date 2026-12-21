import { jsonResponse } from '@/lib/chess/http'
import { requireAdminApi } from '@/lib/admin/guard'
import { crossOriginRejection } from '@/lib/security/request-guards'
import { recordAdminAudit } from '@/lib/admin/audit'
import { AdminTeamError, activateAdmin } from '@/lib/admin/users'

export const dynamic = 'force-dynamic'

/**
 * The super administrator entering the six digits the new device displayed.
 *
 * This is the out-of-band half of the pairing: it proves that the person holding the
 * invite is the person the super administrator is talking to, and it ties the passkey
 * registered moments ago to that confirmation. Five wrong guesses invalidate the code;
 * the invite has to be reissued after that.
 */
export async function POST(request: Request, props: { params: Promise<{ id: string }> }): Promise<Response> {
  const params = await props.params;
  const crossOrigin = crossOriginRejection(request)
  if (crossOrigin) return crossOrigin

  const guard = await requireAdminApi('owner')
  if (!guard.ok) return guard.response

  let code = ''
  try {
    const body = (await request.json()) as { code?: unknown }
    code = typeof body.code === 'string' ? body.code.trim() : ''
  } catch {
    return jsonResponse({ error: { code: 'INVALID_BODY', message: 'درخواست نامعتبر است.' } }, 400)
  }

  try {
    const admin = await activateAdmin(params.id, code)

    await recordAdminAudit({
      actor: guard.principal,
      action: 'admin.user.activated',
      targetType: 'admin_user',
      targetId: admin.id,
      detail: {
        username: admin.username,
        role: admin.role,
      },
      request,
    })

    return jsonResponse(
      {
        ok: true,
        admin: {
          id: admin.id,
          username: admin.username,
          displayName: admin.display_name,
          role: admin.role,
          status: admin.status,
        },
      },
      200,
    )
  } catch (error) {
    if (error instanceof AdminTeamError) {
      await recordAdminAudit({
        actor: guard.principal,
        action: 'admin.user.activation_failed',
        targetType: 'admin_user',
        targetId: params.id,
        detail: { code: error.code },
        request,
      })
      return jsonResponse({ error: { code: error.code, message: error.message } }, error.status)
    }
    console.error('[admin/users/activate]', error)
    return jsonResponse({ error: { code: 'ACTIVATION_FAILED', message: 'فعال‌سازی ناموفق بود.' } }, 500)
  }
}
