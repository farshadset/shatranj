import { jsonResponse } from '@/lib/chess/http'
import { isAdminApiRequest } from '@/lib/admin/guard'
import { requireClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

type PasskeyListRow = {
  id: string
  device_name: string | null
  created_at: string
  last_used_at: string | null
}

export async function GET(): Promise<Response> {
  if (!(await isAdminApiRequest())) {
    return jsonResponse({ error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } }, 401)
  }

  try {
    const admin = requireClient()
    const { data, error } = await admin
      .from('admin_passkeys' as never)
      .select('id, device_name, created_at, last_used_at')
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
  if (!(await isAdminApiRequest())) {
    return jsonResponse({ error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } }, 401)
  }

  const id = new URL(request.url).searchParams.get('id')?.trim()
  if (!id) {
    return jsonResponse({ error: { code: 'MISSING_ID', message: 'شناسه لازم است.' } }, 400)
  }

  try {
    const admin = requireClient()
    const { error } = await admin
      .from('admin_passkeys' as never)
      .delete()
      .eq('id', id)

    if (error) throw new Error(error.message)
    return jsonResponse({ ok: true }, 200)
  } catch (error) {
    console.error('[admin/webauthn/passkeys] delete failed:', error)
    return jsonResponse(
      { error: { code: 'PASSKEY_NOT_DELETED', message: 'حذف اثر انگشت ناموفق بود.' } },
      500,
    )
  }
}
