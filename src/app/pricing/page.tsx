import type { Metadata } from 'next'

import { PricingPage } from '@/components/pricing/pricing-page'

export const metadata: Metadata = {
  title: 'قیمت | ChilliChess',
  description:
    'طرح‌های عضویت ChilliChess؛ از بازی رایگان تا امکانات حرفه‌ای و باشگاهی.',
}

export default function PricingRoute() {
  return <PricingPage />
}
