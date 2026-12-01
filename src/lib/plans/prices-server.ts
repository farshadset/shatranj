import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import {
  planPricesFromRows,
  type PaidPlanId,
  type PlanPrice,
} from '@/lib/plans/prices'

/**
 * Reads the public plan prices.
 *
 * There is deliberately no fallback to the prices compiled into the component: a
 * database outage must not turn into a cheaper published price. A missing row, a
 * partial result or an unreachable database is an error, and the pricing page shows
 * that prices are unavailable instead of quoting a number nobody approved.
 */
export async function getPublicPlanPrices(): Promise<Record<PaidPlanId, PlanPrice>> {
  const admin = getSupabaseAdmin()
  if (!admin) throw new Error('public pricing database is not configured')

  const { data, error } = await admin
    .from('plan_prices' as never)
    .select(
      'plan_id,monthly_toman,yearly_toman,discount_percent,discount_note,discount_ends_at,updated_at',
    )

  if (error) throw new Error(`public pricing read failed: ${error.message}`)

  const prices = planPricesFromRows((data ?? []) as unknown[])
  if (!prices) throw new Error('public pricing is incomplete')
  return prices
}
