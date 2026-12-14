import { jsonResponse, parseJson } from '@/lib/chess/http'
import { requireAdminApi } from '@/lib/admin/guard'
import {
  listAuditDays,
  planLaptopAudit,
  queueManualAudit,
} from '@/lib/chess/anti-cheat/audit'

/**
 * The audit desk: what the daily anti-cheat sample looks like right now, the
 * days already recorded, and the one deliberate action - queueing a chosen set
 * for a server analysis.
 *
 * Reading needs `anti-cheat.view`; queueing needs `anti-cheat.manage`. The
 * automatic pass is the cron's, so nothing here changes the 02:00 rule.
 */
export const dynamic = 'force-dynamic'

export async function GET(): Promise<Response> {
  const guard = await requireAdminApi('anti-cheat.view')
  if (!guard.ok) return guard.response

  try {
    const [days, plan] = await Promise.all([
      listAuditDays(30),
      planLaptopAudit(new Date()),
    ])
    return jsonResponse({ days, plan }, 200)
  } catch (error) {
    console.warn('[admin/audit] read failed', error)
    return jsonResponse(
      { error: { code: 'DATA_UNAVAILABLE', message: 'خواندن وضعیت ممیزی ممکن نشد.' } },
      503,
    )
  }
}

export async function POST(request: Request): Promise<Response> {
  const guard = await requireAdminApi('anti-cheat.manage')
  if (!guard.ok) return guard.response

  const body = await parseJson<{ action?: unknown; rooms?: unknown }>(request)
  if (body.action !== 'queue') {
    return jsonResponse(
      { error: { code: 'INVALID_ACTION', message: 'عملیات نامعتبر است.' } },
      400,
    )
  }

  const requested = Array.isArray(body.rooms)
    ? body.rooms.filter((room): room is string => typeof room === 'string' && room.length > 0)
    : []

  try {
    // No list means "the sample as it stands now", which is what the panel shows.
    const rooms = requested.length > 0 ? requested : (await planLaptopAudit(new Date())).rooms
    if (rooms.length === 0) return jsonResponse({ queued: [] }, 200)
    const result = await queueManualAudit({
      rooms,
      runner: guard.principal.username,
    })
    return jsonResponse(result, 200)
  } catch (error) {
    console.warn('[admin/audit] queue failed', error)
    return jsonResponse(
      { error: { code: 'WRITE_FAILED', message: 'صف‌کردن ممیزی ممکن نشد.' } },
      503,
    )
  }
}
