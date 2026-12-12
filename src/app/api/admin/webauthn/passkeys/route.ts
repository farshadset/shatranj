import { jsonResponse } from '@/lib/chess/http'
import { crossOriginRejection } from '@/lib/security/request-guards'
import { requireAdminApi } from '@/lib/admin/guard'
import { recordAdminAudit } from '@/lib/admin/audit'
import { requireClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

type PasskeyListRow = {
  id: string
  device_name: string | null
  created_at: string
  last_used_at: string | null
}

/**
 * The owner's own passkeys.
 *
 * Team members' credentials live in the same table, so every query here is scoped to
 * `admin_user_id IS NULL`. Deleting a device row is how a lost phone stops signing in;
 * a team member's device is revoked from the team screen, not from here.
 */
export async function GET(): Promise<Response> {
  const guard = await requireAdminApi('owner')
  if (!guard.ok) return guard.response

  try {
    const admin = requireClient()
    const { data, error } = await admin
      .from('admin_passkeys' as never)
      .select('id, device_name, created_at, last_used_at')
      .is('admin_user_id', null)
      .order('created_at', { ascending: false })

    if (error) throw new Error(error.message)
    return jsonResponse({ passkeys: (data ?? []) as PasskeyListRow[] }, 200)
  } catch (error) {
    console.error('[admin/webauthn/passkeys]', error)
    return jsonResponse(
      { error: { code: 'PASSKEYS_UNAVAILABLE', message: 'فهرست اثر انگشت‌ها خوانده نشد.' } },
      503,
    )
  }
}

export async function DELETE(request: Request): Promise<Response> {
  const crossOrigin = crossOriginRejection(request)
  if (crossOrigin) return crossOrigin

  const guard = await requireAdminApi('owner')
  if (!guard.ok) return guard.response

  const id = new URL(request.url).searchParams.get('id')?.trim()
  if (!id) {
    return jsonResponse({ error: { code: 'MISSING_ID', message: 'شناسه لازم است.' } }, 400)
  }

  try {
    const admin = requireClient()
    const { data, error } = await admin
      .from('admin_passkeys' as never)
      .delete()
      .eq('id', id)
      .is('admin_user_id', null)
      .select('id')

    if (error) throw new Error(error.message)
    if (!Array.isArray(data) || data.length === 0) {
      return jsonResponse({ error: { code: 'NOT_FOUND', message: 'اثر انگشت پیدا نشد.' } }, 404)
    }

    await recordAdminAudit({
      actor: guard.principal,
      action: 'admin.passkey.removed',
      targetType: 'owner',
      targetId: id,
      request,
    })
    return jsonResponse({ ok: true }, 200)
  } catch (error) {
    console.error('[admin/webauthn/passkeys] delete failed:', error)
    return jsonResponse(
      { error: { code: 'PASSKEY_NOT_DELETED', message: 'حذف اثر انگشت ناموفق بود.' } },
      500,
    )
  }
}
