/**
 * Last step of phone signup: the verified phone picks a username.
 *
 * The phone comes from the signed proof the verify step returned, never from
 * the body, so this route cannot create an account for a number the caller has
 * not just proven they own.
 */

import { hydrateProfileStore, saveProfileStore, withProfileStoreWrite } from '@/lib/profile/persistence'
import { asProfileApiError, getUserStore } from '@/lib/profile/user-store'
import { verifyPhoneProof } from '@/lib/auth/phone-otp'
import { findProfileByPhone, linkPhoneToProfile } from '@/lib/auth/phone-account'
import { attachPlayerSession } from '@/lib/auth/session'
import { checkCredentialRateLimit, tooManyRequests } from '@/lib/security/rate-limit'
import { apiError, apiJson, readJsonObject } from '@/lib/http/api'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: Request): Promise<Response> {
  const body = await readJsonObject(request)
  if (body instanceof Response) return body

  const phone = await verifyPhoneProof(body.phoneToken)
  if (!phone) {
    return apiError(401, 'PHONE_PROOF_INVALID', 'تایید شماره منقضی شده است؛ دوباره کد بگیرید.')
  }

  const rate = checkCredentialRateLimit({ scope: 'phone-complete', request })
  if (!rate.allowed) return tooManyRequests(rate)

  const username = typeof body.username === 'string' ? body.username.trim() : ''
  if (!username) {
    return apiError(400, 'INVALID_USERNAME', 'نام کاربری الزامی است.')
  }

  const alreadyRegistered = await findProfileByPhone(phone)
  if (alreadyRegistered) {
    return apiError(409, 'PHONE_TAKEN', 'این شماره قبلاً ثبت شده است؛ با کد وارد شوید.')
  }

  return withProfileStoreWrite(async () => {
    const hydrationError = await hydrateProfileStore()
    if (hydrationError) return hydrationError

    let created: { username: string }
    try {
      created = getUserStore().createPhoneUser({ username })
    } catch (error: unknown) {
      const apiErrorInfo = asProfileApiError(error)
      return apiError(apiErrorInfo.status, apiErrorInfo.code, apiErrorInfo.message)
    }

    const saveError = await saveProfileStore()
    if (saveError) return saveError

    const linked = await linkPhoneToProfile(
      (await import('@/lib/profile/profile-id')).stableProfileId(created.username.trim().toLowerCase()),
      phone,
    )
    if (linked !== 'ok') {
      // The account exists but no phone points at it; it can never be signed
      // into again, so say so instead of handing out a session.
      console.warn('[auth] phone link after signup failed', { linked })
      return apiError(503, 'PHONE_STORAGE', 'ثبت شماره ممکن نشد؛ کمی بعد دوباره تلاش کنید.')
    }

    return attachPlayerSession(
      apiJson({ ok: true, user: { username: created.username } }, 201),
      created.username,
    )
  })
}
