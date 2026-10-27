import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { cookies } from 'next/headers'
import { ADMIN_COOKIE, verifyAdminToken } from '@/lib/admin/session'
import { AdminShell } from '@/components/admin/admin-shell'
import { GamesManager } from '@/components/admin/games-manager'

export const metadata: Metadata = {
  title: 'بازی‌ها | پنل مدیریت',
  description: 'فهرست بازی‌ها و ابزار نگه‌داشتن اتاق‌ها.',
}

/** Not cached: what this page shows is which games exist right now. */
export const dynamic = 'force-dynamic'

export default async function AdminGamesPage({
  searchParams,
}: {
  searchParams: { status?: string; bot?: string }
}) {
  const jar = cookies()
  if (!(await verifyAdminToken(jar.get(ADMIN_COOKIE)?.value))) {
    // `notFound` rather than the sign-in form: the form belongs to `/admin`, which is
    // where a person goes to sign in. The middleware guard normally sends them there
    // first; this check is the fallback that runs even when it does not.
    return notFound()
  }

  return (
    <AdminShell
      active="games"
      title="بازی‌ها"
      description="فهرست اتاق‌ها و بازی‌ها، با ابزار بستن بازی‌های معطل و پاک‌سازی اتاق‌های متروک."
    >
      <GamesManager initialStatus={searchParams.status} initialBot={searchParams.bot} />
    </AdminShell>
  )
}
