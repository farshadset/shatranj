import { jsonResponse } from '@/lib/chess/http'

/**
 * A club-hub rule said no, in words the player can act on.
 *
 * Mirrors the war clubs' error shape, but every message names «کلاب» because the hub
 * and the war site are separate products with separate tables.
 */
export class HubClubError extends Error {
  status: number
  code: string
  suggestions?: string[]

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'HubClubError'
    this.status = status
    this.code = code
  }
}

const MESSAGES: Record<string, string> = {
  NO_SESSION: 'برای این کار باید وارد حساب کاربری شوی.',
  CLUB_NOT_FOUND: 'این کلاب پیدا نشد یا منحل شده است.',
  ALREADY_IN_CLUB: 'تو در حال حاضر عضو یک کلاب هستی. اول از آن خارج شو.',
  ALREADY_LEADS_CLUB: 'تو مدیر یک کلاب هستی و نمی‌توانی کلاب دیگری بسازی یا عضو آن شوی.',
  NOT_LEADER: 'این کار فقط توسط مدیر کلاب انجام می‌شود.',
  CLUB_NAME_OR_TAG_TAKEN: 'این نام قبلاً برای یک کلاب انتخاب شده است.',
  CLUB_NAME_INVALID: 'نام کلاب باید بین ۳ تا ۴۰ نویسه باشد.',
  CLUB_TAG_INVALID: 'تگ باید ۲ تا ۶ نویسهٔ انگلیسی یا رقم باشد.',
  CLUB_DESCRIPTION_INVALID: 'توضیح کلاب بیش از حد بلند است.',
  INVALID_REQUEST: 'درخواست معتبر نیست.',
}

const STATUSES: Record<string, number> = {
  NO_SESSION: 401,
  CLUB_NOT_FOUND: 404,
  ALREADY_IN_CLUB: 409,
  ALREADY_LEADS_CLUB: 409,
  NOT_LEADER: 403,
  CLUB_NAME_OR_TAG_TAKEN: 409,
  CLUB_NAME_INVALID: 400,
  CLUB_TAG_INVALID: 400,
  CLUB_DESCRIPTION_INVALID: 400,
  INVALID_REQUEST: 400,
}

/** The SQL functions raise their code as the whole message; this is the lookup. */
export function translateHubClubError(error: unknown): HubClubError {
  if (error instanceof HubClubError) return error

  const raw =
    typeof error === 'object' && error !== null && 'message' in error
      ? String((error as { message: unknown }).message)
      : String(error ?? '')

  const code = Object.keys(MESSAGES).find(
    (candidate) =>
      raw === candidate ||
      raw.startsWith(`${candidate}:`) ||
      raw.includes(candidate),
  )
  if (code) {
    return new HubClubError(STATUSES[code] ?? 400, code, MESSAGES[code])
  }

  console.warn('[club-hub] unexpected failure', raw)
  return new HubClubError(
    500,
    'INTERNAL_ERROR',
    'خطای غیرمنتظرهٔ سرور. کمی بعد دوباره تلاش کن.',
  )
}

export function hubClubErrorResponse(error: unknown): Response {
  const hubError = translateHubClubError(error)
  return jsonResponse(
    {
      error: {
        code: hubError.code,
        message: hubError.message,
        ...(hubError.suggestions && hubError.suggestions.length > 0
          ? { suggestions: hubError.suggestions }
          : {}),
      },
    },
    hubError.status,
  )
}
