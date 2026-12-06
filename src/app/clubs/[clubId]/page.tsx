import type { Metadata } from 'next'

import { ClubDetailPage } from '@/components/clubs/club-detail-page'

export const metadata: Metadata = {
  title: 'باشگاه | چیلی‌چس',
  description: 'اعضای باشگاه، مدیریت و تنظیمات جنگ باشگاه.',
}

export const dynamic = 'force-dynamic'

export default function ClubRoute({ params }: { params: { clubId: string } }) {
  return <ClubDetailPage clubId={params.clubId} />
}
