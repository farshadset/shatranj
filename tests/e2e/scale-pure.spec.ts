import { expect, test } from '@playwright/test'

import {
  capacityPercent,
  capacityState,
  capacityStateForLimit,
  priceDeltaPercent,
  scaleAdvice,
  seriesForRange,
  worstCapacityState,
} from '@/lib/admin/scale-format'
import type { ArvanCostSnapshot, CapacityLimit } from '@/lib/admin/scale-types'
import {
  DEFAULT_PLAN_PRICES,
  effectiveToman,
  isDiscountActive,
  mergePlanPrices,
  planPriceFromRow,
  planPricesFromRows,
  type PlanPrice,
} from '@/lib/plans/prices'

const limit = (overrides: Partial<CapacityLimit> = {}): CapacityLimit => ({
  metric: 'daily_analyses',
  label: 'تحلیل روزانه',
  limitValue: 100,
  warningPercent: 70,
  criticalPercent: 90,
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...overrides,
})

const arvanCost = (monthlyToman: number): ArvanCostSnapshot => ({
  id: 'snapshot-1',
  capturedAt: '2026-12-01T00:00:00.000Z',
  source: 'manual',
  planName: 'eco-small4',
  monthlyToman,
  status: 'approved',
  note: null,
  details: {},
  approvedAt: '2026-12-01T00:00:00.000Z',
})

test.describe('scale pricing maths', () => {
  test('a discount applies to both list prices and is clamped to 90 percent', () => {
    expect(effectiveToman(99_000, 20)).toBe(79_200)
    expect(effectiveToman(99_000, 0)).toBe(99_000)
    expect(effectiveToman(99_000, 120)).toBe(9_900)
    expect(effectiveToman(0, 20)).toBe(0)
  })

  test('a discount with no end date is active; an expired one is not', () => {
    const base: PlanPrice = { ...DEFAULT_PLAN_PRICES.bronze, discountPercent: 20 }
    expect(isDiscountActive(base)).toBe(true)
    expect(isDiscountActive({ ...base, discountEndsAt: '2020-01-01T00:00:00.000Z' })).toBe(false)
    expect(isDiscountActive({ ...base, discountEndsAt: '2099-01-01T00:00:00.000Z' })).toBe(true)
    expect(isDiscountActive({ ...base, discountPercent: 0 })).toBe(false)
  })

  test('a database row becomes a price only when it is complete and known', () => {
    expect(
      planPriceFromRow({
        plan_id: 'bronze',
        monthly_toman: 99_000,
        yearly_toman: 79_000,
        discount_percent: 10,
      })?.monthlyToman,
    ).toBe(99_000)
    expect(planPriceFromRow({ plan_id: 'unknown', monthly_toman: 1, yearly_toman: 1 })).toBeNull()
    expect(planPriceFromRow({ plan_id: 'bronze', monthly_toman: 0, yearly_toman: 1 })).toBeNull()
  })

  test('the admin merge fills missing rows from the checked-in prices', () => {
    const merged = mergePlanPrices([{ ...DEFAULT_PLAN_PRICES.gold, monthlyToman: 350_000 }])
    expect(merged.gold.monthlyToman).toBe(350_000)
    expect(merged.bronze).toEqual(DEFAULT_PLAN_PRICES.bronze)
    expect(merged.silver).toEqual(DEFAULT_PLAN_PRICES.silver)
  })

  test('public pricing refuses an incomplete set instead of falling back', () => {
    const bronze = { plan_id: 'bronze', monthly_toman: 99_000, yearly_toman: 79_000 }
    const silver = { plan_id: 'silver', monthly_toman: 199_000, yearly_toman: 159_000 }
    const gold = { plan_id: 'gold', monthly_toman: 299_000, yearly_toman: 239_000 }

    expect(planPricesFromRows([bronze, silver])).toBeNull()
    expect(
      planPricesFromRows([
        bronze,
        silver,
        { plan_id: 'gold', monthly_toman: 0, yearly_toman: 239_000 },
      ]),
    ).toBeNull()
    expect(planPricesFromRows([bronze, silver, gold])?.gold.monthlyToman).toBe(299_000)
  })

  test('the price delta is relative to the current price and undefined at zero', () => {
    expect(priceDeltaPercent(100, 120)).toBe(20)
    expect(priceDeltaPercent(100, 80)).toBe(-20)
    expect(priceDeltaPercent(0, 100)).toBeNull()
    expect(priceDeltaPercent(100, Number.NaN)).toBeNull()
  })
})

