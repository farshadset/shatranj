import type { Metadata } from 'next'

import { ArenaPage } from '@/components/arena/arena-page'

export const metadata: Metadata = {
  title: 'آرنا | چیلی‌چس',
  description: 'رقابت‌های پیوسته شطرنج در آرنای چیلی‌چس.',
}

export default function ArenaRoute({
  searchParams,
}: {
  searchParams: { arenaId?: string }
}) {
  const arenaId = (searchParams.arenaId ?? '').trim() || null
  return <ArenaPage key={arenaId ?? 'list'} initialArenaId={arenaId} />
}
