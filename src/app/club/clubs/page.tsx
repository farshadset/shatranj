import type { Metadata } from 'next'
import { cookies } from 'next/headers'

import { ClubDirectoryPage } from '@/components/club/club-directory-page'
import { getHubClubsOverview } from '@/lib/club-hub/service'
import type { HubClubsOverview } from '@/lib/club-hub/types'

export const metadata: Metadata = {
  title: 'کلاب‌ها | چیلی‌چس',
  description: 'همهٔ کلاب‌های چیلی‌چس؛ اعضا، امتیاز و مدیر هر کلاب را ببین و عضو شو.',
}

export const dynamic = 'force-dynamic'

export default async function ClubDirectoryRoute() {
  let initialOverview: HubClubsOverview | null = null
  try {
    const cookieHeader = (await cookies())
      .getAll()
      .map((cookie) => `${cookie.name}=${cookie.value}`)
      .join('; ')
    initialOverview = await getHubClubsOverview(
      new Request('http://internal/club/clubs', {
        headers: cookieHeader ? { cookie: cookieHeader } : undefined,
      }),
    )
  } catch {
    // A failed read is not a failed page: the client fetch below retries it.
  }

  return <ClubDirectoryPage initialOverview={initialOverview} />
}
