import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { cookies } from 'next/headers'
import { ADMIN_COOKIE, verifyAdminToken } from '@/lib/admin/session'
import { AdminShell } from '@/components/admin/admin-shell'
import { UnmatchedManager } from '@/components/admin/unmatched-manager'

export const metadata: Metadata = {
  title: 'درخواست‌های بی‌پاسخ | پنل مدیریت',
  description: 'بازی‌های سریعی که حریفی را نیافتند — چه کسی، چه زمان‌بندی.',
}

/** Not cached: the list moves as maintenance folds expired requests. */
export const dynamic = 'force-dynamic'

export default async function AdminUnmatchedPage() {
  const jar = cookies()
  if (!(await verifyAdminToken(jar.get(ADMIN_COOKIE)?.value))) {
    return notFound()
  }

  return (
    <AdminShell
      active="unmatched"
      title="درخواست‌های بی‌پاسخ"
      description="بازی‌های سریعی که حریفی را نیافتند — بازیکن درخواست‌کننده و زمان‌بندی‌ای که برگزید. بازی‌هایی که هنوز مهلتشان نرسیده در «بازی‌ها» می‌آیند، نه اینجا."
    >
      <UnmatchedManager />
    </AdminShell>
  )
}
