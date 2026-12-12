import { jsonResponse } from '@/lib/chess/http'
import { requireAdminApi } from '@/lib/admin/guard'
import { listAdminAudit } from '@/lib/admin/audit'

export const dynamic = 'force-dynamic'

/** Owner-only: the activity trail of the team. */
export async function GET(request: Request): Promise<Response> {
  const guard = await requireAdminApi('owner')
  if (!guard.ok) return guard.response

  const url = new URL(request.url)
  const limit = Number(url.searchParams.get('limit') ?? '100')
  try {
    const rows = await listAdminAudit(Number.isFinite(limit) ? limit : 100)
    return jsonResponse({ rows }, 200)
  } catch (error) {
    console.error('[admin/audit] route failed:', error)
    return jsonResponse(
      { error: { code: 'AUDIT_UNAVAILABLE', message: 'گزارش فعالیت خوانده نشد.' } },
      503,
    )
  }
}
