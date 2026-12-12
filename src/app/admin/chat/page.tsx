import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { requireAdminPage } from '@/lib/admin/guard'
import { AdminShell } from '@/components/admin/admin-shell'
import { ChatModeration } from '@/components/admin/chat-moderation'
import { ChatReportsDesk } from '@/components/admin/chat-reports-desk'

export const metadata: Metadata = {
  title: 'گفتگوها | پنل مدیریت',
  description: 'پیام‌های گفت‌وگو، گزارش‌های کاربران و تلاش‌های مسدودشده، با امکان حذف پیام.',
}

/** Not cached: what this page shows is the newest chat messages. */
export const dynamic = 'force-dynamic'

export default async function AdminChatPage() {
  const principal = await requireAdminPage('chat.view')
  if (!principal) return notFound()

  return (
    <AdminShell
      active="chat"
      permissions={principal.permissions}
      title="گفتگوها"
      description="پیام‌های خانهٔ بازی‌ها، گزارش‌های کاربران و تلاش‌های مسدودشده. حذف پیام تغییرناپذیر است، پس با تأیید انجام می‌شود."
    >
      <div className="space-y-10">
        <ChatReportsDesk />
        <ChatModeration />
      </div>
    </AdminShell>
  )
}
