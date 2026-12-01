import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { notFound } from 'next/navigation'
import { AdminShell } from '@/components/admin/admin-shell'
import { AdminScale } from '@/components/admin/admin-scale'
import { AdminDataUnavailableError } from '@/lib/admin/data'
import { getScaleData } from '@/lib/admin/scale'
import { ADMIN_COOKIE, verifyAdminToken } from '@/lib/admin/session'

export const metadata: Metadata = {
  title: 'مقیاس | پنل مدیریت',
  description: 'هزینهٔ سرور، درآمد بالقوه، قیمت پلن‌ها و ظرفیت سرویس.',
}

export const dynamic = 'force-dynamic'

export default async function AdminScalePage() {
  const jar = cookies()
  if (!(await verifyAdminToken(jar.get(ADMIN_COOKIE)?.value))) {
    return notFound()
  }

  let data: Awaited<ReturnType<typeof getScaleData>> | null = null
  let unavailable: string | null = null
  try {
    data = await getScaleData()
  } catch (error) {
    unavailable =
      error instanceof AdminDataUnavailableError
        ? error.message
        : 'داده‌های مقیاس خوانده نشد.'
  }

  return (
    <AdminShell
      active="scale"
      title="مقیاس"
      description="هزینهٔ سرور، درآمد بالقوه، قیمت پلن‌ها، آستانه‌های ظرفیت و راهنمای ارتقا."
    >
      {unavailable || !data ? (
        <div
          className="rounded-2xl border border-amber-700/60 bg-slate-900/60 p-6 text-sm"
          data-testid="admin-scale-unavailable"
        >
          <p className="font-bold text-amber-300">داده‌های مقیاس در دسترس نیست</p>
          <p className="mt-2 text-xs leading-6 text-slate-400">{unavailable}</p>
          <p className="mt-2 text-xs leading-6 text-slate-500">
            اگر مهاجرت <code className="text-amber-300">scale_pricing</code> هنوز اعمال نشده،
            اول آن را اجرا کنید.
          </p>
        </div>
      ) : (
        <AdminScale data={data} />
      )}
    </AdminShell>
  )
}
