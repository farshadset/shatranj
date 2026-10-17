import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { cookies } from 'next/headers'
import { ADMIN_COOKIE, isAdminConfigured, verifyAdminToken } from '@/lib/admin/session'
import { NewsDesk } from '@/components/news/news-desk'

export const metadata: Metadata = {
  title: 'مدیریت اخبار | Realtime Chess Arena',
  description: 'انتخاب خبرهایی که برای بازیکنان منتشر می‌شوند.',
}

/** Not cached: what this page shows is which articles are live right now. */
export const dynamic = 'force-dynamic'

/**
 * Choosing which stories readers see.
 *
 * A server component that checks the cookie itself, so an administrator is let straight
 * in and everybody else is sent to the sign-in form before any of the desk is sent to the
 * browser at all. The desk is a client component that fetches its own list, because it
 * has to re-fetch after every tick; the page's job is only to decide who may ask.
 */
export default async function AdminNewsPage() {
  const jar = cookies()
  const signedIn = await verifyAdminToken(jar.get(ADMIN_COOKIE)?.value)

  if (!signedIn) {
    // `notFound` rather than the sign-in form: the form belongs to `/admin`, which is
    // where a person goes to sign in. Rendering it here would put a second copy of it on
    // the site, and the one that is not the page whose job that is.
    return notFound()
  }

  if (!isAdminConfigured()) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#0C1226] px-4 text-slate-100">
        <div
          className="w-full max-w-sm rounded-2xl border border-amber-700/60 bg-slate-900/60 p-6"
          data-testid="admin-news-not-configured"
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
    <main className="min-h-screen bg-[#0C1226] px-4 py-8 text-slate-100" data-testid="admin-news-page">
      <div className="mx-auto w-full max-w-5xl space-y-5">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold">مدیریت اخبار</h1>
            <p className="mt-1 text-xs leading-6 text-slate-400">
              خبرهای تازه خودکار جمع و ترجمه می‌شوند. آنچه این‌جا تیک می‌خورد،
              تنها چیزی است که بازیکنان می‌بینند.
            </p>
          </div>
          <Link
            href="/admin"
            className="rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 transition hover:border-slate-500"
          >
            خروج
          </Link>
        </header>

        <NewsDesk />
      </div>
    </main>
  )
}