import type { Metadata } from 'next'
import { cookies } from 'next/headers'

import { ClubHubPage } from '@/components/club/club-hub-page'
import { getClubsOverview } from '@/lib/clubs/service'
import type { ClubsOverview } from '@/lib/clubs/types'

export const metadata: Metadata = {
  title: 'کلاب | چیلی‌چس',
  description: 'کلاب خودت را بساز یا به یکی از کلاب‌های چیلی‌چس بپیوند.',
}

export const dynamic = 'force-dynamic'

export default async function ClubHubRoute() {
  // Same first-paint read as /clubs: the page needs to know whether this
  // visitor already belongs to a club before the first frame renders.
  let initialOverview: ClubsOverview | null = null
  try {
    const cookieHeader = cookies()
      .getAll()
      .map((cookie) => `${cookie.name}=${cookie.value}`)
      .join('; ')
    initialOverview = await getClubsOverview(
      new Request('http://internal/club', {
        headers: cookieHeader ? { cookie: cookieHeader } : undefined,
      }),
    )
  } catch {
    // A failed read is not a failed page: the client fetch below retries it.
  }

  return <ClubHubPage initialOverview={initialOverview} />
}
