import type { Metadata } from 'next'
import Link from 'next/link'
import { cookies } from 'next/headers'
import { ADMIN_COOKIE, isAdminConfigured, verifyAdminToken } from '@/lib/admin/session'
import { safeNextPath } from '@/lib/admin/next-path'
import { AdminLogin } from '@/components/admin/admin-login-form'
import { AdminShell } from '@/components/admin/admin-shell'
import { AdminDataUnavailableError, getOverview } from '@/lib/admin/data'
import { faNumber } from '@/components/admin/admin-format'

export const metadata: Metadata = {
  title: 'ورود ادمین | Realtime Chess Arena',
  description: 'ورود مدیر سایت.',
}

/** Not cached: this page's whole content is whether *this* browser is signed in. */
export const dynamic = 'force-dynamic'

/**
 * The panel's front door.
 *
 * Signed out, it is the sign-in form (or the "not configured" notice). Signed in, it is
 * the dashboard — read straight from the database on the server, because the headline
 * numbers are exactly the thing whose freshness a first render already has. A `next` on
 * the address keeps the old behaviour: it parks on the "you are in" panel and hands the
 * visitor on to where they were headed.
 */
export default async function AdminPage({
  searchParams,
}: {
  searchParams: { next?: string }
}) {
  const jar = cookies()
  const signedIn = await verifyAdminToken(jar.get(ADMIN_COOKIE)?.value)

  if (!signedIn) {
    const nextPath = safeNextPath(searchParams.next)
    if (!isAdminConfigured()) {
      // Said plainly rather than showing a form that would always fail. An unset
      // `ADMIN_PASSWORD` closes the panel to everyone, including the person running
      // the site, and the fix is one line of configuration — which is much easier to
      // act on when it is named.
      return (
        <main className="flex min-h-screen items-center justify-center bg-[#080D1E] px-4 text-slate-100">
          <div
            className="w-full max-w-sm rounded-2xl border border-amber-700/60 bg-slate-900/60 p-6"
            data-testid="admin-not-configured"
          >
            <h1 className="text-lg font-bold">تنظیم نشده است</h1>
            <p className="mt-2 text-xs leading-6 text-slate-400">
              متغیر <code className="text-amber-300">ADMIN_PASSWORD</code> روی این سرور تنظیم
              نشده است. تا وقتی تنظیم نشود، پنل مدیریت برای همه بسته است.
            </p>
          </div>
        </main>
      )
    }
    const { AdminWebAuthn } = await import('@/components/admin/admin-webauthn')
    return (
      <>
        <AdminLogin nextPath={nextPath} />
        <div className="fixed bottom-4 left-4 right-4 mx-auto max-w-sm">
          <AdminWebAuthn />
        </div>
      </>
    )
  }

  if (searchParams.next) {
    const nextPath = safeNextPath(searchParams.next)
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#080D1E] px-4 text-slate-100">
        <div
          className="w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900/60 p-6 text-center"
          data-testid="admin-already-signed-in"
        >
          <h1 className="text-lg font-bold">وارد شده‌اید</h1>
          <p className="mt-2 flex flex-wrap justify-center gap-2 text-xs">
            <Link
              href={nextPath}
              data-testid="admin-go-to-next"
              className="rounded-xl bg-cyan-400 px-4 py-2 font-bold text-slate-950 transition hover:bg-cyan-300"
            >
              ادامه
            </Link>
            <Link
              href="/admin"
              className="rounded-xl border border-slate-700 px-4 py-2 font-bold text-slate-300 transition hover:border-slate-500"
            >
              داشبورد
            </Link>
          </p>
        </div>
      </main>
    )
  }

  let overview
  try {
    overview = await getOverview()
  } catch (error) {
    const detail =
      error instanceof AdminDataUnavailableError ? error.message : 'خطای غیرمنتظرهٔ سرور.'
    return (
      <AdminShell
        active="dashboard"
        title="پنل مدیریت"
        description="نمای کلی وضعیت سایت."
      >
        <div
          className="rounded-2xl border border-amber-700/60 bg-slate-900/60 p-6 text-sm"
          data-testid="admin-overview-error"
        >
          <p className="font-bold text-amber-300">داشبورد خوانده نشد</p>
          <p className="mt-2 text-xs leading-6 text-slate-400">{detail}</p>
        </div>
      </AdminShell>
    )
  }

  return (
    <AdminShell
      active="dashboard"
      title="داشبورد"
      description="نمای کلی وضعیت سایت، خوانده‌شده همین حالا از دیتابیس."
    >
      <div className="space-y-6" data-testid="admin-dashboard">
        <section className="grid grid-cols-2 gap-3 md:grid-cols-6">
          <StatCard
            label="کاربران آنلاین"
            value={overview.onlineUsers}
            testId="admin-stat-online-users"
            href="/admin/sessions?minutes=5"
          />
          <StatCard
            label="بازی‌های فعال"
            value={overview.games.active}
            testId="admin-stat-active"
            href="/admin/games?status=active"
          />
          <StatCard
            label="در انتظار حریف"
            value={overview.games.waiting}
            testId="admin-stat-waiting"
            href="/admin/games?status=waiting"
          />
          <StatCard
            label="در حال حل پازل"
            value={overview.puzzleActive}
            testId="admin-stat-puzzle"
          />
          <StatCard
            label="گزارش‌های تقلب"
            value={overview.cheat.reports}
            testId="admin-stat-suspicious"
            href="/admin/anti-cheat"
          />
        </section>
        <div className="mt-6">
          <Link
            href="/admin/settings"
            className="block rounded-2xl border border-slate-800 bg-slate-900/60 p-4 transition hover:border-slate-600"
          >
            <h2 className="text-sm font-bold">احراز هویت بیومتریک</h2>
            <p className="mt-1 text-xs text-slate-400">
              ثبت یا حذف Face ID / اثر انگشت، و تغییر رمز ادمین — از تنظیمات
            </p>
          </Link>
        </div>

        <section className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <StatCard
            label="بازی‌های تمام‌شده (آنلاین)"
            value={
              overview.games.checkmate + overview.games.draw + overview.games.timeout
            }
            testId="admin-stat-total"
            href="/admin/games?status=finished"
          />
          <StatCard
            label="حساب‌های ثبت‌شده"
            value={overview.profiles}
            testId="admin-stat-profiles"
            href="/admin/players"
          />
          <StatCard
            label="مهمان‌های واردشده"
            value={overview.guestRatings}
            testId="admin-stat-guests"
            href="/admin/players?kind=guests"
          />
        </section>

        <section className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div
            className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4"
            data-testid="admin-stat-anticheat"
          >
            <h2 className="text-sm font-bold">ضدتقلب</h2>
            <p className="mt-2 text-xs leading-6 text-slate-400">
              سامانه:{' '}
              <span className={overview.cheat.antiCheatArmed ? 'text-emerald-300' : 'text-amber-300'}>
                {overview.cheat.antiCheatArmed === null ? 'نامشخص' : overview.cheat.antiCheatArmed ? 'مسلح' : 'خاموش'}
              </span>
            </p>
            <ul className="mt-2 space-y-1 text-xs text-slate-400">
              <li>تحلیل‌های نشان‌شده: {faNumber(overview.cheat.flaggedAnalyses)}</li>
              <li>گزارش بازیکنان: {faNumber(overview.cheat.reports)}</li>
            </ul>
            <Link
              href="/admin/anti-cheat"
              className="mt-3 inline-block rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 transition hover:border-slate-500"
            >
              دیدن جزئیات ضدتقلب
            </Link>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
            <h2 className="text-sm font-bold">اخبار</h2>
            <p className="mt-2 text-xs leading-6 text-slate-400">
              {faNumber(overview.newsDrafts)} خبر در انتظار تصمیم شماست. آنچه تیک می‌خورد تنها
              چیزی است که بازیکنان می‌بینند.
            </p>
            <Link
              href="/admin/news"
              className="mt-3 inline-block rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 transition hover:border-slate-500"
            >
              میز اخبار
            </Link>
          </div>
        </section>

        <section className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div
            className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4"
            data-testid="admin-stat-usage"
          >
            <h2 className="text-sm font-bold">ابزارهای تحلیل</h2>
            <p className="mt-2 text-xs leading-6 text-slate-400">
              دفعاتی که صفحهٔ تحلیل باز شده و دفعاتی که کلید «نمایش حرکت‌های بهتر» نتیجه ای
              برگردانده است. این دو رویداد در جای دیگری ثبت نمی‌شوند و از سیگنال مرورگر
              شمرده می‌شوند.
            </p>
            <ul className="mt-2 space-y-1 text-xs text-slate-400">
              <li data-testid="admin-stat-usage-analysis">
                {overview.usage.analysisOpen === null
                  ? '—'
                  : `باز شدن صفحهٔ تحلیل: ${faNumber(overview.usage.analysisOpen)}`}
              </li>
              <li data-testid="admin-stat-usage-key">
                {overview.usage.bestMoveKey === null
                  ? '—'
                  : `نتیجهٔ کلید: ${faNumber(overview.usage.bestMoveKey)}`}
              </li>
            </ul>
          </div>

          <div
            className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4"
            data-testid="admin-stat-time-controls"
          >
            <h2 className="text-sm font-bold">زمان‌بندی‌های محبوب</h2>
            <p className="mt-2 text-xs leading-6 text-slate-400">
              بیشترین بازی‌های انجام‌شده به تفکیک زمان‌بندی (اتاق‌های بلاتکلیف شمرده
              نمی‌شوند).
            </p>
            {overview.popularTimeControls === null ? (
              <p className="mt-2 text-xs text-slate-400">در دسترس نیست</p>
            ) : overview.popularTimeControls.length === 0 ? (
              <p className="mt-2 text-xs text-slate-400">هنوز بازی‌ای ثبت نشده است</p>
            ) : (
              <ul className="mt-2 flex flex-col gap-1 text-xs text-slate-400">
                {overview.popularTimeControls.map((control) => (
                  <li
                    key={control.label}
                    className="flex items-center justify-between gap-2"
                    data-testid="admin-stat-time-control-row"
                  >
                    <span dir="ltr" className="font-mono">
                      {control.label}
                    </span>
                    <span>{faNumber(control.games)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </AdminShell>
  )
}

function StatCard({
  label,
  value,
  testId,
  href,
}: {
  label: string
  value: number
  testId: string
  href?: string
}) {
  const body = (
    <>
      <p className="text-[11px] leading-5 text-slate-400">{label}</p>
      <p className="mt-1 text-xl font-bold">{faNumber(value)}</p>
    </>
  )
  if (href) {
    return (
      <Link
        href={href}
        data-testid={testId}
        className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 transition hover:border-cyan-500/60"
      >
        {body}
      </Link>
    )
  }
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4" data-testid={testId}>
      {body}
    </div>
  )
}
