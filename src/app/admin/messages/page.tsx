import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { requireAdminPage } from '@/lib/admin/guard'
import { AdminShell } from '@/components/admin/admin-shell'
import {
  MessagesPreview,
  type SiteMessageEntry,
} from '@/components/admin/messages-preview'
import messages from '@/lib/admin/site-messages.json'

export const metadata: Metadata = {
  title: 'پیام‌های سایت | پنل مدیریت',
  description:
    'پیام‌های کاربری استخراج‌شده از کد، هر کدام با همان ظاهری که کاربر در سایت می‌بیند.',
}

/** The catalog is a build-time file, but the door is per-request like every admin page. */
export const dynamic = 'force-dynamic'

export default async function AdminMessagesPage() {
  const principal = await requireAdminPage('dashboard.view')
  if (!principal) notFound()

  return (
    <AdminShell
      active="messages"
      title="پیام‌های سایت"
      description="پیام‌هایی که کاربر ممکن است ببیند، از متن کد استخراج شده‌اند."
    >
      <MessagesPreview messages={messages as SiteMessageEntry[]} />
    </AdminShell>
  )
}
