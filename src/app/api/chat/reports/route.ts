import { readPlayerSessionToken, verifyPlayerToken } from '@/lib/auth/session'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { apiRateLimitResponse, consumeApiRateLimit } from '@/lib/security/api-rate-limit'
import { crossOriginRejection } from '@/lib/security/request-guards'
import { filterChatText } from '@/lib/moderation/chat-filter'

/**
 * A player's report of one chat message.
 *
 * Signed-in only: an anonymous report has nobody to follow up with and is the
 * easiest thing to flood. The row keeps an excerpt of what was reported because
 * the message may be deleted by moderation before the report is read; it never
 * keeps a reference that could point at the reporter's own data.
 */

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const SCOPES = new Set(['game', 'classroom'])
const REASONS = new Set(['abuse', 'sexual', 'spam', 'illegal', 'other'])
const MAX_ROOM = 64
const MAX_ID = 64
const MAX_NAME = 60
const MAX_EXCERPT = 300
const MAX_NOTE = 300

function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.replace(/[\u0000-\u001F\u007F]/g, ' ').trim()
  if (!trimmed) return null
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed
}

function badRequest(message: string): Response {
  return Response.json(
    { error: { code: 'INVALID_REQUEST', message } },
    { status: 400, headers: { 'Cache-Control': 'no-store' } },
  )
}

export async function POST(request: Request): Promise<Response> {
  const crossOrigin = crossOriginRejection(request)
  if (crossOrigin) return crossOrigin

  const username = await verifyPlayerToken(readPlayerSessionToken(request))
  if (!username) {
    return Response.json(
      { error: { code: 'NO_SESSION', message: 'برای گزارش باید وارد حساب شوی.' } },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const limited = consumeApiRateLimit({
    scope: 'chat-report',
    request,
    identity: `user:${username}`,
  })
  if (!limited.allowed) return apiRateLimitResponse(limited)

  let body: Record<string, unknown>
  try {
    const parsed = (await request.json()) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return badRequest('درخواست نامعتبر است.')
    }
    body = parsed as Record<string, unknown>
  } catch {
    return badRequest('درخواست نامعتبر است.')
  }

  const scope = typeof body.scope === 'string' ? body.scope : ''
  const reason = typeof body.reason === 'string' ? body.reason : ''
  const roomId = text(body.roomId, MAX_ROOM)
  const messageId = text(body.messageId, MAX_ID)
  const reportedUsername = text(body.reportedUsername, MAX_NAME)
  const excerpt = text(body.excerpt, MAX_EXCERPT)
  // The reporter's own note is read by administrators only; it is dropped rather
  // than refusing the report when it carries the same content the report is about.
  const noteRaw = text(body.note, MAX_NOTE)
  const note = noteRaw && filterChatText(noteRaw).allowed ? noteRaw : null

  if (!SCOPES.has(scope) || !REASONS.has(reason) || !roomId || !messageId) {
    return badRequest('اطلاعات گزارش کامل نیست.')
  }

  const admin = getSupabaseAdmin()
  if (!admin) {
    return Response.json(
      { error: { code: 'UNAVAILABLE', message: 'ثبت گزارش فعلاً ممکن نیست.' } },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const { error } = await admin.from('chat_reports' as never).insert({
    scope,
    room_id: roomId,
    message_id: messageId,
    reporter_username: username,
    reported_username: reportedUsername,
    reason,
    message_excerpt: excerpt,
    note,
  } as never)

  if (error) {
    console.warn('[chat-report] insert failed:', error.message)
    return Response.json(
      { error: { code: 'STORAGE_FAILED', message: 'ثبت گزارش انجام نشد.' } },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } })
}
