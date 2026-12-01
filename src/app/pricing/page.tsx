import type { Metadata } from 'next'

import { PricingPage } from '@/components/pricing/pricing-page'
import { getPublicPlanPrices } from '@/lib/plans/prices-server'

export const metadata: Metadata = {
  title: 'قیمت | ChilliChess',
  description:
    'طرح‌های عضویت ChilliChess؛ از بازی رایگان تا امکانات حرفه‌ای و باشگاهی.',
}

export const dynamic = 'force-dynamic'

export default async function PricingRoute() {
  const prices = await getPublicPlanPrices()
  return <PricingPage prices={prices} />
}
