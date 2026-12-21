import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { requireAdminPage } from '@/lib/admin/guard'
import { AdminShell } from '@/components/admin/admin-shell'
import { PlayersManager } from '@/components/admin/players-manager'
import { PlayBansManager } from '@/components/admin/play-bans-manager'

export const metadata: Metadata = {
  title: 'بازیکنان | پنل مدیریت',
  description: 'فهرست حساب‌های بازیکنان سایت.',
}

/** Not cached: what this page shows is who plays on the site right now. */
export const dynamic = 'force-dynamic'

export default async function AdminPlayersPage(
  props: {
    searchParams: Promise<{ kind?: string }>
  }
) {
  const searchParams = await props.searchParams;
  const principal = await requireAdminPage('players.view')
  if (!principal) return notFound()

  return (
    <AdminShell
      active="players"
      permissions={principal.permissions}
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
