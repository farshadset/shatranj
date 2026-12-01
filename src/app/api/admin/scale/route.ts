import { jsonResponse } from '@/lib/chess/http'
import { isAdminApiRequest } from '@/lib/admin/guard'
import { AdminDataUnavailableError } from '@/lib/admin/data'
import {
  ScaleConfigurationError,
  ScaleInputError,
  ScaleUpstreamError,
  approveArvanCost,
  approvePlanPrice,
  fetchArvanCostFromApi,
  proposePlanPrice,
  recordArvanCost,
  rejectArvanCost,
  rejectPlanPrice,
  updateCapacityLimits,
} from '@/lib/admin/scale'

export const dynamic = 'force-dynamic'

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
      case 'propose_plan_price':
        await proposePlanPrice({
          planId: body.planId,
          monthlyToman: body.monthlyToman,
          yearlyToman: body.yearlyToman,
          discountPercent: body.discountPercent,
          discountNote: body.discountNote,
          discountEndsAt: body.discountEndsAt,
          note: body.note,
        })
        return jsonResponse({ ok: true })
      case 'approve_plan_price':
        await approvePlanPrice(String(body.changeId ?? ''))
        return jsonResponse({ ok: true })
      case 'reject_plan_price':
        await rejectPlanPrice(String(body.changeId ?? ''))
        return jsonResponse({ ok: true })
      case 'record_arvan_cost':
        return jsonResponse(
          {
            ok: true,
            snapshot: await recordArvanCost({
              planName: body.planName,
              monthlyToman: body.monthlyToman,
              note: body.note,
            }),
          },
          201,
        )
      case 'approve_arvan_cost':
        await approveArvanCost(String(body.snapshotId ?? ''))
        return jsonResponse({ ok: true })
      case 'reject_arvan_cost':
        await rejectArvanCost(String(body.snapshotId ?? ''))
        return jsonResponse({ ok: true })
      case 'update_limits':
        await updateCapacityLimits({ limits: body.limits })
        return jsonResponse({ ok: true })
      case 'fetch_arvan_cost':
        return jsonResponse(
          { ok: true, snapshot: await fetchArvanCostFromApi() },
          201,
        )
      default:
        return jsonResponse(
          { error: { code: 'UNKNOWN_ACTION', message: 'عملیات ناشناخته است.' } },
          400,
        )
    }
  } catch (error) {
    if (error instanceof ScaleInputError) {
      return jsonResponse(
        { error: { code: 'INVALID_INPUT', message: error.message } },
        400,
      )
    }
    if (error instanceof ScaleConfigurationError) {
      return jsonResponse(
        { error: { code: 'NOT_CONFIGURED', message: error.message } },
        503,
      )
    }
    if (error instanceof ScaleUpstreamError) {
      return jsonResponse(
        { error: { code: 'UPSTREAM_FAILED', message: error.message } },
        502,
      )
    }
    if (error instanceof AdminDataUnavailableError) {
      console.warn('[admin/scale] data unavailable', error)
      return jsonResponse(
        { error: { code: 'DATA_UNAVAILABLE', message: error.message } },
        503,
      )
    }
    console.warn('[admin/scale] unexpected failure', error)
    return jsonResponse(
      { error: { code: 'INTERNAL_ERROR', message: 'خطای غیرمنتظرهٔ سرور.' } },
      500,
    )
  }
}
