import { jsonResponse } from '@/lib/chess/http'
import { requireAdminApi } from '@/lib/admin/guard'
import { crossOriginRejection } from '@/lib/security/request-guards'
import { recordAdminAudit } from '@/lib/admin/audit'
import { AdminTeamError, revokePendingInvite } from '@/lib/admin/users'

export const dynamic = 'force-dynamic'

/**
 * Cancelling an invite that has not become an administrator yet. If it was already claimed
 * but not activated, the pending account and its device are removed with it.
 */
export async function DELETE(request: Request, props: { params: Promise<{ id: string }> }): Promise<Response> {
  const params = await props.params;
  const crossOrigin = crossOriginRejection(request)
  if (crossOrigin) return crossOrigin

  const guard = await requireAdminApi('owner')
  if (!guard.ok) return guard.response

  try {
    await revokePendingInvite(params.id)
    await recordAdminAudit({
      actor: guard.principal,
      action: 'admin.invite.revoked',
      targetType: 'admin_invite',
      targetId: params.id,
      request,
    })
    return jsonResponse({ ok: true }, 200)
  } catch (error) {
    if (error instanceof AdminTeamError) {
      return jsonResponse({ error: { code: error.code, message: error.message } }, error.status)
    }
    console.error('[admin/users/invites] revoke failed:', error)
    return jsonResponse({ error: { code: 'REVOKE_FAILED', message: 'لغو دعوت ناموفق بود.' } }, 500)
  }
}
