import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { AdminShell } from '@/components/admin/admin-shell'
import { AdminsManager } from '@/components/admin/admins-manager'
import { requireAdminPage } from '@/lib/admin/guard'

export const metadata: Metadata = {
  title: 'ادمین‌ها | پنل مدیریت',
  description: 'ساخت دعوت، فعال‌سازی دستگاه و مدیریت دسترسی ادمین‌ها.',
}

/** Not cached: the list of administrators and their sessions changes without a deploy. */
export const dynamic = 'force-dynamic'

export default async function AdminTeamPage() {
  const principal = await requireAdminPage('owner')
  if (!principal) return notFound()

  return (
    <AdminShell
      active="admins"
      title="ادمین‌ها"
      description="هر ادمین با اثر انگشت دستگاه خودش وارد می‌شود. دعوت را با QR به او بدهید و کد ۶ رقمی را که دستگاهش نشان می‌دهد اینجا وارد کنید."
      permissions={principal.permissions}
    >
      <AdminsManager />
    </AdminShell>
  )
}
