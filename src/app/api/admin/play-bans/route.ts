import { jsonResponse, parseJson } from '@/lib/chess/http'
import { isAdminApiRequest } from '@/lib/admin/guard'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import {
  decidePlayBanAppeal,
  issuePlayBan,
  liftPlayBan,
  listClientAnalyses,
  listMultiAccountAlerts,
  listPlayBanAppeals,
  listPlayBans,
  reviewMultiAccountAlert,
} from '@/lib/chess/anti-cheat/fair-play'

/**
 * The fair-play desk: browser claims, their server check, and play bans.
 *
 * Reading and deciding both live here. A ban is only ever issued by this endpoint
 * on an administrator's request, never by the anti-cheat worker, because the
 * evidence behind a disagreement is statistical and a wrong six-month ban is a
 * person locked out.
 */
export const dynamic = 'force-dynamic'

export async function GET(): Promise<Response> {
  if (!(await isAdminApiRequest())) {
    return jsonResponse({ error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } }, 401)
  }
  try {
    const [bans, claims, multiAccounts, appeals] = await Promise.all([
      listPlayBans(50),
      listClientAnalyses(50),
      listMultiAccountAlerts(50),
      listPlayBanAppeals(50),
    ])
    return jsonResponse({ bans, claims, multiAccounts, appeals }, 200)
  } catch (error) {
    console.warn('[admin/play-bans] read failed', error)
    return jsonResponse(
      { error: { code: 'DATA_UNAVAILABLE', message: 'خواندن داده‌های بازی جوانمردانه ممکن نشد.' } },
      503,
    )
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!(await isAdminApiRequest())) {
    return jsonResponse({ error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } }, 401)
  }

  const body = await parseJson<{
    action?: unknown
    playerKey?: unknown
    username?: unknown
    months?: unknown
    reason?: unknown
    id?: unknown
    status?: unknown
    decision?: unknown
  }>(request)

  const reason =
    typeof body.reason === 'string' && body.reason.trim().length > 0
      ? body.reason.trim().slice(0, 500)
      : ''

  try {
    if (body.action === 'alert-status') {
      const id = Number(body.id)
      const status = body.status === 'confirmed' ? 'confirmed' : body.status === 'dismissed' ? 'dismissed' : ''
      if (!Number.isFinite(id) || id <= 0 || !status) {
        return jsonResponse(
          { error: { code: 'INVALID_ALERT', message: 'هشدار چنداکانتی نامعتبر است.' } },
          400,
        )
      }
      await reviewMultiAccountAlert(id, status, reason)
      return jsonResponse({ ok: true }, 200)
    }

    if (body.action === 'appeal-decision') {
      const id = Number(body.id)
      const decision =
        body.decision === 'approved' ? 'approved' : body.decision === 'rejected' ? 'rejected' : ''
      if (!Number.isFinite(id) || id <= 0 || !decision) {
        return jsonResponse(
          { error: { code: 'INVALID_APPEAL', message: 'اعتراض نامعتبر است.' } },
          400,
        )
      }
      await decidePlayBanAppeal(id, decision, reason)
      return jsonResponse({ ok: true }, 200)
    }

    if (body.action === 'lift') {
      const id = Number(body.id)
      if (!Number.isFinite(id) || id <= 0) {
        return jsonResponse(
          { error: { code: 'INVALID_ID', message: 'شناسهٔ منع نامعتبر است.' } },
          400,
        )
      }
      await liftPlayBan(id, reason || 'رفع دستی توسط مدیر')
      return jsonResponse({ ok: true }, 200)
    }

    if (body.action !== 'ban') {
      return jsonResponse(
        { error: { code: 'INVALID_ACTION', message: 'عملیات نامعتبر است.' } },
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
    if (!reason) {
      return jsonResponse(
        { error: { code: 'REASON_REQUIRED', message: 'دلیل منع را بنویسید.' } },
        400,
      )
    }

    const months = Number(body.months)
    const ban = await issuePlayBan({
      playerKey,
      months: Number.isFinite(months) && months > 0 ? months : 6,
      reason,
    })
    return jsonResponse({ ok: true, ban }, 200)
  } catch (error) {
    console.warn('[admin/play-bans] write failed', error)
    return jsonResponse(
      { error: { code: 'WRITE_FAILED', message: 'ثبت تغییر ممکن نشد.' } },
      500,
    )
  }
}
