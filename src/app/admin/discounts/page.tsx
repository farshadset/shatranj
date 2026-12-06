import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { notFound } from 'next/navigation'
import { AdminShell } from '@/components/admin/admin-shell'
import { DiscountsManager } from '@/components/admin/discounts-manager'
import { AdminDataUnavailableError } from '@/lib/admin/data'
import { ADMIN_COOKIE, verifyAdminToken } from '@/lib/admin/session'
import { getAdminDiscountsData } from '@/lib/discounts/service'

export const metadata: Metadata = {
  title: 'تخفیف‌ها | پنل مدیریت',
  description: 'ساخت کد تخفیف عمومی و اختصاصی، ارسال به گروه‌ها و پیگیری استفاده.',
}

export const dynamic = 'force-dynamic'

export default async function AdminDiscountsPage() {
  const jar = cookies()
  if (!(await verifyAdminToken(jar.get(ADMIN_COOKIE)?.value))) {
    return notFound()
  }

  let data: Awaited<ReturnType<typeof getAdminDiscountsData>> | null = null
  let unavailable: string | null = null
  try {
    data = await getAdminDiscountsData()
  } catch (error) {
    unavailable =
      error instanceof AdminDataUnavailableError
        ? error.message
        : 'داده‌های تخفیف خوانده نشد.'
  }

  return (
    <AdminShell
      active="discounts"
      title="تخفیف‌ها"
      description="کد عمومی برای نمایش روی صفحهٔ قیمت، کد اختصاصی برای یک حساب، و ارسال کد به گروهی از کاربران."
    >
      {unavailable || !data ? (
        <div
          className="rounded-2xl border border-amber-700/60 bg-slate-900/60 p-6 text-sm"
          data-testid="admin-discounts-unavailable"
        >
          <p className="font-bold text-amber-300">داده‌های تخفیف در دسترس نیست</p>
          <p className="mt-2 text-xs leading-6 text-slate-400">{unavailable}</p>
          <p className="mt-2 text-xs leading-6 text-slate-500">
            اگر مهاجرت <code className="text-amber-300">discount_codes</code> هنوز اعمال نشده،
            اول آن را اجرا کنید.
          </p>
        </div>
      ) : (
        <DiscountsManager initialData={data} />
      )}
    </AdminShell>
  )
}
