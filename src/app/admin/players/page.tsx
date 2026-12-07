import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { cookies } from 'next/headers'
import { ADMIN_COOKIE, verifyAdminToken } from '@/lib/admin/session'
import { AdminShell } from '@/components/admin/admin-shell'
import { PlayersManager } from '@/components/admin/players-manager'
import { PlayBansManager } from '@/components/admin/play-bans-manager'

export const metadata: Metadata = {
  title: 'بازیکنان | پنل مدیریت',
  description: 'فهرست حساب‌های بازیکنان سایت.',
}

/** Not cached: what this page shows is who plays on the site right now. */
export const dynamic = 'force-dynamic'

export default async function AdminPlayersPage({
  searchParams,
}: {
  searchParams: { kind?: string }
}) {
  const jar = cookies()
  if (!(await verifyAdminToken(jar.get(ADMIN_COOKIE)?.value))) {
    return notFound()
  }

  return (
    <AdminShell
      active="players"
      title="بازیکنان"
      description="حساب‌های ثبت‌شده و مهمان‌ها، با امتیاز و آخرین فعالیتشان."
    >
      <div className="space-y-6">
        <PlayBansManager />
        <PlayersManager initialKind={searchParams.kind} />
      </div>
    </AdminShell>
  )
}
