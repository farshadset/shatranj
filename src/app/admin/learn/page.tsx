import type { Metadata } from 'next'
import { notFound } from 'next/navigation'

import { AdminShell } from '@/components/admin/admin-shell'
import { LearnContent } from '@/components/learn/learn-content'
import { requireAdminPage } from '@/lib/admin/guard'

export const metadata: Metadata = {
  title: 'آموزش | پنل مدیریت',
  description: 'درس‌های شطرنج، گشایش به گشایش.',
}

/** Not cached: the answer is about this browser's admin cookie. */
export const dynamic = 'force-dynamic'

/**
 * The lessons, kept in the panel until they are ready to be announced.
 *
 * They used to be their own page behind the administrator cookie; now they are a
 * section of the admin panel, so the public navigation has no way in and the same
 * guard every other admin page uses is the only door.
 */
export default async function AdminLearnPage() {
  const principal = await requireAdminPage('learn.view')
  if (!principal) return notFound()

  return (
    <AdminShell
      active="learn"
      permissions={principal.permissions}
      title="آموزش"
      description="درس‌های گشایش که برای بازیکنان نوشته شده‌اند؛ تا اعلام عمومی، فقط از این پنل دیده می‌شوند."
    >
      <div data-testid="admin-learn-page">
        <LearnContent />
      </div>
    </AdminShell>
  )
}
