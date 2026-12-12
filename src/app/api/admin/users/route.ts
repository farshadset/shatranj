import { jsonResponse } from '@/lib/chess/http'
import { requireAdminApi } from '@/lib/admin/guard'
import { crossOriginRejection } from '@/lib/security/request-guards'
import { recordAdminAudit } from '@/lib/admin/audit'
import {
  AdminTeamError,
  createInvite,
  listTeam,
} from '@/lib/admin/users'

export const dynamic = 'force-dynamic'

/** The super administrator's team screen: everyone on it and everyone waiting. */
export async function GET(): Promise<Response> {
  const guard = await requireAdminApi('owner')
  if (!guard.ok) return guard.response

  try {
    const team = await listTeam()
    return jsonResponse(team, 200)
  } catch (error) {
    if (error instanceof AdminTeamError) {
      return jsonResponse({ error: { code: error.code, message: error.message } }, error.status)
    }
    console.error('[admin/users] list failed:', error)
    return jsonResponse(
      { error: { code: 'TEAM_UNAVAILABLE', message: 'فهرست ادمین‌ها خوانده نشد.' } },
      503,
    )
  }
}

/**
 * Creating an invite.
 *
 * The response contains the raw token exactly once — it is stored as a hash — so the QR
 * shown from it is the only copy. That is deliberate: a leaked database must not be a
 * way to claim an invite.
 */
export async function POST(request: Request): Promise<Response> {
  const crossOrigin = crossOriginRejection(request)
  if (crossOrigin) return crossOrigin

  const guard = await requireAdminApi('owner')
  if (!guard.ok) return guard.response

  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return jsonResponse({ error: { code: 'INVALID_BODY', message: 'درخواست نامعتبر است.' } }, 400)
  }

  try {
    const invite = await createInvite({
      username: body.username,
      displayName: body.displayName,
      role: body.role,
      permissions: body.permissions,
      expiresInMinutes: body.expiresInMinutes,
      createdBy: guard.principal,
    })

    // The invite link has to work on the phone that scans it, so it must be the public
    // address, not the container's 0.0.0.0 origin behind nginx.
    const site =
      process.env.SYNC_PUBLIC_ORIGIN?.trim().replace(/\/$/, '') ||
      new URL(request.url).origin
    const url = `${site}/admin/join?token=${encodeURIComponent(invite.token)}`

    await recordAdminAudit({
      actor: guard.principal,
      action: 'admin.invite.created',
      targetType: 'admin_invite',
      targetId: invite.id,
      detail: {
        username: typeof body.username === 'string' ? body.username.trim() : '',
        role: body.role,
        expiresAt: invite.expiresAt,
      },
      request,
    })

    return jsonResponse(
      { inviteId: invite.id, url, expiresAt: invite.expiresAt },
      201,
    )
  } catch (error) {
    if (error instanceof AdminTeamError) {
      return jsonResponse({ error: { code: error.code, message: error.message } }, error.status)
    }
    console.error('[admin/users] invite failed:', error)
    return jsonResponse(
      { error: { code: 'INVITE_NOT_CREATED', message: 'ساخت دعوت‌نامه ناموفق بود.' } },
      500,
    )
  }
}
