/**
 * Google reCAPTCHA v3 server check.
 *
 * Both login and registration submit an action-scoped token. Local development and
 * the E2E suite skip the check when no secret is configured; production fails closed
 * instead, because a missing secret there would otherwise accept every request.
 */

const SITEVERIFY_URL = 'https://www.google.com/recaptcha/api/siteverify'
const DEFAULT_MIN_SCORE = 0.5

export type RecaptchaAction = 'login' | 'register'

export interface RecaptchaVerdict {
  ok: boolean
  skipped?: boolean
  score?: number
  code?: string
  message?: string
  status?: number
}

interface SiteverifyPayload {
  success?: boolean
  score?: number
  action?: string
  hostname?: string
  'error-codes'?: string[]
}

export function isRecaptchaConfigured(): boolean {
  return Boolean(process.env.RECAPTCHA_SECRET_KEY?.trim())
}

function minScore(): number {
  const parsed = Number(process.env.RECAPTCHA_MIN_SCORE)
  if (!Number.isFinite(parsed)) return DEFAULT_MIN_SCORE
  return Math.min(1, Math.max(0, parsed))
}

function expectedHostname(): string | null {
  return process.env.RECAPTCHA_EXPECTED_HOSTNAME?.trim() || null
}

function reject(code: string, message: string, status: number): RecaptchaVerdict {
  return { ok: false, code, message, status }
}

function messageForErrors(errors: string[] | undefined): string {
  if (errors?.includes('timeout-or-duplicate')) {
    return 'تأیید امنیتی منقضی شده است. صفحه را تازه کنید و دوباره تلاش کنید.'
  }
  return 'تأیید امنیتی ناموفق بود. دوباره تلاش کنید.'
}

export function interpretSiteverify(
  payload: SiteverifyPayload | null,
  input: { action: RecaptchaAction; minimumScore: number; hostname: string | null },
): RecaptchaVerdict {
  if (!payload || payload.success !== true) {
    return reject('CAPTCHA_FAILED', messageForErrors(payload?.['error-codes']), 400)
  }
  if (typeof payload.score !== 'number' || payload.score < input.minimumScore) {
    return reject('CAPTCHA_FAILED', 'تأیید امنیتی ناموفق بود. دوباره تلاش کنید.', 400)
  }
  if (payload.action !== input.action) {
    return reject('CAPTCHA_FAILED', 'تأیید امنیتی با این درخواست هم‌خوان نبود.', 400)
  }
  if (input.hostname && payload.hostname && payload.hostname !== input.hostname) {
    return reject('CAPTCHA_FAILED', 'تأیید امنیتی برای این دامنه صادر نشده است.', 400)
  }
  return { ok: true, score: payload.score }
}

export async function verifyRecaptcha(input: {
  token: string | undefined
  action: RecaptchaAction
  remoteIp?: string
}): Promise<RecaptchaVerdict> {
  const secret = process.env.RECAPTCHA_SECRET_KEY?.trim()
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      return reject(
        'CAPTCHA_NOT_CONFIGURED',
        'سرویس تأیید امنیتی روی این سرور تنظیم نشده است.',
        503,
      )
    }
    return { ok: true, skipped: true }
  }

  const token = input.token?.trim()
  if (!token) {
    return reject('CAPTCHA_REQUIRED', 'تأیید امنیتی انجام نشد. دوباره تلاش کنید.', 400)
  }

  const body = new URLSearchParams({ secret, response: token })
  if (input.remoteIp) body.set('remoteip', input.remoteIp)

  let response: Response
  try {
    response = await fetch(SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      cache: 'no-store',
      signal: AbortSignal.timeout(8_000),
    })
  } catch {
    return reject('CAPTCHA_UNAVAILABLE', 'سرویس تأیید امنیتی در دسترس نیست. دوباره تلاش کنید.', 503)
  }

  if (!response.ok) {
    return reject('CAPTCHA_UNAVAILABLE', 'سرویس تأیید امنیتی در دسترس نیست. دوباره تلاش کنید.', 503)
  }

  const payload = (await response.json().catch(() => null)) as SiteverifyPayload | null
  return interpretSiteverify(payload, {
    action: input.action,
    minimumScore: minScore(),
    hostname: expectedHostname(),
  })
}
