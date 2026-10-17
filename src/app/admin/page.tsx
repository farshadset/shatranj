import type { Metadata } from 'next'
import Link from 'next/link'
import { cookies } from 'next/headers'
import { ADMIN_COOKIE, isAdminConfigured, verifyAdminToken } from '@/lib/admin/session'
import { safeNextPath } from '@/lib/admin/next-path'
import { AdminLogin } from '@/components/admin/admin-login-form'

export const metadata: Metadata = {
  title: 'ورود ادمین | Realtime Chess Arena',
  description: 'ورود مدیر سایت.',
}

/** Not cached: this page's whole content is whether *this* browser is signed in. */
export const dynamic = 'force-dynamic'

/**
 * Signing in to reach the news section.
 *
 * A server component rather than a client one that checks on mount, so that a browser
 * already holding a valid cookie is sent on instead of being shown a form it does not
 * need — and so that the cookie is read where it can actually be read, which a client
 * component cannot do for an `httpOnly` cookie at all.
 */
export default async function AdminPage({
  searchParams,
}: {
  searchParams: { next?: string }
}) {
  const jar = cookies()
  const signedIn = await verifyAdminToken(jar.get(ADMIN_COOKIE)?.value)

  const nextPath = safeNextPath(searchParams.next)

  if (signedIn) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#080D1E] px-4 text-slate-100">
        <div
          className="w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900/60 p-6 text-center"
          data-testid="admin-already-signed-in"
        >
          <h1 className="text-lg font-bold">وارد شده‌اید</h1>
          <Link
            href={nextPath}
            data-testid="admin-go-to-news"
            className="mt-4 inline-block rounded-xl bg-cyan-400 px-4 py-2 text-sm font-bold text-slate-950 transition hover:bg-cyan-300"
          >
            رفتن به اخبار
          </Link>
        </div>
      </main>
    )
  }

  if (!isAdminConfigured()) {
    // Said plainly rather than showing a form that would always fail. An unset
    // `ADMIN_PASSWORD` closes the news section to everyone, including the person running
    // the site, and the fix is one line of configuration — which is much easier to act on
    // when it is named.
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#080D1E] px-4 text-slate-100">
        <div
          className="w-full max-w-sm rounded-2xl border border-amber-700/60 bg-slate-900/60 p-6"
          data-testid="admin-not-configured"
        >
          <h1 className="text-lg font-bold">تنظیم نشده است</h1>
          <p className="mt-2 text-xs leading-6 text-slate-400">
            متغیر <code className="text-amber-300">ADMIN_PASSWORD</code> روی این سرور تنظیم نشده
            است. تا وقتی تنظیم شود، بخش اخبار برای همه بسته است.
          </p>
        </div>
      </main>
    )
  }

  return <AdminLogin nextPath={nextPath} />
}