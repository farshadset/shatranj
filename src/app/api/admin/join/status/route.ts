import { jsonResponse } from '@/lib/chess/http'
import { crossOriginRejection } from '@/lib/security/request-guards'
import { AdminTeamError, findInviteByToken, loadAdmin } from '@/lib/admin/users'

export const dynamic = 'force-dynamic'

/**
 * Whether the super administrator has approved the account yet.
 *
 * The invite token is still the only credential; once used it cannot claim anything, so
 * letting the holder poll the status with it reveals nothing beyond their own username
 * and state.
 */
export async function POST(request: Request): Promise<Response> {
  const crossOrigin = crossOriginRejection(request)
  if (crossOrigin) return crossOrigin

  let token = ''
  try {
    const body = (await request.json()) as { token?: unknown }
    token = typeof body.token === 'string' ? body.token.trim() : ''
  } catch {
    return jsonResponse({ error: { code: 'INVALID_BODY', message: 'درخواست نامعتبر است.' } }, 400)
  }

  try {
    const invite = await findInviteByToken(token)
    if (!invite) {
      return jsonResponse({ error: { code: 'INVITE_NOT_FOUND', message: 'دعوت معتبر نیست.' } }, 404)
    }
    if (!invite.admin_id) {
      return jsonResponse(
        { status: invite.used_at ? 'pending' : 'unused', username: invite.username },
        200,
      )
    }
    const admin = await loadAdmin(invite.admin_id)
    if (!admin) {
      return jsonResponse({ status: 'missing', username: invite.username }, 200)
    }
    return jsonResponse(
      { status: admin.status, username: admin.username, role: admin.role },
      200,
    )
  } catch (error) {
    const message = error instanceof AdminTeamError ? error.message : 'وضعیت خوانده نشد.'
    return jsonResponse({ error: { code: 'UNAVAILABLE', message } }, 503)
  }
}
