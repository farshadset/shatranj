import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { requireAdminPage } from '@/lib/admin/guard'
import { AdminShell } from '@/components/admin/admin-shell'
import { SessionsManager } from '@/components/admin/sessions-manager'

export const metadata: Metadata = {
  title: 'آنلاین‌ها | پنل مدیریت',
  description: 'نشست‌های اخیر بازیکنان، از جدول game_sessions.',
}

/** Not cached: what this page shows is who was around in the last while. */
export const dynamic = 'force-dynamic'

export default async function AdminSessionsPage(
  props: {
    searchParams: Promise<{ minutes?: string }>
  }
) {
  const searchParams = await props.searchParams;
  const principal = await requireAdminPage('sessions.view')
  if (!principal) return notFound()

  return (
    <AdminShell
      active="sessions"
      permissions={principal.permissions}
      title="آنلاین‌ها"
      description="هر ردیف یک صندلی نشسته در یک اتاق است — آمدن به چند اتاق، چند ردیف می‌گذارد."
    >
      <SessionsManager initialMinutes={searchParams.minutes} />
    </AdminShell>
  )
}
