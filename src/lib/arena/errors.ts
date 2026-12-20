import { jsonResponse } from '@/lib/chess/http'

export class ArenaError extends Error {
  status: number
  code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'ArenaError'
    this.status = status
    this.code = code
  }
}

const MESSAGES: Record<string, string> = {
  NO_SESSION: 'برای ورود به آرنا باید وارد حساب کاربری شوی.',
  PROFILE_NOT_FOUND: 'حساب بازیکن پیدا نشد.',
  ARENA_NOT_FOUND: 'این آرنا پیدا نشد.',
  ARENA_NOT_ACTIVE: 'این آرنا در حال برگزاری نیست.',
  ARENA_NOT_STARTED: 'این آرنا هنوز شروع نشده است.',
  ARENA_ENDED: 'این آرنا به پایان رسیده است.',
  ARENA_RATING_OUT_OF_RANGE: 'رتبهٔ تو در بازهٔ ریتینگ این آرنا نیست.',
  ALREADY_IN_ARENA_MATCH: 'تو در حال حاضر در یک بازی آرنا هستی؛ اول آن را تمام کن.',
  ALREADY_IN_GAME: 'تو یک بازی فعال دیگر داری؛ اول آن را تمام کن.',
  MATCH_NOT_FOUND: 'این بازی پیدا نشد.',
  NOT_A_PARTICIPANT: 'این بازی مال تو نیست.',
  NOT_WHITE: 'این صندلی متعلق به تو نیست.',
  MATCH_NOT_OPEN: 'هنوز تختهٔ این بازی آماده نشده است.',
  MATCH_CANCELLED: 'این بازی لغو شده است.',
  RESULT_INVALID: 'نتیجهٔ بازی معتبر نیست.',
  INVALID_REQUEST: 'درخواست معتبر نیست.',
  INVALID_TITLE: 'عنوان آرنا باید بین ۲ تا ۸۰ نویسه باشد.',
  INVALID_CATEGORY: 'دسته‌بندی آرنا معتبر نیست.',
  INVALID_TIME_CONTROL: 'زمان بازی معتبر نیست.',
  INVALID_INCREMENT: 'زمان افزایشی معتبر نیست.',
  INVALID_RATING_RANGE: 'بازهٔ ریتینگ معتبر نیست.',
  INVALID_SCHEDULE: 'زمان پایان باید بعد از زمان شروع باشد.',
  ARENA_FINALIZED: 'آرنای پایان‌یافته یا لغوشده قابل ویرایش نیست.',
  ARENA_NOT_FINISHED: 'فقط تاریخچهٔ آرنای پایان‌یافته یا لغوشده قابل حذف است.',
  ARENA_NOT_PUBLISHED: 'این آرنا هنوز منتشر نشده است.',
}

const STATUSES: Record<string, number> = {
  NO_SESSION: 401,
  PROFILE_NOT_FOUND: 404,
  ARENA_NOT_FOUND: 404,
  MATCH_NOT_FOUND: 404,
  NOT_A_PARTICIPANT: 403,
  NOT_WHITE: 403,
  ARENA_NOT_ACTIVE: 409,
  ARENA_NOT_STARTED: 409,
  ARENA_ENDED: 409,
  ARENA_RATING_OUT_OF_RANGE: 403,
  ALREADY_IN_ARENA_MATCH: 409,
  ALREADY_IN_GAME: 409,
  MATCH_NOT_OPEN: 409,
  MATCH_CANCELLED: 409,
  ARENA_FINALIZED: 409,
  ARENA_NOT_FINISHED: 409,
  ARENA_NOT_PUBLISHED: 409,
  RESULT_INVALID: 400,
  INVALID_REQUEST: 400,
  INVALID_TITLE: 400,
  INVALID_CATEGORY: 400,
  INVALID_TIME_CONTROL: 400,
  INVALID_INCREMENT: 400,
  INVALID_RATING_RANGE: 400,
  INVALID_SCHEDULE: 400,
}

export function translateArenaError(error: unknown): ArenaError {
  if (error instanceof ArenaError) return error
  const raw =
    typeof error === 'object' && error !== null && 'message' in error
      ? String((error as { message: unknown }).message)
      : String(error ?? '')
  const code = Object.keys(MESSAGES).find(
    (candidate) => raw === candidate || raw.startsWith(`${candidate}:`) || raw.includes(candidate),
  )
  if (code) {
    return new ArenaError(STATUSES[code] ?? 400, code, MESSAGES[code])
  }
  console.warn('[arena] unexpected failure', error)
  return new ArenaError(500, 'INTERNAL_ERROR', 'خطای غیرمنتظرهٔ سرور. کمی بعد دوباره تلاش کن.')
}

export function arenaErrorResponse(error: unknown): Response {
  const arenaError = translateArenaError(error)
  return jsonResponse(
    { error: { code: arenaError.code, message: arenaError.message } },
    arenaError.status,
  )
}
