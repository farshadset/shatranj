import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { requireAdminPage } from '@/lib/admin/guard'
import { AdminShell } from '@/components/admin/admin-shell'
import { AntiCheatView } from '@/components/admin/anti-cheat-view'
import { AuditDesk } from '@/components/admin/audit-desk'
import { LaptopWorkerDesk } from '@/components/admin/laptop-worker-desk'
import { hasPermission } from '@/lib/admin/permissions'

export const metadata: Metadata = {
  title: 'ضدتقلب | پنل مدیریت',
  description: 'تحلیل قدرت بازی، گزارش‌های بازیکنان و بازیکنان نشان‌شده.',
}

/** Not cached: what this page shows is the newest analyser output. */
export const dynamic = 'force-dynamic'

export default async function AdminAntiCheatPage() {
  const principal = await requireAdminPage('anti-cheat.view')
  if (!principal) return notFound()

  return (
    <AdminShell
      active="anti-cheat"
      permissions={principal.permissions}
      title="ضدتقلب"
      description="خوانش‌های تحلیلگر قدرت و گزارش‌های بازیکنان — فقط نمایش، بدون دکمهٔ تصمیم."
    >
      <div className="space-y-10">
        <AntiCheatView />
        <LaptopWorkerDesk canManage={hasPermission(principal.permissions, 'anti-cheat.manage')} />
        <AuditDesk canManage={hasPermission(principal.permissions, 'anti-cheat.manage')} />
      </div>
    </AdminShell>
  )
}
