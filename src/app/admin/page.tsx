import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowUpRight, HelpCircle, Radio } from 'lucide-react'
import { cookies } from 'next/headers'
import { ADMIN_COOKIE, isAdminConfigured, verifyAdminToken } from '@/lib/admin/session'
import { safeNextPath } from '@/lib/admin/next-path'
import { AdminLogin } from '@/components/admin/admin-login-form'
import { AdminShell } from '@/components/admin/admin-shell'
import {
  AdminDataUnavailableError,
  getOverview,
  type Overview,
} from '@/lib/admin/data'
import { faDateTime, faNumber } from '@/components/admin/admin-format'
import { ActivityBars, BarList, DonutChart } from '@/components/admin/admin-charts'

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

  const finishedOnline =
    overview.games.checkmate + overview.games.draw + overview.games.timeout
  const siteOnlineGames = Math.max(0, overview.games.total - overview.games.withBot)
  const sourceTotal = overview.games.total + overview.importedGames
  const antiCheatArmed = overview.cheat.antiCheatArmed
  const backup = backupSummary(overview.backups)

  return (
    <AdminShell
      active="dashboard"
      title="داشبورد"
      description="نمای کلی وضعیت سایت، خوانده‌شده همین حالا از دیتابیس."
    >
      <div className="space-y-5" data-testid="admin-dashboard">
        <section className="relative overflow-hidden rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-5">
          <div className="pointer-events-none absolute -left-16 -top-24 h-56 w-56 rounded-full bg-[#2F6A66]/20 blur-3xl" />
          <div className="relative flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.18em] text-[#9f9a92]">
                <Radio className="h-3 w-3 text-emerald-400" />
                نمای زنده
              </p>
              <h2 className="mt-2 text-xl font-black tracking-tight text-[#f0f0f0]">
                وضعیت امروز سایت
              </h2>
              <p className="mt-1 text-[11px] leading-5 text-[#9f9a92]">
                اعداد مستقیم از دیتابیس خوانده می‌شوند؛ هیچ‌کدام از کش نمی‌آیند.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link
                href="/admin/games?status=active"
                className="rounded-[4px] border border-[#3f3b38] bg-[#262626] px-3 py-2 text-[11px] font-bold text-[#c8c4bd] transition-colors hover:border-[#2F6A66] hover:text-[#E8E2D4]"
              >
                بازی‌های جاری
              </Link>
              <Link
                href="/admin/players"
                className="rounded-[4px] bg-[#2F6A66] px-3 py-2 text-[11px] font-bold text-[#E8E2D4] transition-colors hover:bg-[#3A7D78]"
              >
                مدیریت بازیکنان
              </Link>
            </div>
          </div>
        </section>

        <Section title="همین حالا" hint="وضعیت زنده، بدون کش">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
            <StatTile
              label="کاربران آنلاین"
              value={overview.onlineUsers}
              hint="نشست‌های ۵ دقیقهٔ اخیر"
              href="/admin/sessions?minutes=5"
              testId="admin-stat-online-users"
            />
            <StatTile
              label="بازی‌های فعال"
              value={overview.games.active}
              href="/admin/games?status=active"
              testId="admin-stat-active"
            />
            <StatTile
              label="در انتظار حریف"
              value={overview.games.waiting}
              href="/admin/games?status=waiting"
              testId="admin-stat-waiting"
            />
            <StatTile
              label="در حال حل پازل"
              value={overview.puzzleActive}
              testId="admin-stat-puzzle"
            />
            <StatTile
              label="بازی ربات فعال"
              value={overview.games.activeWithBot}
              hint="بازی‌های جاری مقابل ربات"
            />
            <StatTile
              label="تحلیل‌های در حال انجام"
              value={overview.live.analysesRunning + overview.live.analysesQueued}
              hint={
                overview.live.analysesQueued > 0
                  ? `${faNumber(overview.live.analysesRunning)} در حال اجرا · ${faNumber(overview.live.analysesQueued)} در صف`
                  : 'اجرا روی موتور سرور آروان'
              }
              info="منظور از تحلیل، بازبینی کامل یک بازی تمام‌شده است: وقتی بازیکن دکمهٔ تحلیل را می‌زند، موتور شطرنج روی سرور آروان جای هر حرکت را قبل و بعد از آن ارزیابی می‌کند تا مشخص شود کدام حرکت خوب بود و کدام اشتباه. این عدد تحلیل‌هایی است که همین لحظه در حال اجرا یا در صف اجرا هستند؛ تحلیلی که قبلاً انجام شده دوباره محاسبه نمی‌شود."
              testId="admin-stat-analyses"
            />
            <StatTile
              label="کلیدهای در حال انجام"
              value={overview.live.keysRunning}
              hint="محاسبهٔ حرکت بهتر روی سرور"
              testId="admin-stat-keys"
            />
            <StatTile
              label="کلاس‌های در حال برگزاری"
              value={overview.classrooms ? overview.classrooms.rooms : '—'}
              hint={
                overview.classrooms
                  ? `${faNumber(overview.classrooms.people)} نفر حاضر`
                  : 'خوانده نشد'
              }
              testId="admin-stat-classrooms"
            />
            <StatTile
              label="ثانیهٔ موتور امروز"
              value={overview.engineSeconds ? overview.engineSeconds.spent : '—'}
              hint={
                overview.engineSeconds
                  ? `از ${faNumber(overview.engineSeconds.budget)} ثانیه`
                  : 'خوانده نشد'
              }
              info="جمع ثانیه‌هایی که موتور شطرنج از نیمه‌شب تا حالا جستجو کرده است. سقف روزانه جلوی تمام‌شدن ناگهانی ظرفیت سرور را می‌گیرد؛ وقتی این عدد به سقف نزدیک شود، تحلیل‌های جدید تا فردا در صف می‌مانند یا انجام نمی‌شوند."
              testId="admin-stat-engine-seconds"
            />
          </div>
        </Section>

        <div className="grid gap-4 xl:grid-cols-3">
          <Panel
            className="xl:col-span-2"
            title="فعالیت هفت روز گذشته"
            hint="بازی‌های ساخته‌شده، روز به روز"
          >
            <ActivityBars
              items={overview.activityLast7Days.map((day) => ({
                label: day.label,
                value: day.games,
                title: `${day.label}: ${faNumber(day.games)} بازی`,
              }))}
            />
          </Panel>
          <Panel title="ترکیب بازی‌ها" hint="آنلاین · ربات · واردشده">
            <DonutChart
              centerValue={faNumber(sourceTotal)}
              centerLabel="کل بازی‌ها"
              segments={[
                { label: 'آنلاین در سایت', value: siteOnlineGames },
                { label: 'با ربات', value: overview.games.withBot },
                { label: 'واردشده (Third-party)', value: overview.importedGames },
              ]}
            />
            <p className="mt-4 border-t border-[#3f3b38] pt-3 text-[10px] leading-5 text-[#7f7a73]">
              وضعیت بازی‌های سایت: کیش‌ومات {faNumber(overview.games.checkmate)} ·
              مساوی {faNumber(overview.games.draw)} · وقت تمام {faNumber(overview.games.timeout)}
            </p>
          </Panel>
        </div>

        <Section title="نیازمند بررسی" hint="صف‌هایی که منتظر تصمیم شما هستند">
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            <ActionCard
              title="گزارش‌های تقلب"
              value={faNumber(overview.cheat.reports)}
              detail={`${faNumber(overview.cheat.flaggedAnalyses)} تحلیل نشان‌شده هم در انتظار است.`}
              href="/admin/anti-cheat"
              cta="دیدن جزئیات ضدتقلب"
              tone={overview.cheat.reports > 0 || overview.cheat.flaggedAnalyses > 0 ? 'attention' : 'neutral'}
              testId="admin-stat-suspicious"
            />
            <ActionCard
              title="سامانهٔ ضدتقلب"
              value={
                antiCheatArmed === null ? 'نامشخص' : antiCheatArmed ? 'مسلح' : 'خاموش'
              }
              detail={
                antiCheatArmed
                  ? 'تحلیل خودکار بازی‌ها روشن است.'
                  : 'تحلیل خودکار بازی‌ها خاموش است؛ گزارش‌ها فقط دستی بررسی می‌شوند.'
              }
              href="/admin/anti-cheat"
              cta="تنظیمات و تحلیل‌ها"
              tone={antiCheatArmed ? 'ok' : 'attention'}
              testId="admin-stat-anticheat"
            />
            <ActionCard
              title="اخبار در انتظار تأیید"
              value={faNumber(overview.newsDrafts)}
              detail="آنچه تیک می‌خورد تنها چیزی است که بازیکنان می‌بینند."
              href="/admin/news"
              cta="میز اخبار"
              tone={overview.newsDrafts > 0 ? 'attention' : 'neutral'}
            />
            <ActionCard
              title="خطاهای مرورگر (۲۴ ساعت)"
              value={
                overview.clientErrors24h === null ? '—' : faNumber(overview.clientErrors24h)
              }
              detail="خطاها، درخواست‌های ناموفق و نشانه‌های نارضایتی بازیکنان."
              href="/admin/errors"
              cta="دیدن خطاها"
              tone={(overview.clientErrors24h ?? 0) > 0 ? 'attention' : 'neutral'}
            />
            <ActionCard
              title="آخرین بکاپ"
              value={backup.value}
              detail={backup.detail}
              href="/admin/backups"
              cta="مدیریت بکاپ‌ها"
              tone={backup.tone}
            />
          </div>
        </Section>

        <div className="grid gap-4 xl:grid-cols-3">
          <Panel title="زمان‌بندی‌های محبوب" hint="بیشترین بازی‌های انجام‌شده">
            <div data-testid="admin-stat-time-controls">
              {overview.popularTimeControls === null ? (
                <p className="py-6 text-center text-xs text-[#7f7a73]">در دسترس نیست</p>
              ) : overview.popularTimeControls.length === 0 ? (
                <p className="py-6 text-center text-xs text-[#7f7a73]">
                  هنوز بازی‌ای ثبت نشده است
                </p>
              ) : (
                <div data-testid="admin-stat-time-control-list">
                  <BarList
                    emptyLabel="هنوز بازی‌ای ثبت نشده است"
                    items={overview.popularTimeControls.map((control) => ({
                      label: control.label,
                      value: control.games,
                    }))}
                  />
                </div>
              )}
            </div>
          </Panel>

          <Panel title="ابزارهای تحلیل" hint="از سیگنال مرورگر شمرده می‌شود">
            <div className="grid grid-cols-2 gap-2" data-testid="admin-stat-usage">
              <div className="rounded-[4px] border border-[#3f3b38] bg-[#242424] px-3 py-3">
                <p className="text-[10px] leading-4 text-[#9f9a92]">باز شدن صفحهٔ تحلیل</p>
                <p
                  className="mt-2 text-2xl font-black tabular-nums text-[#f0f0f0]"
                  data-testid="admin-stat-usage-analysis"
                >
                  {overview.usage.analysisOpen === null
                    ? '—'
                    : faNumber(overview.usage.analysisOpen)}
                </p>
              </div>
              <div className="rounded-[4px] border border-[#3f3b38] bg-[#242424] px-3 py-3">
                <p className="text-[10px] leading-4 text-[#9f9a92]">نتیجهٔ کلید حرکت بهتر</p>
                <p
                  className="mt-2 text-2xl font-black tabular-nums text-[#f0f0f0]"
                  data-testid="admin-stat-usage-key"
                >
                  {overview.usage.bestMoveKey === null
                    ? '—'
                    : faNumber(overview.usage.bestMoveKey)}
                </p>
              </div>
            </div>
            <p className="mt-3 text-[10px] leading-5 text-[#7f7a73]">
              دفعاتی که صفحهٔ تحلیل باز شده و دفعاتی که کلید «نمایش حرکت‌های بهتر» نتیجه‌ای
              برگردانده است.
            </p>
          </Panel>

          <Panel title="میان‌برهای مدیریت" hint="بخش‌هایی که بیشتر لازم می‌شوند">
            <div className="space-y-1.5">
              {[
                { href: '/admin/anti-cheat', label: 'ضدتقلب و گزارش‌ها' },
                { href: '/admin/news', label: 'میز اخبار' },
                { href: '/admin/backups', label: 'بکاپ و بازیابی' },
                { href: '/admin/settings', label: 'تنظیمات و امنیت' },
              ].map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="group flex items-center justify-between gap-3 rounded-[4px] border border-transparent px-2.5 py-2 text-[11px] font-bold text-[#b9b5ae] transition-colors hover:border-[#3f3b38] hover:bg-[#242424] hover:text-[#E8E2D4]"
                >
                  <span>{item.label}</span>
                  <ArrowUpRight className="h-3.5 w-3.5 text-[#6f6a63] transition-colors group-hover:text-[#2F6A66]" />
                </Link>
              ))}
            </div>
          </Panel>
        </div>

        <Section title="آمار کلی">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatTile
              label="کل بازی‌ها"
              value={overview.games.total}
              hint="همهٔ وضعیت‌ها"
              href="/admin/games"
            />
            <StatTile
              label="بازی‌های تمام‌شده (آنلاین)"
              value={finishedOnline}
              href="/admin/games?status=finished"
              testId="admin-stat-total"
            />
            <StatTile
              label="حساب‌های ثبت‌شده"
              value={overview.profiles}
              href="/admin/players"
              testId="admin-stat-profiles"
            />
            <StatTile
              label="مهمان‌های واردشده"
              value={overview.guestRatings}
              href="/admin/players?kind=guests"
              testId="admin-stat-guests"
            />
          </div>
        </Section>

        <Section title="تنظیمات">
          <Link
            href="/admin/settings"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-4 transition-colors hover:border-[#2F6A66]"
          >
            <div className="min-w-0">
              <h3 className="text-sm font-black text-[#f0f0f0]">احراز هویت بیومتریک</h3>
              <p className="mt-1 text-[11px] leading-5 text-[#9f9a92]">
                ثبت یا حذف Face ID / اثر انگشت، و تغییر رمز ادمین.
              </p>
            </div>
            <span className="flex items-center gap-1 text-[11px] font-bold text-[#7fb8b2]">
              باز کردن تنظیمات
              <ArrowUpRight className="h-3.5 w-3.5" />
            </span>
          </Link>
        </Section>
      </div>
    </AdminShell>
  )
}

