import type { Metadata } from 'next'

import { WarPage } from '@/components/clubs/war-page'

export const metadata: Metadata = {
  title: 'جنگ باشگاه‌ها | چیلی‌چس',
  description:
    'جدول زندهٔ جنگ ماهانهٔ باشگاه‌ها، چالش‌های بولت و بلیتز و صف بازی.',
}

export const dynamic = 'force-dynamic'

export default function WarRoute() {
  return <WarPage />
}
