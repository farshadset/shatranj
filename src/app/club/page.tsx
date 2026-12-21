import type { Metadata } from 'next'
import { cookies } from 'next/headers'

import { ClubHubPage } from '@/components/club/club-hub-page'
import { getHubClubsOverview } from '@/lib/club-hub/service'
import type { HubClubsOverview } from '@/lib/club-hub/types'

export const metadata: Metadata = {
  title: 'کلاب | چیلی‌چس',
  description: 'کلاب خودت را بساز یا به یکی از کلاب‌های چیلی‌چس بپیوند.',
}

export const dynamic = 'force-dynamic'

export default async function ClubHubRoute() {
  // Same first-paint read as /clubs: the page needs to know whether this
  // visitor already belongs to a club before the first frame renders.
  let initialOverview: HubClubsOverview | null = null
  try {
    const cookieHeader = (await cookies())
      .getAll()
      .map((cookie) => `${cookie.name}=${cookie.value}`)
      .join('; ')
    initialOverview = await getHubClubsOverview(
      new Request('http://internal/club', {
        headers: cookieHeader ? { cookie: cookieHeader } : undefined,
      }),
    )
  } catch {
    // A failed read is not a failed page: the client fetch below retries it.
  }

  return <ClubHubPage initialOverview={initialOverview} />
}
