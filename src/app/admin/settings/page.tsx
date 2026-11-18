import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { cookies } from 'next/headers'
import { ADMIN_COOKIE, isAdminConfigured, verifyAdminToken } from '@/lib/admin/session'
import { AdminShell } from '@/components/admin/admin-shell'
import { AdminSettings } from '@/components/admin/admin-settings'

export const metadata: Metadata = {
  title: 'تنظیمات ادمین | Realtime Chess Arena',
  description: 'تغییر رمز عبور و مدیریت اثر انگشت‌های ورود.',
}

/** Not cached: this page's content is the administrator's own credentials. */
export const dynamic = 'force-dynamic'

/**
 * The account settings the panel used to lack: a new password, and passkeys that are
 * actually verified.
 *
 * The page checks the cookie itself, like the other admin pages, so a matcher change can
 * never make it public by accident.
 */
export default async function AdminSettingsPage() {
  const signedIn = await verifyAdminToken(cookies().get(ADMIN_COOKIE)?.value)
  if (!signedIn) return notFound()

  if (!isAdminConfigured()) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#0C1226] px-4 text-slate-100">
        <div
          className="w-full max-w-sm rounded-2xl border border-amber-700/60 bg-slate-900/60 p-6"
          data-testid="admin-settings-not-configured"
        >
          <h1 className="text-lg font-bold">تنظیم نشده است</h1>
          <p className="mt-2 text-xs leading-6 text-slate-400">
            متغیر <code className="text-amber-300">ADMIN_PASSWORD</code> روی این سرور تنظیم
            نشده است.
          </p>
        </div>
      </main>
    )
  }

  return (
    <AdminShell
      active="settings"
      title="تنظیمات ادمین"
      description="رمز عبور و اثر انگشت‌هایی که برای ورود به پنل استفاده می‌شوند."
    >
      <AdminSettings />
    </AdminShell>
  )
}
