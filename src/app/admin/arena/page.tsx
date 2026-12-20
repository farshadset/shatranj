import type { Metadata } from 'next'
import { notFound } from 'next/navigation'

import { AdminArenaManager } from '@/components/admin/arena-manager'
import { AdminShell } from '@/components/admin/admin-shell'
import { getAdminArenaData } from '@/lib/arena/admin'
import { ArenaError } from '@/lib/arena/errors'
import { requireAdminPage } from '@/lib/admin/guard'

export const metadata: Metadata = {
  title: 'آرنا | پنل مدیریت',
  description: 'ساخت، ویرایش، انتشار و لغو آرناهای شطرنج.',
}

export const dynamic = 'force-dynamic'

export default async function AdminArenaPage() {
  const principal = await requireAdminPage('arena.view')
  if (!principal) return notFound()

  let data: Awaited<ReturnType<typeof getAdminArenaData>> | null = null
  let unavailable: string | null = null
  try {
    data = await getAdminArenaData()
  } catch (error) {
    unavailable =
      error instanceof ArenaError
        ? error.message
        : 'داده‌های آرنا خوانده نشد.'
  }

  return (
    <AdminShell
      active="arena"
      permissions={principal.permissions}
      title="آرنا"
      description="ساخت و مدیریت رقابت‌های آرنا، بازهٔ ریتینگ، زمان برگزاری و انتشار."
    >
      {unavailable || !data ? (
        <div className="rounded-2xl border border-amber-700/60 bg-slate-900/60 p-6 text-sm">
          <p className="font-bold text-amber-300">داده‌های آرنا در دسترس نیست</p>
          <p className="mt-2 text-xs leading-6 text-slate-400">{unavailable}</p>
        </div>
      ) : (
        <AdminArenaManager initialData={data} />
      )}
    </AdminShell>
  )
}
