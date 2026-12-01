import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import {
  DEFAULT_PLAN_PRICES,
  mergePlanPrices,
  planPriceFromRow,
  type PaidPlanId,
  type PlanPrice,
} from '@/lib/plans/prices'

export async function getPublicPlanPrices(): Promise<Record<PaidPlanId, PlanPrice>> {
  const admin = getSupabaseAdmin()
  if (!admin) return DEFAULT_PLAN_PRICES

  const { data, error } = await admin
    .from('plan_prices' as never)
    .select(
      'plan_id,monthly_toman,yearly_toman,discount_percent,discount_note,discount_ends_at,updated_at',
    )

  if (error) {
    console.warn('[pricing] plan_prices unreadable; using defaults', error.message)
    return DEFAULT_PLAN_PRICES
  }

  const rows = ((data ?? []) as unknown[]).map((row) =>
    planPriceFromRow(row as Record<string, unknown>),
  )
  return mergePlanPrices(rows.filter((row): row is PlanPrice => row !== null))
}
