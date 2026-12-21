import { jsonResponse } from '@/lib/chess/http'
import { requireAdminApi } from '@/lib/admin/guard'
import { crossOriginRejection } from '@/lib/security/request-guards'
import { recordAdminAudit } from '@/lib/admin/audit'
import {
  AdminTeamError,
  deleteAdmin,
  disableAdmin,
  loadAdmin,
  updateAdmin,
} from '@/lib/admin/users'

export const dynamic = 'force-dynamic'

function snapshot(row: Awaited<ReturnType<typeof loadAdmin>>): Record<string, unknown> {
  if (!row) return {}
  return {
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    status: row.status,
  }
}

/** Editing a team member's role or extra permissions. */
export async function PATCH(request: Request, props: { params: Promise<{ id: string }> }): Promise<Response> {
  const params = await props.params;
  const crossOrigin = crossOriginRejection(request)
  if (crossOrigin) return crossOrigin

  const guard = await requireAdminApi('owner')
  if (!guard.ok) return guard.response

  let body: { displayName?: unknown; role?: unknown; permissions?: unknown }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return jsonResponse({ error: { code: 'INVALID_BODY', message: 'درخواست نامعتبر است.' } }, 400)
  }

  try {
    const before = await loadAdmin(params.id)
    if (!before) {
      return jsonResponse({ error: { code: 'NOT_FOUND', message: 'ادمین پیدا نشد.' } }, 404)
    }

    const updated = await updateAdmin(params.id, body)

    await recordAdminAudit({
      actor: guard.principal,
      action: 'admin.user.updated',
      targetType: 'admin_user',
      targetId: params.id,
      detail: {
        before: snapshot(before),
        after: snapshot(updated),
      },
      request,
    })

    return jsonResponse(
      {
        admin: {
          id: updated.id,
          username: updated.username,
          displayName: updated.display_name,
          role: updated.role,
          permissions: updated.permissions ?? [],
          status: updated.status,
        },
      },
      200,
    )
  } catch (error) {
    if (error instanceof AdminTeamError) {
      return jsonResponse({ error: { code: error.code, message: error.message } }, error.status)
    }
    console.error('[admin/users/id] update failed:', error)
    return jsonResponse({ error: { code: 'UPDATE_FAILED', message: 'ذخیرهٔ تغییرات ناموفق بود.' } }, 500)
  }
}

/**
 * Removing access.
 *
 * `disable` is the normal action: the account stays for the audit trail, its device is
 * revoked and its sessions stop verifying. `delete` removes the row entirely, which the
 * foreign keys cascade to the passkey and invites; the audit row keeps the username
 * snapshot so the history still explains what happened.
 */
export async function DELETE(request: Request, props: { params: Promise<{ id: string }> }): Promise<Response> {
  const params = await props.params;
  const crossOrigin = crossOriginRejection(request)
  if (crossOrigin) return crossOrigin

  const guard = await requireAdminApi('owner')
  if (!guard.ok) return guard.response

  let mode: 'disable' | 'delete' = 'disable'
  try {
    const body = (await request.json().catch(() => ({}))) as { mode?: unknown }
    if (body?.mode === 'delete') mode = 'delete'
    else if (body?.mode === 'disable' || body?.mode === undefined) mode = 'disable'
    else {
      return jsonResponse({ error: { code: 'INVALID_MODE', message: 'حالت حذف معتبر نیست.' } }, 400)
    }
  } catch {
    mode = 'disable'
  }

  try {
    const before = await loadAdmin(params.id)
    if (!before) {
      return jsonResponse({ error: { code: 'NOT_FOUND', message: 'ادمین پیدا نشد.' } }, 404)
    }

    if (mode === 'disable') {
      await disableAdmin(params.id)
    } else {
      await deleteAdmin(params.id)
    }

    await recordAdminAudit({
      actor: guard.principal,
      action: mode === 'disable' ? 'admin.user.disabled' : 'admin.user.deleted',
      targetType: 'admin_user',
      targetId: params.id,
      detail: snapshot(before),
      request,
    })

    return jsonResponse({ ok: true, mode }, 200)
  } catch (error) {
    if (error instanceof AdminTeamError) {
      return jsonResponse({ error: { code: error.code, message: error.message } }, error.status)
    }
    console.error('[admin/users/id] delete failed:', error)
    return jsonResponse({ error: { code: 'DELETE_FAILED', message: 'حذف ادمین ناموفق بود.' } }, 500)
  }
}
