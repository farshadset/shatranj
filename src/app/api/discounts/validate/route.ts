import { jsonResponse } from '@/lib/chess/http'
import { playerSessionUsername } from '@/lib/auth/player-session-guard'
import { AdminDataUnavailableError } from '@/lib/admin/data'
import {
  DiscountInputError,
  getProfileIdByUsername,
  validateDiscountCode,
} from '@/lib/discounts/service'
import {
  checkCredentialRateLimit,
  recordCredentialFailure,
  recordCredentialSuccess,
  tooManyRequests,
} from '@/lib/security/rate-limit'

export const dynamic = 'force-dynamic'

/**
 * The checkout-facing check: "would this code work on this purchase?"
 *
 * Identity comes from the signed player cookie, never from the request body, so
 * a once-per-account code cannot be tested or spent against somebody else's
 * account. The endpoint is a read: it returns the calculated discount but writes
 * nothing. Redeeming happens in one transaction at payment time through
 * `redeem_discount_code`.
 *
 * Every attempt is rate-limited per address, and a failed attempt also consumes
 * the per-account budget, so codes cannot be brute-forced by trying the alphabet.
 * The response is deliberately the same shape for unknown, expired and used-up
 * codes; the reason is for the server log, not for a script to learn from.
 */
export async function POST(request: Request): Promise<Response> {
  const username = await playerSessionUsername(request)
  const rate = checkCredentialRateLimit({
    scope: 'discount-validate',
    request,
    username: username ?? undefined,
  })
  if (!rate.allowed) {
    return tooManyRequests(rate)
  }

  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return jsonResponse(
      { error: { code: 'INVALID_BODY', message: 'درخواست نامعتبر است.' } },
      400,
    )
  }

  try {
    let profileId: string | null = null
    if (username) {
      profileId = await getProfileIdByUsername(username)
    }

    const result = await validateDiscountCode({
      code: body.code,
      planId: body.planId,
      billingPeriod: body.billingPeriod,
      subtotalToman: body.subtotalToman,
      profileId,
      publicView: true,
    })

    if (result.valid) {
      recordCredentialSuccess({
        scope: 'discount-validate',
        request,
        username: username ?? undefined,
      })
    } else {
      recordCredentialFailure({
        scope: 'discount-validate',
        request,
        username: username ?? undefined,
      })
      if (result.reason) {
        console.info('[discounts] code rejected', {
          username: username ?? 'guest',
          reason: result.reason,
        })
      }
    }

    return jsonResponse(result, 200, {
      'Cache-Control': 'no-store',
    })
  } catch (error) {
    if (error instanceof DiscountInputError) {
      return jsonResponse(
        { error: { code: 'INVALID_INPUT', message: error.message } },
        400,
      )
    }
    if (error instanceof AdminDataUnavailableError) {
      console.warn('[discounts] validation unavailable', error)
      return jsonResponse(
        { error: { code: 'DATA_UNAVAILABLE', message: 'بررسی کد تخفیف در دسترس نیست.' } },
        503,
      )
    }
    console.warn('[discounts] unexpected validation failure', error)
    return jsonResponse(
      { error: { code: 'INTERNAL_ERROR', message: 'خطای غیرمنتظرهٔ سرور.' } },
      500,
    )
  }
}
