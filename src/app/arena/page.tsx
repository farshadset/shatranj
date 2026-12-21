import type { Metadata } from 'next'

import { ArenaPage } from '@/components/arena/arena-page'

export const metadata: Metadata = {
  title: 'آرنا | چیلی‌چس',
  description: 'رقابت‌های پیوسته شطرنج در آرنای چیلی‌چس.',
}

export default async function ArenaRoute(
  props: {
    searchParams: Promise<{ arenaId?: string }>
  }
) {
  const searchParams = await props.searchParams;
  const arenaId = (searchParams.arenaId ?? '').trim() || null
  return <ArenaPage key={arenaId ?? 'list'} initialArenaId={arenaId} />
}
