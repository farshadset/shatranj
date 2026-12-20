import { jsonResponse } from '@/lib/chess/http'

/**
 * A club rule said no, in words the player can act on.
 *
 * `code` is the machine name and is what the client switches on; `message` is already
 * Persian and is safe to show. The SQL functions raise their own codes as exception
 * messages, and `translateClubError` is the only place those strings become a status.
 */
export class ClubError extends Error {
  status: number
  code: string
  suggestions?: string[]

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'ClubError'
    this.status = status
    this.code = code
  }
}

const MESSAGES: Record<string, string> = {
  NO_SESSION: 'برای این کار باید وارد حساب کاربری شوی.',
  CLUB_NOT_FOUND: 'این باشگاه پیدا نشد یا منحل شده است.',
  ALREADY_IN_CLUB: 'تو در حال حاضر عضو یک باشگاه هستی. اول از آن خارج شو.',
  ALREADY_LEADS_CLUB: 'تو مدیر یک باشگاه هستی و نمی‌توانی باشگاه دیگری بسازی یا عضو آن شوی.',
  NOT_A_MEMBER: 'تو عضو این باشگاه نیستی.',
  NOT_LEADER: 'این کار فقط توسط مدیر باشگاه انجام می‌شود.',
  CLUB_FULL: 'این باشگاه در حال حاضر عضو جدید نمی‌پذیرد.',
  CLUB_NAME_OR_TAG_TAKEN: 'این نام قبلاً برای یک باشگاه انتخاب شده است.',
  CLUB_NAME_INVALID: 'نام باشگاه باید بین ۳ تا ۴۰ نویسه باشد.',
  CLUB_TAG_INVALID: 'تگ باید ۲ تا ۶ نویسهٔ انگلیسی یا رقم باشد.',
  CLUB_DESCRIPTION_INVALID: 'توضیح باشگاه بیش از حد بلند است.',
  LEADER_MUST_TRANSFER: 'مدیر نمی‌تواند باشگاه را ترک کند؛ اول مدیریت را منتقل کن یا باشگاه را منحل کن.',
  ALREADY_LEADER: 'تو همین حالا مدیر این باشگاه هستی.',
  WAR_NOT_FOUND: 'جنگی برای این ماه پیدا نشد.',
  WAR_NOT_ACTIVE: 'جنگ باشگاه‌ها در این لحظه فعال نیست.',
  CHALLENGE_NOT_FOUND: 'این چالش در جنگ فعلی وجود ندارد.',
  CHALLENGE_REQUEST_NOT_FOUND: 'این درخواست چالش پیدا نشد.',
  CHALLENGE_REQUEST_HANDLED: 'این درخواست چالش قبلاً بررسی شده است.',
  CHALLENGE_SELF: 'نمی‌توانی برای باشگاه خودت چالش بفرستی.',
  CHALLENGE_TIME_INVALID: 'زمان شروع باید بعد از الان و پیش از پایان چالش باشد.',
  CHALLENGE_CLOCK_INVALID: 'کنترل زمان چالش معتبر نیست.',
  CHALLENGE_TEXT_INVALID: 'توضیحات چالش معتبر نیست یا بیش از حد بلند است.',
  NOT_IN_WAR: 'باشگاه تو در گروه‌بندی این جنگ نیست.',
  MATCH_NOT_FOUND: 'این بازی پیدا نشد.',
  NOT_WHITE: 'این صندلی متعلق به تو نیست.',
  MATCH_NOT_OPEN: 'این بازی دیگر قابل شروع نیست.',
  MATCH_CANCELLED: 'این بازی لغو شده است.',
  QUEUE_CANCELLED: 'نوبت تو در صف بسته شد.',
  PROFILE_NOT_FOUND: 'حساب بازیکن پیدا نشد.',
  RESULT_INVALID: 'نتیجهٔ بازی معتبر نیست.',
  INVALID_REQUEST: 'درخواست معتبر نیست.',
}

const STATUSES: Record<string, number> = {
  NO_SESSION: 401,
  CLUB_NOT_FOUND: 404,
  WAR_NOT_FOUND: 404,
  MATCH_NOT_FOUND: 404,
  CHALLENGE_NOT_FOUND: 404,
  CHALLENGE_REQUEST_NOT_FOUND: 404,
  CHALLENGE_REQUEST_HANDLED: 409,
  CHALLENGE_SELF: 400,
  CHALLENGE_TIME_INVALID: 400,
  CHALLENGE_CLOCK_INVALID: 400,
  CHALLENGE_TEXT_INVALID: 400,
  NOT_A_MEMBER: 403,
  NOT_LEADER: 403,
  NOT_WHITE: 403,
  NOT_IN_WAR: 403,
  ALREADY_IN_CLUB: 409,
  ALREADY_LEADS_CLUB: 409,
  ALREADY_LEADER: 409,
  CLUB_FULL: 409,
  MATCH_CANCELLED: 409,
  QUEUE_CANCELLED: 409,
  MATCH_NOT_OPEN: 409,
  LEADER_MUST_TRANSFER: 409,
  CLUB_NAME_OR_TAG_TAKEN: 409,
  WAR_NOT_ACTIVE: 409,
  CLUB_NAME_INVALID: 400,
  CLUB_TAG_INVALID: 400,
  CLUB_DESCRIPTION_INVALID: 400,
  RESULT_INVALID: 400,
  INVALID_REQUEST: 400,
}

/** The SQL functions raise their code as the whole message; this is the lookup. */
export function translateClubError(error: unknown): ClubError {
  if (error instanceof ClubError) return error

  const raw =
    typeof error === 'object' && error !== null && 'message' in error
      ? String((error as { message: unknown }).message)
      : String(error ?? '')

  const code = Object.keys(MESSAGES).find(
    (candidate) => raw === candidate || raw.startsWith(`${candidate}:`) || raw.includes(candidate),
  )
  if (code) {
    return new ClubError(STATUSES[code] ?? 400, code, MESSAGES[code])
  }

  // A database that cannot answer is a 500 with its own message in the log, not a
  // club rule the player can fix.
  console.warn('[clubs] unexpected failure', raw)
  return new ClubError(500, 'INTERNAL_ERROR', 'خطای غیرمنتظرهٔ سرور. کمی بعد دوباره تلاش کن.')
}

export function clubErrorResponse(error: unknown): Response {
  const clubError = translateClubError(error)
  return jsonResponse(
    {
      error: {
        code: clubError.code,
        message: clubError.message,
        ...(clubError.suggestions && clubError.suggestions.length > 0
          ? { suggestions: clubError.suggestions }
          : {}),
      },
    },
    clubError.status,
  )
}
