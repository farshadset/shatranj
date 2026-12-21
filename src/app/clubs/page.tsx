import type { Metadata } from 'next'
import { cookies } from 'next/headers'

import { ClubsPage } from '@/components/clubs/clubs-page'
import { SwipeBackHome } from '@/components/clubs/swipe-back-home'
import { getClubsOverview } from '@/lib/clubs/service'
import type { ClubsOverview } from '@/lib/clubs/types'

export const metadata: Metadata = {
  title: 'باشگاه‌ها | چیلی‌چس',
  description:
    'باشگاه شطرنج بساز یا به یکی بپیوند و با تیمت در جنگ ماهانهٔ باشگاه‌ها رقابت کن.',
}

export const dynamic = 'force-dynamic'

export default async function ClubsRoute() {
  // The header has to know whether the visitor already has a club before the
  // first paint; fetching it in the browser made the button render in its
  // logged-out size and then shrink once the answer arrived. The session is a
  // cookie, so the server can ask the same question the API route asks.
  let initialOverview: ClubsOverview | null = null
  try {
    const cookieHeader = (await cookies())
      .getAll()
      .map((cookie) => `${cookie.name}=${cookie.value}`)
      .join('; ')
    initialOverview = await getClubsOverview(
      new Request('http://internal/clubs', {
        headers: cookieHeader ? { cookie: cookieHeader } : undefined,
      }),
    )
  } catch {
    // A failed read is not a failed page: the client fetch below retries it.
  }

  return (
    <SwipeBackHome>
      <ClubsPage initialOverview={initialOverview} />
    </SwipeBackHome>
  )
}