function Section({
  title,
  hint,
  children,
}: {
  title: string
  hint?: string
  children: React.ReactNode
}) {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="flex items-center gap-2 text-[13px] font-black text-[#f0f0f0]">
          <span className="h-3 w-0.5 rounded-full bg-[#2F6A66]" />
          {title}
        </h2>
        {hint ? <p className="text-[10px] font-medium text-[#7f7a73]">{hint}</p> : null}
      </div>
      {children}
    </section>
  )
}

function Panel({
  title,
  hint,
  children,
  className = '',
}: {
  title: string
  hint?: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <section
      className={`rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-4 ${className}`}
    >
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-[13px] font-black text-[#f0f0f0]">{title}</h2>
        {hint ? <p className="text-[10px] font-medium text-[#7f7a73]">{hint}</p> : null}
      </div>
      {children}
    </section>
  )
}

const TILE =
  'group relative overflow-hidden rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-4 transition-colors hover:border-[#2F6A66]'

function StatTile({
  label,
  value,
  hint,
  href,
  testId,
  info,
}: {
  label: string
  value: number | string
  hint?: string
  href?: string
  testId?: string
  /** A longer explanation, opened by clicking the question mark. */
  info?: string
}) {
  const header = (
    <div className="flex items-start justify-between gap-2">
      <p className="text-[11px] leading-5 text-[#9f9a92]">{label}</p>
      {info ? (
        <HelpCircle className="h-3.5 w-3.5 shrink-0 text-[#6f6a63]" aria-hidden />
      ) : null}
    </div>
  )
  const body = (
    <>
      <span className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-l from-transparent via-[#2F6A66]/70 to-transparent opacity-0 transition-opacity group-hover:opacity-100" />
      {info ? (
        // Native details/summary rather than a hover tooltip: it works with a click
        // on a phone, and the explanation is laid out inside the tile instead of
        // floating over it (the tile clips its overflow).
        <details className="group/info">
          <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
            {header}
          </summary>
          <p className="mt-2 rounded-[4px] border border-[#3f3b38] bg-[#242424] p-2 text-[10px] leading-5 text-[#b9b5ae]">
            {info}
          </p>
        </details>
      ) : (
        header
      )}
      <p className="mt-1 text-2xl font-black tabular-nums tracking-tight text-[#f0f0f0]">
        {typeof value === 'number' ? faNumber(value) : value}
      </p>
      {hint ? <p className="mt-1 text-[10px] leading-4 text-[#6f6a63]">{hint}</p> : null}
    </>
  )
  if (href) {
    return (
      <Link href={href} data-testid={testId} className={`${TILE} block`}>
        {body}
      </Link>
    )
  }
  return (
    <div data-testid={testId} className={TILE}>
      {body}
    </div>
  )
}

type ActionTone = 'neutral' | 'attention' | 'ok'

const TONE_CLASSES: Record<ActionTone, string> = {
  neutral: 'border-[#3f3b38]',
  attention: 'border-[#7a623b]',
  ok: 'border-[#2F6A66]',
}

function ActionCard({
  title,
  value,
  detail,
  href,
  cta,
  tone = 'neutral',
  testId,
}: {
  title: string
  value?: string
  detail: string
  href: string
  cta: string
  tone?: ActionTone
  testId?: string
}) {
  return (
    <div
      data-testid={testId}
      className={`flex flex-col rounded-[4px] border bg-[#1e1e1e] p-4 ${TONE_CLASSES[tone]}`}
    >
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-xs font-black text-[#c8c4bd]">{title}</h3>
        {value !== undefined ? (
          <span className="shrink-0 rounded-full border border-[#3f3b38] bg-[#262626] px-2 py-0.5 text-[10px] font-black text-[#E8E2D4]">
            {value}
          </span>
        ) : null}
      </div>
      <p className="mt-1.5 text-[11px] leading-5 text-[#9f9a92]">{detail}</p>
      <Link
        href={href}
        className="mt-auto flex items-center gap-1 pt-3 text-[11px] font-bold text-[#7fb8b2] transition-colors hover:text-[#A8D5D0]"
      >
        {cta}
        <ArrowUpRight className="h-3 w-3" />
      </Link>
    </div>
  )
}

const BACKUP_STATUS_LABELS: Record<string, string> = {
  requested: 'در صف',
  running: 'در حال اجرا',
  succeeded: 'موفق',
  failed: 'ناموفق',
}

function backupSummary(backups: Overview['backups']): {
  value: string
  detail: string
  tone: ActionTone
} {
  if (!backups.readable) {
    return {
      value: '—',
      detail: 'وضعیت بکاپ خوانده نشد؛ احتمالاً مهاجرت backup_runs هنوز اعمال نشده است.',
      tone: 'attention',
    }
  }
  const latest = backups.latest
  if (!latest) {
    return { value: 'ثبت نشده', detail: 'هنوز بکاپی ثبت نشده است.', tone: 'neutral' }
  }
  const kind = latest.kind === 'backup' ? 'بکاپ' : 'تست ریستور'
  const status = BACKUP_STATUS_LABELS[latest.status] ?? latest.status
  const when = faDateTime(latest.requestedAt)
  return {
    value: status,
    detail: `${kind} · ${when}${latest.error ? ` · ${latest.error}` : ''}`,
    tone: latest.status === 'failed' ? 'attention' : latest.status === 'succeeded' ? 'ok' : 'neutral',
  }
}
