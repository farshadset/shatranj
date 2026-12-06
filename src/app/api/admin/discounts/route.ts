import { jsonResponse } from '@/lib/chess/http'
import { isAdminApiRequest } from '@/lib/admin/guard'
import { AdminDataUnavailableError } from '@/lib/admin/data'
import {
  DiscountInputError,
  createDiscountCodes,
  deleteDiscountCode,
  getAdminDiscountsData,
  getProfileIdByUsername,
  notifyDiscountCode,
  setDiscountActive,
  validateDiscountCode,
} from '@/lib/discounts/service'

export const dynamic = 'force-dynamic'

/**
 * The discount desk's data and actions.
 *
 * A GET is the whole panel state; every mutation is a POST with an `action`, in
 * the same shape as the scale route. The service owns the rules; this route only
 * authenticates, parses and maps errors to status codes.
 */
export async function GET(): Promise<Response> {
  if (!(await isAdminApiRequest())) {
    return jsonResponse(
      { error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } },
      401,
    )
  }

  try {
    return jsonResponse(await getAdminDiscountsData(), 200)
  } catch (error) {
    if (error instanceof AdminDataUnavailableError) {
      console.warn('[admin/discounts] data unavailable', error)
      return jsonResponse(
        { error: { code: 'DATA_UNAVAILABLE', message: error.message } },
        503,
      )
    }
    console.warn('[admin/discounts] unexpected read failure', error)
    return jsonResponse(
      { error: { code: 'INTERNAL_ERROR', message: 'خطای غیرمنتظرهٔ سرور.' } },
      500,
    )
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!(await isAdminApiRequest())) {
    return jsonResponse(
      { error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } },
      401,
    )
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
    switch (body.action) {
      case 'create_codes':
        return jsonResponse({ ok: true, ...(await createDiscountCodes(body)) }, 201)
      case 'notify_code':
        return jsonResponse({ ok: true, ...(await notifyDiscountCode(body)) }, 200)
      case 'set_active':
        await setDiscountActive(String(body.codeId ?? ''), body.active === true)
        return jsonResponse({ ok: true }, 200)
      case 'delete_code':
        await deleteDiscountCode(String(body.codeId ?? ''))
        return jsonResponse({ ok: true }, 200)
      case 'test_validate': {
        const username = typeof body.username === 'string' ? body.username.trim() : ''
        const profileId = username ? await getProfileIdByUsername(username) : null
        if (username && !profileId) {
          throw new DiscountInputError('نام کاربری برای آزمون پیدا نشد.')
        }
        return jsonResponse(
          {
            ok: true,
            result: await validateDiscountCode({
              code: body.code,
              planId: body.planId,
              billingPeriod: body.billingPeriod,
              subtotalToman: body.subtotalToman,
              profileId,
              publicView: false,
            }),
          },
          200,
        )
      }
      default:
        return jsonResponse(
          { error: { code: 'UNKNOWN_ACTION', message: 'عملیات ناشناخته است.' } },
          400,
        )
    }
  } catch (error) {
    if (error instanceof DiscountInputError) {
      return jsonResponse(
        { error: { code: 'INVALID_INPUT', message: error.message } },
        400,
      )
    }
    if (error instanceof AdminDataUnavailableError) {
      console.warn('[admin/discounts] data unavailable', error)
      return jsonResponse(
        { error: { code: 'DATA_UNAVAILABLE', message: error.message } },
        503,
      )
    }
    console.warn('[admin/discounts] unexpected failure', error)
    return jsonResponse(
      { error: { code: 'INTERNAL_ERROR', message: 'خطای غیرمنتظرهٔ سرور.' } },
      500,
    )
  }
}
