import type { Metadata } from 'next'

import { ClubsPage } from '@/components/clubs/clubs-page'

export const metadata: Metadata = {
  title: 'باشگاه‌ها | چیلی‌چس',
  description:
    'باشگاه شطرنج بساز یا به یکی بپیوند و با تیمت در جنگ ماهانهٔ باشگاه‌ها رقابت کن.',
}

export const dynamic = 'force-dynamic'

export default function ClubsRoute() {
  return <ClubsPage />
}
