import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { notFound } from 'next/navigation'

import { AdminShell } from '@/components/admin/admin-shell'
import { AdminClubsManager } from '@/components/admin/clubs-manager'
import { ADMIN_COOKIE, verifyAdminToken } from '@/lib/admin/session'
import { getAdminClubsData } from '@/lib/clubs/admin'
import { ClubError } from '@/lib/clubs/errors'

export const metadata: Metadata = {
  title: 'باشگاه‌ها | پنل مدیریت',
  description: 'گروه‌بندی و جدول جنگ باشگاه‌های ماه جاری و ماه‌های گذشته.',
}

export const dynamic = 'force-dynamic'

export default async function AdminClubsPage() {
  const jar = cookies()
  if (!(await verifyAdminToken(jar.get(ADMIN_COOKIE)?.value))) {
    return notFound()
  }

  let data: Awaited<ReturnType<typeof getAdminClubsData>> | null = null
  let unavailable: string | null = null
  try {
    data = await getAdminClubsData()
  } catch (error) {
    unavailable =
      error instanceof ClubError
        ? error.message
        : 'دادهٔ باشگاه‌ها و جنگ‌ها خوانده نشد.'
  }

  return (
    <AdminShell
      active="clubs"
      title="باشگاه‌ها"
      description="باشگاه‌های فعال، عضویت‌ها، گروه‌بندی جنگ ماهانه و بازی‌های ثبت‌شده."
    >
      {unavailable || !data ? (
        <div className="rounded-2xl border border-amber-700/60 bg-slate-900/60 p-6 text-sm">
          <p className="font-bold text-amber-300">دادهٔ باشگاه‌ها در دسترس نیست</p>
          <p className="mt-2 text-xs leading-6 text-slate-400">{unavailable}</p>
        </div>
      ) : (
        <AdminClubsManager initialData={data} />
      )}
    </AdminShell>
  )
}
