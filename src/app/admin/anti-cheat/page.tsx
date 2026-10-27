import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { cookies } from 'next/headers'
import { ADMIN_COOKIE, verifyAdminToken } from '@/lib/admin/session'
import { AdminShell } from '@/components/admin/admin-shell'
import { AntiCheatView } from '@/components/admin/anti-cheat-view'

export const metadata: Metadata = {
  title: 'ضدتقلب | پنل مدیریت',
  description: 'تحلیل قدرت بازی، گزارش‌های بازیکنان و بازیکنان نشان‌شده.',
}

/** Not cached: what this page shows is the newest analyser output. */
export const dynamic = 'force-dynamic'

export default async function AdminAntiCheatPage() {
  const jar = cookies()
  if (!(await verifyAdminToken(jar.get(ADMIN_COOKIE)?.value))) {
    return notFound()
  }

  return (
    <AdminShell
      active="anti-cheat"
      title="ضدتقلب"
      description="خوانش‌های تحلیلگر قدرت و گزارش‌های بازیکنان — فقط نمایش، بدون دکمهٔ تصمیم."
    >
      <AntiCheatView />
    </AdminShell>
  )
}