test.describe('scale capacity maths', () => {
  test('percentage is bounded and a zero limit is not a division by zero', () => {
    expect(capacityPercent(50, 100)).toBe(50)
    expect(capacityPercent(150, 100)).toBe(150)
    expect(capacityPercent(1, 0)).toBe(0)
  })

  test('warning and critical are inclusive thresholds', () => {
    expect(capacityState(69, 100, 70, 90)).toBe('ok')
    expect(capacityState(70, 100, 70, 90)).toBe('warning')
    expect(capacityState(90, 100, 70, 90)).toBe('critical')
    expect(capacityState(1, 0, 70, 90)).toBe('unset')
  })

  test('the worst state wins, with unset below warning', () => {
    expect(worstCapacityState(['ok', 'warning', 'critical'])).toBe('critical')
    expect(worstCapacityState(['ok', 'warning'])).toBe('warning')
    expect(worstCapacityState(['ok', 'unset'])).toBe('unset')
    expect(worstCapacityState(['ok'])).toBe('ok')
  })

  test('a limit and usage produce the card the panel draws', () => {
    const row = capacityStateForLimit(limit(), { daily_analyses: 75 })
    expect(row.used).toBe(75)
    expect(row.percent).toBe(75)
    expect(row.state).toBe('warning')
  })

  test('advice names the cost gap and the hottest capacity', () => {
    const advice = scaleAdvice({
      limits: [limit({ metric: 'queue_depth', label: 'صف موتور', limitValue: 10 })],
      usage: { queue_depth: 9 },
      arvanCurrent: arvanCost(1_000_000),
      revenuePotentialToman: 500_000,
    })
    expect(advice.some((item) => item.includes('درآمد بالقوه'))).toBe(true)
    expect(advice.some((item) => item.includes('صف موتور'))).toBe(true)
  })

  // A server price always produces a finance line now (profit or loss), so the
  // backup reminder is the fallback for when nothing else has anything to say.
  // The old form of this test gave a price and expected exactly the backup line;
  // that stopped being true when the finance advice was widened, and the test,
  // not the behaviour, was the stale side.
  test('no hot metric still returns advice, and a backup reminder when nothing else applies', () => {
    const withPrice = scaleAdvice({
      limits: [limit()],
      usage: { daily_analyses: 1 },
      arvanCurrent: arvanCost(10_000),
      revenuePotentialToman: 100_000,
    })
    expect(withPrice.some((item) => item.includes('وضعیت مالی'))).toBe(true)

    const quiet = scaleAdvice({
      limits: [limit()],
      usage: { daily_analyses: 1 },
      arvanCurrent: arvanCost(0),
      revenuePotentialToman: 0,
    })
    expect(quiet).toHaveLength(1)
    expect(quiet[0]).toContain('بکاپ')
  })
})

test.describe('scale series ranges', () => {
  const points = Array.from({ length: 365 }, (_, index) => {
    const date = new Date(Date.UTC(2025, 11, 2))
    date.setUTCDate(date.getUTCDate() + index)
    return {
      day: date.toISOString().slice(0, 10),
      games: index + 1,
      analyses: 1,
      keys: 1,
      puzzles: 1,
      engineSeconds: 60,
    }
  })

  test('short ranges keep one bar per day', () => {
    expect(seriesForRange(points, 7)).toHaveLength(7)
    expect(seriesForRange(points, 14)).toHaveLength(14)
    expect(seriesForRange(points, 30)).toHaveLength(30)
    expect(seriesForRange(points, 14)[0].games).toBe(points[351].games)
  })

  test('90 days are grouped into weeks and a year into months without losing totals', () => {
    const weekly = seriesForRange(points, 90)
    expect(weekly).toHaveLength(13)
    expect(weekly.reduce((sum, point) => sum + point.games, 0)).toBe(
      points.slice(-90).reduce((sum, point) => sum + point.games, 0),
    )

    const monthly = seriesForRange(points, 365)
    expect(monthly.length).toBeGreaterThanOrEqual(12)
    expect(monthly.length).toBeLessThanOrEqual(13)
    expect(monthly.reduce((sum, point) => sum + point.games, 0)).toBe(
      points.reduce((sum, point) => sum + point.games, 0),
    )
    expect(monthly[0].label).toBeTruthy()
  })
})
