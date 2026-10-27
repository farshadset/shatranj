import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { cookies } from 'next/headers'
import { ADMIN_COOKIE, verifyAdminToken } from '@/lib/admin/session'
import { AdminShell } from '@/components/admin/admin-shell'
import { ChatModeration } from '@/components/admin/chat-moderation'

export const metadata: Metadata = {
  title: 'گفتگوها | پنل مدیریت',
  description: 'پیام‌های گفت‌وگوی بازی‌ها و امکان حذف پیام.',
}

/** Not cached: what this page shows is the newest chat messages. */
export const dynamic = 'force-dynamic'

export default async function AdminChatPage() {
  const jar = cookies()
  if (!(await verifyAdminToken(jar.get(ADMIN_COOKIE)?.value))) {
    return notFound()
  }

  return (
    <AdminShell
      active="chat"
      title="گفتگوها"
      description="پیام‌های خانهٔ بازی‌ها. حذف پیام تغییرناپذیر است، پس با تأیید انجام می‌شود."
    >
      <ChatModeration />
    </AdminShell>
  )
}
