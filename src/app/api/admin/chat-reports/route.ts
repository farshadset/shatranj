import { jsonResponse, parseJson } from '@/lib/chess/http'
import { requireAdminApi } from '@/lib/admin/guard'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { issuePlayBan } from '@/lib/chess/anti-cheat/fair-play'
import {
  findReportedMessages,
  isReportStatus,
  listChatReports,
  listModerationEvents,
  summariseModerationActors,
  updateChatReport,
} from '@/lib/admin/moderation-data'

/**
 * The moderation desk behind `/admin/chat`: player reports, the filter's
 * refusals, and the two decisions an administrator can make from here.
 *
 * Reading needs `chat.view`; deciding needs `chat.manage`. A ban is the same
 * deliberate second step as on the fair-play desk: it is issued only on request,
 * with a written reason, and the SQL table it writes is the one the room code
 * already checks on create and join.
 */
export const dynamic = 'force-dynamic'

export async function GET(request: Request): Promise<Response> {
  const guard = await requireAdminApi('chat.view')
  if (!guard.ok) return guard.response

  const params = new URL(request.url).searchParams
  const status = params.get('status') ?? ''

  try {
    const reports = await listChatReports({
      status: isReportStatus(status) ? status : '',
      limit: 100,
    })
    const current = await findReportedMessages(reports)
    const [events, actors] = await Promise.all([
      listModerationEvents(200),
      summariseModerationActors(30),
    ])
    return jsonResponse(
      {
        reports: reports.map((report) => ({
          ...report,
          currentMessage: current.get(report.messageId) ?? null,
        })),
        events,
        actors,
      },
      200,
    )
  } catch (error) {
    console.warn('[admin/chat-reports] read failed', error)
    return jsonResponse(
      { error: { code: 'DATA_UNAVAILABLE', message: 'خواندن گزارش‌ها ممکن نشد.' } },
      503,
    )
  }
}

export async function POST(request: Request): Promise<Response> {
  const guard = await requireAdminApi('chat.manage')
  if (!guard.ok) return guard.response

  const body = await parseJson<{
    action?: unknown
    id?: unknown
    status?: unknown
    playerKey?: unknown
    username?: unknown
    months?: unknown
    reason?: unknown
  }>(request)

  try {
    if (body.action === 'report-status') {
      const id = typeof body.id === 'string' ? body.id : ''
      if (!id || !isReportStatus(body.status)) {
        return jsonResponse(
          { error: { code: 'INVALID_REPORT', message: 'گزارش یا وضعیت نامعتبر است.' } },
          400,
        )
      }
      const updated = await updateChatReport({
        id,
        status: body.status,
        reviewedBy: guard.principal.username,
      })
      if (updated === 0) {
        return jsonResponse(
          { error: { code: 'NOT_FOUND', message: 'گزارشی با این شناسه پیدا نشد.' } },
          404,
        )
      }
      return jsonResponse({ ok: true }, 200)
    }

    if (body.action === 'ban') {
      const reason =
        typeof body.reason === 'string' && body.reason.trim().length > 0
          ? body.reason.trim().slice(0, 500)
          : ''
      if (!reason) {
        return jsonResponse(
          { error: { code: 'REASON_REQUIRED', message: 'دلیل منع را بنویسید.' } },
          400,
        )
      }
      let playerKey =
        typeof body.playerKey === 'string' ? body.playerKey.trim().toLowerCase() : ''
      const username =
        typeof body.username === 'string' ? body.username.trim().toLowerCase() : ''
      if (!playerKey && username) {
        const admin = getSupabaseAdmin()
        if (!admin) {
          return jsonResponse(
            { error: { code: 'PERSISTENCE_UNAVAILABLE', message: 'دیتابیس در دسترس نیست.' } },
            503,
          )
        }
        const { data } = await admin
          .from('profiles')
          .select('rating_key')
          .eq('normalized_username', username)
          .maybeSingle()
        const ratingKey = (data as { rating_key?: string | null } | null)?.rating_key
        if (ratingKey) playerKey = `u:${ratingKey}`
      }
      if (!playerKey) {
        return jsonResponse(
          { error: { code: 'PLAYER_NOT_FOUND', message: 'این بازیکن پیدا نشد.' } },
          404,
        )
      }
      const months = Number(body.months)
      const ban = await issuePlayBan({
        playerKey,
        months: Number.isFinite(months) && months > 0 ? months : 6,
        reason,
      })
      return jsonResponse({ ok: true, ban }, 200)
    }

    return jsonResponse(
      { error: { code: 'INVALID_ACTION', message: 'عملیات نامعتبر است.' } },
      400,
    )
  } catch (error) {
    console.warn('[admin/chat-reports] write failed', error)
    return jsonResponse(
      { error: { code: 'WRITE_FAILED', message: 'ثبت تغییر ممکن نشد.' } },
      500,
    )
  }
}
