import type { Metadata } from 'next'
import Link from 'next/link'
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bot,
  Clock,
  Cpu,
  DatabaseBackup,
  Flag,
  GraduationCap,
  HelpCircle,
  KeyRound,
  Newspaper,
  Puzzle,
  Radio,
  Settings,
  ShieldCheck,
  Swords,
  Users,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { redirect } from 'next/navigation'
import { isAdminConfigured } from '@/lib/admin/session'
import { getAdminPrincipal } from '@/lib/admin/guard'
import { landingPath } from '@/lib/admin/permissions'
import { safeNextPath } from '@/lib/admin/next-path'
import { AdminLogin } from '@/components/admin/admin-login-form'
import { AdminShell } from '@/components/admin/admin-shell'
import {
  AdminDataUnavailableError,
  getOverview,
  type Overview,
} from '@/lib/admin/data'
import { faDateTime, faNumber } from '@/components/admin/admin-format'
import {
  BarList,
  DonutChart,
  RadialGauge,
  StackedBar,
  TrendAreaChart,
} from '@/components/admin/admin-charts'
import { AudienceChart } from '@/components/admin/audience-chart'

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
  const principal = await getAdminPrincipal()

  if (principal && !principal.owner) {
    // The dashboard is the owner's overview; a team member is sent to the first section
    // their own permissions open rather than shown a page built from numbers they may
    // not be allowed to read.
    redirect(landingPath(principal.permissions) ?? '/admin/join')
  }

  if (!principal) {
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
        permissions={principal.permissions}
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

  const weekTotal = overview.activityLast7Days.reduce((sum, day) => sum + day.games, 0)
  const weekAverage = Math.round(weekTotal / Math.max(1, overview.activityLast7Days.length))
  const bestDay = overview.activityLast7Days.reduce(
    (best, day) => (day.games > best.games ? day : best),
    { label: '—', games: 0 },
  )
  const reviewQueue =
    overview.newsDrafts + overview.cheat.reports + overview.cheat.flaggedAnalyses

  return (
    <AdminShell
      active="dashboard"
      title="داشبورد"
      description="نمای کلی وضعیت سایت، خوانده‌شده همین حالا از دیتابیس."
      permissions={principal.permissions}
    >
      <div className="space-y-6" data-testid="admin-dashboard">
        <section className="relative overflow-hidden rounded-[6px] border border-[#3f3b38] bg-[#1e1e1e] p-5 sm:p-6">
          <div className="pointer-events-none absolute -left-20 -top-28 h-64 w-64 rounded-full bg-[#2F6A66]/25 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-32 right-1/4 h-56 w-56 rounded-full bg-[#749bbf]/10 blur-3xl" />
          <div className="relative flex flex-wrap items-start justify-between gap-5">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.18em] text-[#9f9a92]">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
                </span>
                نمای زنده
              </p>
              <h2 className="mt-2 text-2xl font-black tracking-tight text-[#f0f0f0]">
                وضعیت امروز سایت
              </h2>
              <p className="mt-1 text-[11px] leading-5 text-[#9f9a92]">
                اعداد مستقیم از دیتابیس خوانده می‌شوند؛ هیچ‌کدام از کش نمی‌آیند.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <HeroPill
                  icon={Activity}
                  label="آنلاین"
                  value={faNumber(overview.onlineUsers)}
                  tone="emerald"
                />
                <HeroPill
                  icon={Swords}
                  label="بازی فعال"
                  value={faNumber(overview.games.active)}
                  tone="teal"
                />
                <HeroPill
                  icon={Clock}
                  label="منتظر حریف"
                  value={faNumber(overview.games.waiting)}
                  tone="blue"
                />
                <HeroPill
                  icon={AlertTriangle}
                  label="در صف بررسی"
                  value={faNumber(reviewQueue)}
                  tone={reviewQueue > 0 ? 'amber' : 'slate'}
                />
              </div>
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
              icon={Activity}
              accent="emerald"
              testId="admin-stat-online-users"
            />
            <StatTile
              label="بازی‌های فعال"
              value={overview.games.active}
              href="/admin/games?status=active"
              icon={Swords}
              accent="teal"
              testId="admin-stat-active"
            />
            <StatTile
              label="در انتظار حریف"
              value={overview.games.waiting}
              href="/admin/games?status=waiting"
              icon={Clock}
              accent="blue"
              testId="admin-stat-waiting"
            />
            <StatTile
              label="در حال حل پازل"
              value={overview.puzzleActive}
              icon={Puzzle}
              accent="amber"
              testId="admin-stat-puzzle"
            />
            <StatTile
              label="بازی ربات فعال"
              value={overview.games.activeWithBot}
              hint="بازی‌های جاری مقابل ربات"
              icon={Bot}
              accent="violet"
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
              icon={Cpu}
              accent="teal"
              testId="admin-stat-analyses"
            />
            <StatTile
              label="کلیدهای در حال انجام"
              value={overview.live.keysRunning}
              hint="محاسبهٔ حرکت بهتر روی سرور"
              icon={KeyRound}
              accent="amber"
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
              icon={GraduationCap}
              accent="violet"
              testId="admin-stat-classrooms"
            />
          </div>
        </Section>

        <div className="grid gap-4 xl:grid-cols-3">
          <Panel
            className="xl:col-span-3"
            title="مخاطبان سایت"
            hint="آنلاین · ثبت‌نام · خرید اکانت، در هر بازه"
          >
            <div className="mb-4 flex flex-wrap gap-2">
              <SummaryChip
                label="آنلاین الان"
                value={faNumber(overview.onlineUsers)}
                tone="teal"
              />
              <SummaryChip label="اکانت‌های پولی" value={faNumber(overview.paidProfiles)} />
              <SummaryChip label="کل حساب‌ها" value={faNumber(overview.profiles)} />
            </div>
            <AudienceChart ranges={overview.audience} series={overview.audienceSeries} />
            <p className="mt-3 text-[10px] leading-5 text-[#7f7a73]">
              آنلاین، مرورگرهای یکتایی است که در نشست‌های بازی دیده شده‌اند؛ عدد بالای هر
              ستون برای کل بازه دقیق است و خط نمودار بر اساس آخرین فعالیت هر نشست در هر
              بازهٔ زمانی کشیده می‌شود. خرید اکانت از تاریخ ثبت خرید یا ارتقای پلن شمرده
              می‌شود.
            </p>
          </Panel>
          <Panel
            className="xl:col-span-2"
            title="روند بازی‌ها"
            hint="هفت روز گذشته، روز به روز"
          >
            <div className="mb-4 flex flex-wrap gap-2">
              <SummaryChip label="مجموع هفته" value={faNumber(weekTotal)} />
              <SummaryChip label="میانگین روزانه" value={faNumber(weekAverage)} />
              <SummaryChip
                label={`اوج · ${bestDay.label}`}
                value={faNumber(bestDay.games)}
                tone="teal"
              />
            </div>
            <TrendAreaChart
              items={overview.activityLast7Days.map((day) => ({
                label: day.label,
                value: day.games,
                title: `${day.label}: ${faNumber(day.games)} بازی`,
              }))}
            />
            {weekTotal === 0 ? (
              <p className="mt-2 text-center text-[10px] text-[#7f7a73]">
                این هفته هنوز بازی‌ای ساخته نشده؛ نمودار با اولین بازی پر می‌شود.
              </p>
            ) : null}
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
            <div className="mt-4 border-t border-[#3f3b38] pt-4">
              <p className="mb-2.5 text-[10px] font-bold text-[#9f9a92]">
                نتیجهٔ بازی‌های تمام‌شدهٔ سایت
              </p>
              <StackedBar
                emptyLabel="هنوز بازی تمام‌شده‌ای ثبت نشده است"
                segments={[
                  { label: 'کیش‌ومات', value: overview.games.checkmate },
                  { label: 'مساوی', value: overview.games.draw },
                  { label: 'وقت تمام', value: overview.games.timeout },
                ]}
              />
            </div>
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
              icon={Flag}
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
              icon={ShieldCheck}
              testId="admin-stat-anticheat"
            />
            <ActionCard
              title="اخبار در انتظار تأیید"
              value={faNumber(overview.newsDrafts)}
              detail="آنچه تیک می‌خورد تنها چیزی است که بازیکنان می‌بینند."
              href="/admin/news"
              cta="میز اخبار"
              tone={overview.newsDrafts > 0 ? 'attention' : 'neutral'}
              icon={Newspaper}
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
              icon={AlertTriangle}
            />
            <ActionCard
              title="آخرین بکاپ"
              value={backup.value}
              detail={backup.detail}
              href="/admin/backups"
              cta="مدیریت بکاپ‌ها"
              tone={backup.tone}
              icon={DatabaseBackup}
            />
          </div>
        </Section>

        <div className="grid gap-4 xl:grid-cols-3">
          <Panel
            title="ظرفیت موتور امروز"
            hint="جستجوی موتور روی سرور آروان"
          >
            <div data-testid="admin-stat-engine-seconds">
              {overview.engineSeconds ? (
                <RadialGauge
                  value={overview.engineSeconds.spent}
                  max={overview.engineSeconds.budget}
                  centerValue={faNumber(overview.engineSeconds.spent)}
                  centerLabel="ثانیهٔ مصرف‌شده"
                  caption={`از ${faNumber(overview.engineSeconds.budget)} ثانیهٔ مجاز امروز. وقتی به سقف نزدیک شود، تحلیل‌های جدید صف می‌مانند.`}
                />
              ) : (
                <p className="py-10 text-center text-xs text-[#7f7a73]">خوانده نشد</p>
              )}
            </div>
          </Panel>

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
              <UsageTile
                label="باز شدن صفحهٔ تحلیل"
                value={overview.usage.analysisOpen}
                icon={Activity}
                testId="admin-stat-usage-analysis"
              />
              <UsageTile
                label="نتیجهٔ کلید حرکت بهتر"
                value={overview.usage.bestMoveKey}
                icon={KeyRound}
                testId="admin-stat-usage-key"
              />
            </div>
            <p className="mt-3 text-[10px] leading-5 text-[#7f7a73]">
              دفعاتی که صفحهٔ تحلیل باز شده و دفعاتی که کلید «نمایش حرکت‌های بهتر» نتیجه‌ای
              برگردانده است.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-1.5 border-t border-[#3f3b38] pt-3">
              {[
                { href: '/admin/anti-cheat', label: 'ضدتقلب', icon: ShieldCheck },
                { href: '/admin/news', label: 'میز اخبار', icon: Newspaper },
                { href: '/admin/backups', label: 'بکاپ', icon: DatabaseBackup },
                { href: '/admin/settings', label: 'تنظیمات', icon: Settings },
              ].map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="group flex items-center gap-1.5 rounded-[4px] border border-transparent px-2 py-1.5 text-[10px] font-bold text-[#b9b5ae] transition-colors hover:border-[#3f3b38] hover:bg-[#242424] hover:text-[#E8E2D4]"
                >
                  <item.icon className="h-3 w-3 text-[#6f6a63] transition-colors group-hover:text-[#2F6A66]" />
                  {item.label}
                </Link>
              ))}
            </div>
          </Panel>
        </div>

        <Section title="آمار کلی" hint="از ابتدا تا حالا">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatTile
              label="کل بازی‌ها"
              value={overview.games.total}
              hint="همهٔ وضعیت‌ها"
              href="/admin/games"
              icon={Swords}
              accent="teal"
            />
            <StatTile
              label="بازی‌های تمام‌شده (آنلاین)"
              value={finishedOnline}
              href="/admin/games?status=finished"
              icon={Flag}
              accent="emerald"
              testId="admin-stat-total"
            />
            <StatTile
              label="حساب‌های ثبت‌شده"
              value={overview.profiles}
              href="/admin/players"
              icon={Users}
              accent="blue"
              testId="admin-stat-profiles"
            />
            <StatTile
              label="مهمان‌های واردشده"
              value={overview.guestRatings}
              href="/admin/players?kind=guests"
              icon={Radio}
              accent="violet"
              testId="admin-stat-guests"
            />
          </div>
        </Section>

        <Section title="تنظیمات">
          <Link
            href="/admin/settings"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-4 transition-colors hover:border-[#2F6A66]"
          >
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[4px] border border-[#3f3b38] bg-[#262626] text-[#7fb8b2]">
                <Settings className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-black text-[#f0f0f0]">احراز هویت بیومتریک</h3>
                <p className="mt-1 text-[11px] leading-5 text-[#9f9a92]">
                  ثبت یا حذف Face ID / اثر انگشت، و تغییر رمز ادمین.
                </p>
              </div>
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

function SummaryChip({
  label,
  value,
  tone = 'neutral',
}: {
  label: string
  value: string
  tone?: 'neutral' | 'teal'
}) {
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-[10px] ${
        tone === 'teal'
          ? 'border-[#2F6A66]/50 bg-[#2F6A66]/10'
          : 'border-[#3f3b38] bg-[#242424]'
      }`}
    >
      <span className="text-[#9f9a92]">{label}</span>
      <span className="font-black tabular-nums text-[#f0f0f0]">{value}</span>
    </span>
  )
}

const HERO_PILL_TONES = {
  emerald: 'border-emerald-800/60 bg-emerald-950/30 text-emerald-300',
  teal: 'border-[#2F6A66]/60 bg-[#2F6A66]/10 text-[#a8d5d0]',
  blue: 'border-[#749bbf]/40 bg-[#749bbf]/10 text-[#a8c6e2]',
  amber: 'border-[#c9a86a]/40 bg-[#c9a86a]/10 text-[#e0c690]',
  violet: 'border-[#8a7ab4]/40 bg-[#8a7ab4]/10 text-[#c3b8e2]',
  slate: 'border-[#3f3b38] bg-[#242424] text-[#b9b5ae]',
} as const

function HeroPill({
  icon: Icon,
  label,
  value,
  tone,
}: {
  icon: LucideIcon
  label: string
  value: string
  tone: keyof typeof HERO_PILL_TONES
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold ${HERO_PILL_TONES[tone]}`}
    >
      <Icon className="h-3 w-3" />
      <span className="opacity-80">{label}</span>
      <span className="tabular-nums">{value}</span>
    </span>
  )
}

const TILE =
  'group relative overflow-hidden rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-4 transition-colors hover:border-[#2F6A66]'

const ACCENTS = {
  teal: {
    chip: 'border-[#2F6A66]/40 bg-[#2F6A66]/10 text-[#7fb8b2]',
    line: 'via-[#2F6A66]/70',
  },
  emerald: {
    chip: 'border-emerald-800/50 bg-emerald-950/40 text-emerald-300',
    line: 'via-emerald-500/60',
  },
  blue: {
    chip: 'border-[#749bbf]/40 bg-[#749bbf]/10 text-[#a8c6e2]',
    line: 'via-[#749bbf]/70',
  },
  amber: {
    chip: 'border-[#c9a86a]/40 bg-[#c9a86a]/10 text-[#e0c690]',
    line: 'via-[#c9a86a]/70',
  },
  violet: {
    chip: 'border-[#8a7ab4]/40 bg-[#8a7ab4]/10 text-[#c3b8e2]',
    line: 'via-[#8a7ab4]/70',
  },
} as const

function StatTile({
  label,
  value,
  hint,
  href,
  testId,
  info,
  icon: Icon,
  accent = 'teal',
}: {
  label: string
  value: number | string
  hint?: string
  href?: string
  testId?: string
  /** A longer explanation, opened by clicking the question mark. */
  info?: string
  icon?: LucideIcon
  accent?: keyof typeof ACCENTS
}) {
  const tones = ACCENTS[accent]
  const header = (
    <div className="flex items-start justify-between gap-2">
      <p className="flex min-w-0 items-center gap-1 text-[11px] leading-5 text-[#9f9a92]">
        <span className="truncate">{label}</span>
        {info ? (
          <HelpCircle className="h-3 w-3 shrink-0 text-[#6f6a63]" aria-hidden />
        ) : null}
      </p>
      {Icon ? (
        <span
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-[4px] border ${tones.chip}`}
        >
          <Icon className="h-3.5 w-3.5" />
        </span>
      ) : null}
    </div>
  )
  const body = (
    <>
      <span
        className={`pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-l from-transparent to-transparent ${tones.line} opacity-40 transition-opacity group-hover:opacity-100`}
      />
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
      <p className="mt-2 text-[26px] font-black leading-none tabular-nums tracking-tight text-[#f0f0f0]">
        {typeof value === 'number' ? faNumber(value) : value}
      </p>
      {hint ? <p className="mt-1.5 text-[10px] leading-4 text-[#6f6a63]">{hint}</p> : null}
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

function UsageTile({
  label,
  value,
  icon: Icon,
  testId,
}: {
  label: string
  value: number | null
  icon: LucideIcon
  testId: string
}) {
  return (
    <div className="rounded-[4px] border border-[#3f3b38] bg-[#242424] px-3 py-3">
      <p className="flex items-center gap-1 text-[10px] leading-4 text-[#9f9a92]">
        <Icon className="h-3 w-3 text-[#6f6a63]" />
        {label}
      </p>
      <p
        className="mt-2 text-2xl font-black tabular-nums text-[#f0f0f0]"
        data-testid={testId}
      >
        {value === null ? '—' : faNumber(value)}
      </p>
    </div>
  )
}

type ActionTone = 'neutral' | 'attention' | 'ok'

const TONE_CLASSES: Record<ActionTone, string> = {
  neutral: 'border-[#3f3b38]',
  attention: 'border-[#7a623b]',
  ok: 'border-[#2F6A66]',
}

const ACTION_ICON_TONES: Record<ActionTone, string> = {
  neutral: 'border-[#3f3b38] bg-[#262626] text-[#9f9a92]',
  attention: 'border-[#7a623b]/70 bg-[#7a623b]/15 text-[#e0c690]',
  ok: 'border-[#2F6A66]/60 bg-[#2F6A66]/10 text-[#7fb8b2]',
}

function ActionCard({
  title,
  value,
  detail,
  href,
  cta,
  tone = 'neutral',
  icon: Icon,
  testId,
}: {
  title: string
  value?: string
  detail: string
  href: string
  cta: string
  tone?: ActionTone
  icon: LucideIcon
  testId?: string
}) {
  return (
    <div
      data-testid={testId}
      className={`flex flex-col rounded-[4px] border bg-[#1e1e1e] p-4 ${TONE_CLASSES[tone]}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] border ${ACTION_ICON_TONES[tone]}`}
          >
            <Icon className="h-4 w-4" />
          </span>
          <h3 className="text-xs font-black text-[#c8c4bd]">{title}</h3>
        </div>
        {value !== undefined ? (
          <span className="shrink-0 rounded-full border border-[#3f3b38] bg-[#262626] px-2 py-0.5 text-[10px] font-black text-[#E8E2D4]">
            {value}
          </span>
        ) : null}
      </div>
      <p className="mt-2 text-[11px] leading-5 text-[#9f9a92]">{detail}</p>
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
