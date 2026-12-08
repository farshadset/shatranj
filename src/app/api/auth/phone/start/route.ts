/**
 * First step of phone sign-in: send a code.
 *
 * The answer never says whether this phone belongs to an account. Asking for a
 * code is the same request for signup and login, which is what stops the form
 * from being an account-existence oracle.
 */

import { guardCredentialAuth } from '@/lib/auth/login-guard'
import { normalizeIranianPhone, maskPhone } from '@/lib/auth/phone'
import {
  createOtpChallenge,
  discardOtpChallenge,
} from '@/lib/auth/phone-otp'
import { playerSessionUsername } from '@/lib/auth/player-session-guard'
import { checkCredentialRateLimit, tooManyRequests } from '@/lib/security/rate-limit'
import { sendOtpSms, otpDebugEnabled } from '@/lib/sms/kavenegar'
import { apiError, apiJson, readJsonObject } from '@/lib/http/api'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: Request): Promise<Response> {
  const body = await readJsonObject(request)
  if (body instanceof Response) return body

  const phone = normalizeIranianPhone(body.phone)
  if (!phone) {
    return apiError(400, 'INVALID_PHONE', 'شماره موبایل معتبر نیست.')
  }

  const mode = body.mode === 'bind' ? 'bind' : body.mode === 'register' ? 'register' : 'login'
  if (mode === 'bind' && !(await playerSessionUsername(request))) {
    return apiError(401, 'NO_SESSION', 'برای اتصال شماره باید وارد حساب شده باشید.')
  }

  const rate = checkCredentialRateLimit({ scope: 'phone-start', request, username: phone })
  if (!rate.allowed) return tooManyRequests(rate)

  const guard = await guardCredentialAuth(request, body, mode === 'register' ? 'register' : 'login')
  if (guard) return guard

  const challenge = await createOtpChallenge(phone)
  if ('error' in challenge) {
    if (challenge.error === 'cooldown') {
      return apiError(429, 'OTP_COOLDOWN', 'کد قبلی تازه ارسال شده است؛ یک دقیقه بعد دوباره تلاش کنید.')
    }
    if (challenge.error === 'too_many') {
      return apiError(429, 'OTP_LIMIT', 'تعداد درخواست کد برای این شماره زیاد بوده است؛ کمی بعد تلاش کنید.')
    }
    return apiError(503, 'OTP_STORAGE', 'ارسال کد ممکن نشد؛ کمی بعد دوباره تلاش کنید.')
  }

  const sent = await sendOtpSms(phone, challenge.code)
  if (!sent.ok) {
    await discardOtpChallenge(challenge.id)
    return apiError(502, 'SMS_FAILED', 'ارسال پیامک انجام نشد؛ کمی بعد دوباره تلاش کنید.')
  }

  return apiJson({
    ok: true,
    phone: maskPhone(phone),
    retryAfterSeconds: 60,
    ...(otpDebugEnabled() ? { debugCode: challenge.code } : {}),
  })
}
