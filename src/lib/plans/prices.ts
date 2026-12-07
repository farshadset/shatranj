export type PaidPlanId = 'bronze' | 'silver' | 'gold'

export type PlanPrice = {
  planId: PaidPlanId
  monthlyToman: number
  yearlyToman: number
  discountPercent: number
  discountNote: string | null
  discountEndsAt: string | null
  updatedAt: string | null
}

export const PAID_PLAN_IDS: PaidPlanId[] = ['bronze', 'silver', 'gold']

export const DEFAULT_PLAN_PRICES: Record<PaidPlanId, PlanPrice> = {
  bronze: {
    planId: 'bronze',
    monthlyToman: 149000,
    yearlyToman: 119200,
    discountPercent: 0,
    discountNote: null,
    discountEndsAt: null,
    updatedAt: null,
  },
  silver: {
    planId: 'silver',
    monthlyToman: 299000,
    yearlyToman: 239200,
    discountPercent: 0,
    discountNote: null,
    discountEndsAt: null,
    updatedAt: null,
  },
  gold: {
    planId: 'gold',
    monthlyToman: 499000,
    yearlyToman: 399200,
    discountPercent: 0,
    discountNote: null,
    discountEndsAt: null,
    updatedAt: null,
  },
}

export function isPaidPlanId(value: unknown): value is PaidPlanId {
  return value === 'bronze' || value === 'silver' || value === 'gold'
}

export function isDiscountActive(price: PlanPrice, now = Date.now()): boolean {
  if (!Number.isFinite(price.discountPercent) || price.discountPercent <= 0) return false
  if (!price.discountEndsAt) return true
  const endsAt = Date.parse(price.discountEndsAt)
  return Number.isFinite(endsAt) && endsAt > now
}

export function effectiveToman(value: number, discountPercent: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0
  const percent = Number.isFinite(discountPercent)
    ? Math.min(90, Math.max(0, discountPercent))
    : 0
  return Math.max(0, Math.round(value * (100 - percent) / 100))
}

export function planPriceFromRow(row: {
  plan_id?: unknown
  monthly_toman?: unknown
  yearly_toman?: unknown
  discount_percent?: unknown
  discount_note?: unknown
  discount_ends_at?: unknown
  updated_at?: unknown
}): PlanPrice | null {
  if (!isPaidPlanId(row.plan_id)) return null
  const monthly = Number(row.monthly_toman)
  const yearly = Number(row.yearly_toman)
  if (!Number.isFinite(monthly) || monthly <= 0) return null
  if (!Number.isFinite(yearly) || yearly <= 0) return null
  const discount = Number(row.discount_percent ?? 0)
  return {
    planId: row.plan_id,
    monthlyToman: Math.round(monthly),
    yearlyToman: Math.round(yearly),
    discountPercent:
      Number.isFinite(discount) ? Math.min(90, Math.max(0, Math.round(discount))) : 0,
    discountNote: typeof row.discount_note === 'string' ? row.discount_note : null,
    discountEndsAt: typeof row.discount_ends_at === 'string' ? row.discount_ends_at : null,
    updatedAt: typeof row.updated_at === 'string' ? row.updated_at : null,
  }
}

export function planPricesFromRows(
  rows: unknown[],
): Record<PaidPlanId, PlanPrice> | null {
  const prices: Partial<Record<PaidPlanId, PlanPrice>> = {}
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const price = planPriceFromRow(row as Record<string, unknown>)
    if (price) prices[price.planId] = price
  }
  if (PAID_PLAN_IDS.some((planId) => !prices[planId])) return null
  return prices as Record<PaidPlanId, PlanPrice>
}

export function mergePlanPrices(
  rows: PlanPrice[],
): Record<PaidPlanId, PlanPrice> {
  const byId = new Map(rows.map((row) => [row.planId, row]))
  return {
    bronze: byId.get('bronze') ?? DEFAULT_PLAN_PRICES.bronze,
    silver: byId.get('silver') ?? DEFAULT_PLAN_PRICES.silver,
    gold: byId.get('gold') ?? DEFAULT_PLAN_PRICES.gold,
  }
}
