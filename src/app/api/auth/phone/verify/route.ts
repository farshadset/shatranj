/**
 * Second step of phone sign-in: check the code.
 *
 * Three outcomes: an existing account gets a session; a phone with no account
 * gets a short-lived signed proof so the username step can finish signup; a
 * bind request attaches the phone to the account already signed in.
 */

import { normalizeIranianPhone } from '@/lib/auth/phone'
import { consumeOtpChallenge, createPhoneProof } from '@/lib/auth/phone-otp'
import { findProfileByPhone, linkPhoneToProfile } from '@/lib/auth/phone-account'
import { attachPlayerSession } from '@/lib/auth/session'
import { stableProfileId } from '@/lib/profile/profile-id'
import { playerSessionUsername } from '@/lib/auth/player-session-guard'
import { checkCredentialRateLimit, tooManyRequests } from '@/lib/security/rate-limit'
import { apiError, apiJson, readJsonObject } from '@/lib/http/api'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const CODE_SHAPE = /^\d{6}$/

export async function POST(request: Request): Promise<Response> {
  const body = await readJsonObject(request)
  if (body instanceof Response) return body

  const phone = normalizeIranianPhone(body.phone)
  if (!phone) {
    return apiError(400, 'INVALID_PHONE', 'شماره موبایل معتبر نیست.')
  }
  const code = typeof body.code === 'string' ? body.code.trim() : ''
  if (!CODE_SHAPE.test(code)) {
    return apiError(400, 'INVALID_CODE', 'کد تایید باید ۶ رقم باشد.')
  }

  const mode = body.mode === 'bind' ? 'bind' : 'login'
  let bindUsername: string | null = null
  if (mode === 'bind') {
    bindUsername = await playerSessionUsername(request)
    if (!bindUsername) {
      return apiError(401, 'NO_SESSION', 'برای اتصال شماره باید وارد حساب شده باشید.')
    }
  }

  const rate = checkCredentialRateLimit({ scope: 'phone-verify', request, username: phone })
  if (!rate.allowed) return tooManyRequests(rate)

  const result = await consumeOtpChallenge(phone, code)
  if (result === 'invalid') {
    return apiError(401, 'INVALID_CODE', 'کد تایید درست نیست.')
  }
  if (result === 'expired') {
    return apiError(410, 'CODE_EXPIRED', 'کد تایید منقضی شده است؛ کد جدید بگیرید.')
  }
  if (result === 'exhausted') {
    return apiError(429, 'CODE_EXHAUSTED', 'تلاش‌های این کد تمام شد؛ کد جدید بگیرید.')
  }
  if (result !== 'ok') {
    return apiError(503, 'OTP_STORAGE', 'بررسی کد ممکن نشد؛ کمی بعد دوباره تلاش کنید.')
  }

  if (mode === 'bind' && bindUsername) {
    const profileId = stableProfileId(bindUsername.trim().toLowerCase())
    const linked = await linkPhoneToProfile(profileId, phone)
    if (linked === 'taken') {
      return apiError(409, 'PHONE_TAKEN', 'این شماره قبلاً به حساب دیگری وصل شده است.')
    }
    if (linked !== 'ok') {
      return apiError(503, 'PHONE_STORAGE', 'ذخیره شماره ممکن نشد؛ کمی بعد دوباره تلاش کنید.')
    }
    return apiJson({ ok: true, user: { username: bindUsername } })
  }

  const account = await findProfileByPhone(phone)
  if (account) {
    return attachPlayerSession(
      apiJson({ ok: true, user: { username: account.username } }),
      account.username,
    )
  }

  const phoneToken = await createPhoneProof(phone)
  if (!phoneToken) {
    return apiError(503, 'OTP_STORAGE', 'ثبت‌نام ممکن نشد؛ کمی بعد دوباره تلاش کنید.')
  }
  return apiJson({ ok: true, needsUsername: true, phoneToken })
}
