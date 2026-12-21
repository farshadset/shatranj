import type { Metadata } from 'next'
import { cookies } from 'next/headers'

import { ClubProfilePage } from '@/components/club/club-profile-page'
import { HubClubError } from '@/lib/club-hub/errors'
import {
  getHubClubDetail,
  resolveHubClubViewer,
} from '@/lib/club-hub/service'
import type { HubClubDetail } from '@/lib/club-hub/types'

export const metadata: Metadata = {
  title: 'کلاب | چیلی‌چس',
  description: 'اطلاعات، اعضا و عضویت در کلاب‌های چیلی‌چس.',
}

export const dynamic = 'force-dynamic'

export default async function ClubProfileRoute(props: {
  params: Promise<{ clubId: string }>
}) {
  const { clubId } = await props.params

  let club: HubClubDetail | null = null
  let error: string | null = null
  let viewerPresent = false
  try {
    const cookieHeader = (await cookies())
      .getAll()
      .map((cookie) => `${cookie.name}=${cookie.value}`)
      .join('; ')
    const request = new Request(
      `http://internal/club/clubs/${encodeURIComponent(clubId)}`,
      {
        headers: cookieHeader ? { cookie: cookieHeader } : undefined,
      },
    )
    const viewer = await resolveHubClubViewer(request, { required: false })
    viewerPresent = viewer !== null
    club = await getHubClubDetail(clubId, viewer)
  } catch (loadFailure: unknown) {
    if (loadFailure instanceof HubClubError) {
      error = loadFailure.message
    } else {
      console.warn('[club-hub] profile load failed', loadFailure)
      error = 'اطلاعات این کلاب خوانده نشد.'
    }
  }

  return (
    <ClubProfilePage
      initialClub={club}
      viewerPresent={viewerPresent}
      error={error}
    />
  )
}
