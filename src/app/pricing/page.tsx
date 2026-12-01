import type { Metadata } from 'next'

import { PricingPage } from '@/components/pricing/pricing-page'
import { getPublicPlanPrices } from '@/lib/plans/prices-server'
import type { PaidPlanId, PlanPrice } from '@/lib/plans/prices'

export const metadata: Metadata = {
  title: 'قیمت | ChilliChess',
  description:
    'طرح‌های عضویت ChilliChess؛ از بازی رایگان تا امکانات حرفه‌ای و باشگاهی.',
}

export const dynamic = 'force-dynamic'

export default async function PricingRoute() {
  let prices: Record<PaidPlanId, PlanPrice> | null = null
  try {
    prices = await getPublicPlanPrices()
  } catch (error) {
    console.warn('[pricing] public prices unavailable; hiding them', error)
  }
  return <PricingPage prices={prices} />
}
