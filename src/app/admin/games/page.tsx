import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { requireAdminPage } from '@/lib/admin/guard'
import { AdminShell } from '@/components/admin/admin-shell'
import { GamesManager } from '@/components/admin/games-manager'

export const metadata: Metadata = {
  title: 'بازی‌ها | پنل مدیریت',
  description: 'فهرست بازی‌ها و ابزار نگه‌داشتن اتاق‌ها.',
}

/** Not cached: what this page shows is which games exist right now. */
export const dynamic = 'force-dynamic'

export default async function AdminGamesPage(
  props: {
    searchParams: Promise<{ status?: string; bot?: string }>
  }
) {
  const searchParams = await props.searchParams;
  const principal = await requireAdminPage('games.view')
  if (!principal) return notFound()

  return (
    <AdminShell
      active="games"
      permissions={principal.permissions}
      title="بازی‌ها"
      description="فهرست اتاق‌ها و بازی‌ها، با ابزار بستن بازی‌های معطل و پاک‌سازی اتاق‌های متروک."
    >
      <GamesManager initialStatus={searchParams.status} initialBot={searchParams.bot} />
    </AdminShell>
  )
}
