import { parseJson } from '@/lib/chess/http'
import {
  createPlayBanAppeal,
  listPlayerAppeals,
  readActivePlayBanRow,
} from '@/lib/chess/anti-cheat/fair-play'
import { readSignedPlayer } from '@/lib/identity/player-account'
import { apiRateLimitResponse, consumeApiRateLimit } from '@/lib/security/api-rate-limit'
import { crossOriginRejection } from '@/lib/security/request-guards'

export const dynamic = 'force-dynamic'

const MIN_MESSAGE = 20
const MAX_MESSAGE = 2_000
const MAX_CONTACT = 200

function noStore(payload: unknown, status = 200): Response {
  return Response.json(payload, {
    status,
    headers: { 'Cache-Control': 'no-store, max-age=0' },
  })
}

function failure(code: string, message: string, status: number): Response {
  return noStore({ error: { code, message } }, status)
}

/**
 * A banned player's own record: the running ban, if any, and past answers.
 *
 * Only the signed-in account can see its own appeals; a player key is never
 * accepted from the query string, because that would make one person's ban
 * reason readable by anyone who knows their username.
 */
export async function GET(request: Request): Promise<Response> {
  try {
    const player = await readSignedPlayer(request)
    if (!player) {
      return failure('SIGN_IN_REQUIRED', 'برای پیگیری اعتراض وارد حساب کاربری شوید.', 401)
    }
    const [ban, appeals] = await Promise.all([
      readActivePlayBanRow(player.playerKey),
      listPlayerAppeals(player.playerKey),
    ])
    return noStore({
      username: player.username,
      ban: ban ? { id: ban.id, until: ban.bannedUntil, reason: ban.reason } : null,
      appeals,
    })
  } catch (error: unknown) {
    console.warn('[appeals] read failed', error)
    return failure('DATA_UNAVAILABLE', 'خواندن وضعیت اعتراض ممکن نشد.', 503)
  }
}

interface AppealBody {
  message?: unknown
  contact?: unknown
}

/**
 * Files one appeal for the running ban.
 *
 * The ban is read from this account, not from the request: a player cannot
 * appeal somebody else's ban. The message is free text the reviewer reads; the
 * optional contact is the only place an address or phone is kept, and it is
 * shown to the reviewer rather than used by the detector.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const crossOrigin = crossOriginRejection(request)
    if (crossOrigin) return crossOrigin

    const player = await readSignedPlayer(request)
    if (!player) {
      return failure('SIGN_IN_REQUIRED', 'برای ثبت اعتراض وارد حساب کاربری شوید.', 401)
    }

    const limited = consumeApiRateLimit({
      scope: 'appeal-submit',
      request,
      identity: player.playerKey,
    })
    if (!limited.allowed) return apiRateLimitResponse(limited)

    const body = await parseJson<AppealBody>(request)
    const message = typeof body.message === 'string' ? body.message.trim() : ''
    const contact = typeof body.contact === 'string' ? body.contact.trim().slice(0, MAX_CONTACT) : ''
    if (message.length < MIN_MESSAGE || message.length > MAX_MESSAGE) {
      return failure(
        'INVALID_MESSAGE',
        `متن اعتراض باید بین ${MIN_MESSAGE} و ${MAX_MESSAGE.toLocaleString('fa-IR')} نویسه باشد.`,
        400,
      )
    }

    const ban = await readActivePlayBanRow(player.playerKey)
    if (!ban) {
      return failure('NO_ACTIVE_BAN', 'منع فعالی برای این حساب وجود ندارد.', 400)
    }

    try {
      const appeal = await createPlayBanAppeal({
        banId: ban.id,
        playerKey: player.playerKey,
        username: player.username,
        message,
        contact: contact || null,
      })
      return noStore({ ok: true, appeal }, 201)
    } catch (error: unknown) {
      const code = (error as { code?: string }).code
      if (code === '23505') {
        return failure('APPEAL_ALREADY_OPEN', 'برای این منع یک اعتراض باز دارید.', 409)
      }
      throw error
    }
  } catch (error: unknown) {
    console.warn('[appeals] write failed', error)
    return failure('WRITE_FAILED', 'ثبت اعتراض ممکن نشد.', 500)
  }
}
