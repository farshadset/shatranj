import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'

import { ClassroomPage } from '@/components/classroom/classroom-page'
import { PLAYER_SESSION_COOKIE, verifyPlayerToken } from '@/lib/auth/session'

export const metadata = {
  title: 'کلاس درس | چیلی‌چس',
  description: 'کلاس شطرنج آنلاین با تخته مشترک، تحلیل زنده و تماس صوتی.',
}

export default async function ClassroomRoute({
  searchParams,
}: {
  searchParams: { room?: string }
}) {
  const roomId = (searchParams.room ?? '').trim().toLowerCase()
  const username = await verifyPlayerToken(cookies().get(PLAYER_SESSION_COOKIE)?.value)
  if (!username) {
    const next = roomId ? `/classroom?room=${encodeURIComponent(roomId)}` : '/classroom'
    redirect(`/login?next=${encodeURIComponent(next)}`)
  }
  return <ClassroomPage roomId={roomId} />
}
