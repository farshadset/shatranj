import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { requireAdminPage } from '@/lib/admin/guard'
import { AdminShell } from '@/components/admin/admin-shell'
import { faNumber } from '@/components/admin/admin-format'
import { entitlementsFor } from '@/lib/plans/entitlements'
import {
  maxServerAnalysisPlies,
  measuredSecondsPerPly,
  oneStepBelow,
  REVIEW_BUDGET_SECONDS,
  REVIEW_DEPTHS,
} from '@/lib/chess/review-depth'
import { MAX_GAME_PLIES } from '@/lib/chess/outcome'
import {
  ENGINE_DAILY_BUDGET_SECONDS,
  ENGINE_FREE_DAILY_BUDGET_SECONDS,
} from '@/lib/chess/analysis/engine-budget'
import { DEFAULT_MULTIPV_WIDTH, DEFAULT_ENGINE_DEPTH } from '@/lib/chess/anti-cheat/replay-core'
import { EXPECTED_POINT_BANDS } from '@/lib/chess/anti-cheat/classes'

export const metadata: Metadata = {
  title: 'قوانین سرور | پنل مدیریت',
  description: 'سازوکار سایت: بازی، موتور تحلیل، عمق، قضاوت حرکت، ریتینگ، ضدتقلب و سهمیه‌ها.',
}

/** The ceilings come from the running process's environment, so never cache it. */
export const dynamic = 'force-dynamic'

const PLANS = ['free', 'bronze', 'silver', 'gold'] as const

const CLASS_LABELS: Record<string, string> = {
  brilliant: 'درخشان',
  great: 'عالی',
  best: 'بهترین',
  excellent: 'خیلی خوب',
  good: 'خوب',
  book: 'کتاب',
  inaccuracy: 'نادقیق',
  mistake: 'اشتباه',
  blunder: 'خطای فاحش',
  miss: 'از دست دادن',
}

const CELL = 'px-2.5 py-2 text-[11px] text-[#c8c4bd]'
const HEAD = 'px-2.5 py-2 text-[10px] font-bold text-[#7f7a73]'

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
    <section className="rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-4">
      <h2 className="text-[13px] font-black text-[#f0f0f0]">{title}</h2>
      {hint ? <p className="mt-1 text-[10px] leading-5 text-[#7f7a73]">{hint}</p> : null}
      <div className="mt-3">{children}</div>
    </section>
  )
}

function Table({ children, minWidth = 760 }: { children: React.ReactNode; minWidth?: number }) {
  return (
    <div className="overflow-x-auto">
      <table
        className="w-full border-collapse text-right"
        style={{ minWidth: `${minWidth}px` }}
      >
        {children}
      </table>
    </div>
  )
}

function Row({ cells }: { cells: Array<React.ReactNode> }) {
  return (
    <tr className="border-b border-[#2b2927] last:border-0">
      {cells.map((cell, index) =>
        index === 0 ? (
          <th key={index} scope="row" className={`${CELL} font-bold text-[#f0f0f0]`}>
            {cell}
          </th>
        ) : (
          <td key={index} className={CELL}>
            {cell}
          </td>
        ),
      )}
    </tr>
  )
}

function Prose({ children }: { children: React.ReactNode }) {
  return <p className="text-[11px] leading-6 text-[#b9b5ae]">{children}</p>
}

/** A game length the table projects to, in plies: 53 moves. */
const SAMPLE_GAME_PLIES = 106

function faDuration(seconds: number): string {
  if (seconds < 90) return `${faNumber(Math.round(seconds))} ثانیه`
  const minutes = Math.floor(seconds / 60)
  const rest = Math.round(seconds % 60)
  return rest > 0
    ? `${faNumber(minutes)} دقیقه و ${faNumber(rest)} ثانیه`
    : `${faNumber(minutes)} دقیقه`
}

/**
 * A cost bar on a square-root scale, so depth eight is still visible beside
 * depth twenty-two instead of being a hairline.
 */
function CostBar({
  seconds,
  max,
  tone = 'wasm',
}: {
  seconds: number
  max: number
  tone?: 'wasm' | 'native'
}) {
  const width = `${Math.max(3, Math.round(Math.sqrt(seconds / max) * 100))}%`
  return (
    <span className="block w-20" aria-hidden="true">
      <span className="block h-1.5 overflow-hidden rounded-full bg-[#2b2927]">
        <span
          className={[
            'block h-full rounded-full bg-gradient-to-l',
            tone === 'native'
              ? 'from-[#8a6a1f] to-[#e8c877]'
              : 'from-[#2F6A66] to-[#7fd7cf]',
          ].join(' ')}
          style={{ width }}
        />
      </span>
    </span>
  )
}

export default async function AdminServerRulesPage() {
  const principal = await requireAdminPage('settings.manage')
  if (!principal) notFound()

  const planRows = PLANS.map((plan) => {
    const entry = entitlementsFor(plan, false)
    return {
      plan,
      label: entry.label,
      analysisPerDay: entry.analysisPerDay,
      keysPerDay: entry.keysPerDay,
      local: entry.maxLocalReviewDepth,
      server: entry.maxServerReviewDepth,
      fallback: oneStepBelow(entry.maxLocalReviewDepth),
      keyDepth: entry.maxKeyDepth,
      plyCap: maxServerAnalysisPlies(plan === 'free' ? 'free' : 'paid'),
    }
  })

  return (
    <AdminShell
      active="server-rules"
      title="قوانین سرور"
      description="سازوکار سایت از بازی تا تحلیل، ریتینگ، ضدتقلب و سهمیه - مستقیم از کدی که همین حالا اجرا می‌شود."
    >
      <div className="space-y-5">
        <Section
          title="معماری کلی"
          hint="یک اپ Next.js (App Router) در کانتینر Docker، پشت nginx، روی سرور آروان؛ داده در Postgres."
        >
          <ul className="space-y-1.5 text-[11px] leading-6 text-[#b9b5ae]">
            <li>
              سرور: آروان ۲ vCPU و ۲GB رم. سایت روی آن هاست است و هیچ‌وقت روی لپ‌تاپ
              توسعه‌دهنده اجرا نمی‌شود.
            </li>
            <li>
              وب و گیت‌وی دو کانتینر جدا هستند؛ nginx درخواست‌ها را به اپ Next می‌رساند و
              برای هر مسیر مهلت جداگانه دارد.
            </li>
            <li>
              داده در Supabase (Postgres). توابع و کران‌های نگه‌داری در خود دیتابیس اجرا
              می‌شوند؛ کارهای دوره‌ای با pg_cron و اسکریپت <code>deploy/cron.sh</code>.
            </li>
            <li>
              موتور تحلیل Stockfish 19 نسخهٔ <code>lite-single</code> به‌صورت WebAssembly
              است: تک‌رشته‌ای، یک جستجو در هر ورکر؛ روی این سرور حداکثر ۲ ورکر.
            </li>
          </ul>
        </Section>

        <Section
          title="جریان یک بازی"
          hint="از ساخت اتاق تا ثبت نتیجه - قواعدی که سرور و مرورگر باید یکسان ببینند."
        >
          <ul className="space-y-1.5 text-[11px] leading-6 text-[#b9b5ae]">
            <li>
              هر اتاق یک شناسهٔ تصادفی دارد و هر نشست یک توکن که فقط هشِ آن ذخیره
              می‌شود. <code>player_id</code> در هر اتاق از نو ساخته می‌شود؛ هویت پایدار
              مرورگر <code>client_id</code> است.
            </li>
            <li>
              بازی سریع از یک صف می‌آید: هر جستجو یک بلیت پنج‌دقیقه‌ای است و صفحه در
              پایان آن خودش بلیت را تمدید می‌کند. اگر تمدید ممکن نباشد، پنل «حریفی
              پیدا نشد» با دکمهٔ «تلاش مجدد» نمایش داده می‌شود؛ جستجو هیچ‌وقت بی‌صدا
              رها نمی‌شود.
            </li>
            <li>
              سازندهٔ اتاق سفید است و کسی که از صف به اتاقش می‌نشیند سیاه؛ رنگ از روی
              صندلی اتاق خوانده می‌شود، نه از حافظهٔ مرورگر، و تخته از دید همان رنگ
              چیده می‌شود.
            </li>
            <li>
              اگر پاسخ match به مرورگر نرسد (اتصال قطع شود یا پاسخی دیر برسد)، توکن
              جستجوی قبلی به اتاق جدید منتقل می‌شود. مرورگر با{' '}
              <code>/api/chess/seat</code> می‌پرسد «توکن من کجاست» و وارد همان بازی
              می‌شود؛ پیام «اتاق وجود ندارد» فقط وقتی می‌آید که هیچ صندلی‌ای پشت توکن
              نباشد، و همان پیام دکمهٔ «جستجوی دوباره» با زمانِ همان بازی را هم دارد.
            </li>
            <li>
              پنجرهٔ اولین حرکت: هر طرف پنجرهٔ جداگانه‌ای برای اولین حرکت خودش دارد
              (۱۵ ثانیه برای کنترل‌های زیر ۱۰ دقیقه، ۶۰ ثانیه برای بقیه). حرکت سفید
              پنجرهٔ سفید را می‌بندد و پنجرهٔ سیاه را باز می‌کند؛ حرکت سیاه پنجرهٔ او
              را می‌بندد. اگر نوبت کسی برسد و تا پایان پنجرهٔ خودش حرکتی نکند، بازی
              «بدون نتیجه» لغو می‌شود تا اتاق رهاشده در صف نماند.
            </li>
            <li>
              سرور قانونی بودن هر حرکت را با قوانین شطرنج بررسی می‌کند؛ رابط کاربری
              حرکت را خوش‌بینانه نشان می‌دهد ولی واقعیت از دیتابیس می‌آید.
            </li>
            <li>
              ساعت مرجع دیتابیس است: زمان شروع نوبت (<code>active_since</code>) آنجا
              ثبت می‌شود. تاخیر شبکهٔ بازیکن با یک بانک جبران محدود برمی‌گردد (حداکثر تا
              یک ثانیه در هر حرکت، با سقف بانک) تا ادعای «لگ داشتم» به زمان رایگان
              تبدیل نشود. بونوس (increment) بعد از هر حرکت اضافه می‌شود.
            </li>
            <li>
              بازی با مات، پات، مهرهٔ ناکافی، تکرار سه‌باره، قانون ۵۰ حرکت، اتمام وقت،
              انصراف یا توافق تمام می‌شود.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">اتمام وقت بدون مسابقه:</strong> اگر
              وقتی تمام شود برای طرفی که هیچ حرکتی نکرده است، بازی «بدون نتیجه» اعلام
              می‌شود: نه برنده، نه ریتینگ، نه نشان شاه - فقط کارت «بازی این دو نفر به
              اتمام رسید / بدون نتیجه». همان شکلی که لغو پنجرهٔ حرکت اول می‌نویسد
              (<code>aborted: no contest</code>).
            </li>
            <li>
              سقف مطلق هر بازی {faNumber(MAX_GAME_PLIES)} نیم‌حرکت ({faNumber(MAX_GAME_PLIES / 2)}{' '}
              حرکت) است؛ اگر بازی به این سقف برسد مساوی اعلام می‌شود (کاربر حذف نمی‌شود).
              مات یا پات در همان حرکت آخر حقیقت خودش را دارد.
            </li>
            <li>
              بازی با ربات بدون ساعت و بدون تأثیر بر ریتینگ است، و بعد از بستن تب
              ادامه‌پذیر است.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">آگهی لابی:</strong> با خروج از صفحهٔ
              لابی آگهی می‌ماند (خروج از صف واقعی، لغو جستجو است). آگهی با شروع هر
              فعالیت دیگر - بازی جدید، بازی با ربات، بازی با دوست، ورود به کلاس - یا با
              بستن صفحه برداشته می‌شود، و در هر حال مهلت خودش را دارد.
            </li>
          </ul>
        </Section>

        <Section
          title="موتور تحلیل: چه چیزی کجا اجرا می‌شود"
          hint="اول دستگاه کاربر، بعد سرور - با کش مشترک تا کار دوباره انجام نشود."
        >
          <ul className="space-y-1.5 text-[11px] leading-6 text-[#b9b5ae]">
            <li>
              <strong className="text-[#e8e2d4]">اول مرورگر کاربر.</strong> تحلیل با همان
              نسخهٔ موتور و همان عمق در دستگاه او اجرا می‌شود؛ ارزان‌ترین ظرفیت، همان
              ظرفیتی است که کاربر خریده است. اگر عمق اول اجرا نشود، فقط یک پله پایین‌تر
              روی همان دستگاه امتحان می‌شود و هیچ‌وقت زیر پایین‌ترین پله نمی‌رود.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">بعد سرور آروان.</strong> اگر دستگاه
              نتواند، مسیر سرور تحلیل می‌کند: {' '}
              <code>/api/chess/rooms/:roomId/analysis</code> برای بازی‌های اتاق و{' '}
              <code>/api/history/analysis</code> برای بازی‌های واردشده. عمق این مسیر با
              سقف پلن، طول بازی و ثانیه‌های باقی‌ماندهٔ روز انتخاب می‌شود.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">کش مشترک.</strong> هر جواب موتور با
              کلید «پوزیشن + عمق + نسخهٔ موتور + نسخهٔ پاسخ» در جدول{' '}
              <code>engine_answers</code> ذخیره می‌شود. ارزیابی زندهٔ همان بازی هم از
              همین کش استفاده می‌کند، پس تحلیل بعد از بازی معمولاً یک بازپخش است نه یک
              جستجوی دوباره.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">ذخیرهٔ نتیجه.</strong> تحلیل کامل هر
              بازی با کلید «بازی + عمق» ذخیره می‌شود و بار دوم رایگان باز می‌شود؛ بازی
              تمام‌شده هیچ‌وقت تغییر نمی‌کند، پس یک بار محاسبه کافی است.
            </li>
            <li>
              هر پوزیشن با {faNumber(DEFAULT_MULTIPV_WIDTH)} خط اصلی ارزیابی می‌شود تا
              حرکت بازی‌شده بتواند بین گزینه‌های بهتر رتبه بگیرد؛ عمق واقعی همان است که
              جدول عمق انتخاب می‌کند (پیش‌فرض خود تحلیل‌گر {faNumber(DEFAULT_ENGINE_DEPTH)}{' '}
              است).
            </li>
          </ul>
        </Section>

        <Section
          title="کوچ تحلیل: موتور توضیح حرکت"
          hint="یک لایهٔ قواعد و قالب روی همان ریویو؛ هیچ جستجوی موتور تازه‌ای انجام نمی‌شود و موتور تحلیل دست‌نخورده می‌ماند."
        >
          <ul className="space-y-1.5 text-[11px] leading-6 text-[#b9b5ae]">
            <li>
              <strong className="text-[#e8e2d4]">دو لایهٔ جدا.</strong>{' '}
              <code>src/lib/coach/commentary.ts</code> جمله را از خروجی ریویو می‌سازد
              (کلاس حرکت، هزینه، بهترین حرکت). <code>src/lib/coach/explain/</code> دلیل
              حرکت را از خود موقعیت می‌خواند و به همان جمله اضافه می‌شود.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">چه چیزی تشخیص داده می‌شود:</strong>{' '}
              مات، مات خفه، مات صف آخر، تهدید مات، کیش دوگانه، کیش کشف‌شده، چنگال،
              آچمز، سیخ، ایکس‌ری، باتری، کشف حمله، گرفتن مدافع، فدا، مهرهٔ بی‌دفاع،
              مهره در دید مهرهٔ ارزان‌تر، ارتقای سرباز، آن پاسان، قلعهٔ کوچک (O-O) و
              قلعهٔ بزرگ (O-O-O)، و ساختارهای سرباز مثل سرباز رونده، منزوی، دوبل،
              عقب‌مانده، آویزان، IQP، فیانکتو، زنجیرهٔ سربازان، اکثریت سربازان، سنگر،
              دیوار سنگی، ستون باز و ستون نیمه‌باز. هر مفهوم با قواعد تخته اثبات
              می‌شود، نه با حدس از ارزیابی.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">فقط واقعیت‌های اثبات‌شده.</strong> هر
              قالب جمله فقط وقتی چاپ می‌شود که همهٔ جای‌خالی‌هایش را تشخیص‌دهنده پر کرده
              باشد؛ جمله‌ها کوتاه و ساده‌اند (حداکثر دو جمله) و هیچ ادعایی که موقعیت
              اثبات نکرده باشد در آن‌ها نمی‌آید. انتخاب خط با دانهٔ ثابت
              (بازی + نیم‌حرکت + کوچ) است، پس یک حرکت همیشه یک جمله می‌دهد.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">هزینهٔ CPU:</strong> صفر ثانیهٔ موتور.
              فقط بازپخش حرکت‌های بازی با chess.js، شمارش حرکت‌های قانونی برای تهدید
              مات و باتری، و خواندن ارزیابی‌های همین ریویو برای هشدار افت شدید یا مات
              اجباری؛ در مرورگر و در حد میلی‌ثانیه. بودجهٔ روزانهٔ موتور مصرف نمی‌شود و
              نیازی به ورکر یا صف موتور نیست.
            </li>
            <li>
              هشدار «ولی الان»: اگر بعد از حرکت، مات یک‌حرکتی یا باتری حریف روی شاه
              خواننده باشد، یا ارزیابی ریویو افت شدید یا مات اجباری نشان بدهد، جملهٔ
              پایانی با «ولی الان ...» و اقدام لازم می‌آید تا تعریف حرکت با تهدید فعلی
              اشتباه گرفته نشود.
            </li>
            <li>
              تست‌های خالص: <code>tests/e2e/coach-explain-pure.spec.ts</code>؛ روی
              چنگال، سربازان آویزان، آچمز، کیش کشف‌شده، تهدید مات صف آخر، ارتقا، مات و
              قطعیت جمله.
            </li>
          </ul>
        </Section>

        <Section
          title="سقف هر پلن"
          hint="عمق روی دستگاه از موتور مرورگر می‌آید؛ عمق روی سرور فالبک است و همیشه کمتر یا مساوی آن."
        >
          <Table>
            <thead>
              <tr className="border-b border-[#3f3b38]">
                <th className={HEAD}>پلن</th>
                <th className={HEAD}>تحلیل روزانه</th>
                <th className={HEAD}>کلید روزانه</th>
                <th className={HEAD}>عمق روی دستگاه</th>
                <th className={HEAD}>عمق روی سرور</th>
                <th className={HEAD}>فالبک دستگاه (یک پله)</th>
                <th className={HEAD}>عمق کلید</th>
                <th className={HEAD}>سقف نیم‌حرکت تحلیل سرور</th>
              </tr>
            </thead>
            <tbody>
              {planRows.map((row) => (
                <Row
                  key={row.plan}
                  cells={[
                    row.label,
                    faNumber(row.analysisPerDay),
                    faNumber(row.keysPerDay),
                    faNumber(row.local),
                    faNumber(row.server),
                    row.fallback === null ? '—' : faNumber(row.fallback),
                    faNumber(row.keyDepth),
                    faNumber(row.plyCap),
                  ]}
                />
              ))}
            </tbody>
          </Table>
        </Section>

        <Section
          title="عمق و هزینه"
          hint="اندازه‌گیری واقعی روی همان سرور production: موتور WASM و موتور native استاکفیش ۱۹ (آماده، پیش‌فرض خاموش)، MultiPV ۴، دو ورکر، ۱۰۶ نیم‌حرکت از یک بازی. لپ‌تاپ فقط برای مقایسه است."
        >
          <div className="mb-2 flex flex-wrap gap-4 text-[10px] text-[#7f7a73]">
            <span className="flex items-center gap-1.5">
              <span className="h-1.5 w-6 rounded-full bg-gradient-to-l from-[#2F6A66] to-[#7fd7cf]" />
              آروان WASM (فعال)
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-1.5 w-6 rounded-full bg-gradient-to-l from-[#8a6a1f] to-[#e8c877]" />
              آروان native (خاموش)
            </span>
          </div>
          <Table minWidth={880}>
            <thead>
              <tr className="border-b border-[#3f3b38]">
                <th className={HEAD}>عمق</th>
                <th className={HEAD}>برچسب</th>
                <th className={HEAD}>آروان WASM: ثانیه/نیم‌حرکت</th>
                <th className={HEAD}>آروان native: ثانیه/نیم‌حرکت</th>
                <th className={HEAD}>کل بازی ۱۰۶ نیم‌حرکت (WASM)</th>
                <th className={HEAD}>لپ‌تاپ M5: ثانیه/نیم‌حرکت</th>
                <th className={HEAD}>حداکثر نیم‌حرکت در یک درخواست</th>
              </tr>
            </thead>
            <tbody>
              {(() => {
                const maxServer = Math.max(
                  ...REVIEW_DEPTHS.map((entry) => measuredSecondsPerPly(entry.depth).server),
                )
                return REVIEW_DEPTHS.map((step) => {
                  const { server, native, laptop } = measuredSecondsPerPly(step.depth)
                  return (
                    <Row
                      key={step.depth}
                      cells={[
                        faNumber(step.depth),
                        step.label,
                        <span key="server" className="flex items-center gap-2">
                          <span className="w-9 font-mono text-[11px] text-[#f0f0f0]" dir="ltr">
                            {faNumber(server)}
                          </span>
                          <CostBar seconds={server} max={maxServer} />
                        </span>,
                        <span key="native" className="flex items-center gap-2">
                          <span className="w-9 font-mono text-[11px] text-[#e8c877]" dir="ltr">
                            {faNumber(native)}
                          </span>
                          <CostBar seconds={native} max={maxServer} tone="native" />
                        </span>,
                        <span key="projected" className="font-bold text-[#e8e2d4]">
                          {faDuration(server * SAMPLE_GAME_PLIES)}
                        </span>,
                        <span key="laptop" className="text-[#b9b5ae]">
                          {faNumber(laptop)}
                        </span>,
                        faNumber(Math.floor(REVIEW_BUDGET_SECONDS / server)),
                      ]}
                    />
                  )
                })
              })()}
            </tbody>
          </Table>
          <p className="mt-2 text-[10px] leading-5 text-[#7f7a73]">
            همهٔ اعداد در دسامبر ۲۰۲۶ روی سرور ۲ vCPU اندازه‌گیری شده‌اند: عمق ۸ و ۱۲ از
            کل ۱۰۶ نیم‌حرکت و عمق‌های بالاتر از نمونهٔ کوچک‌تر، چون هر جستجو دقیقه‌ها طول
            می‌کشد؛ اعداد بودجه به بالا گرد شده‌اند. موتور native همان Stockfish ۱۹ رسمی
            است و در عمق ۸ و ۱۲ حدود ۱٫۵ برابر سریع‌تر، ولی از عمق ۱۹ به بعد تفاوش در
            محدودهٔ نوسان است - برای همین پیش‌فرض خاموش است و روشن/خاموش‌کردنش فقط با
            متغیر محیطی و بدون بیلد دوباره ممکن است. لپ‌تاپ M5 حدود دو برابر سریع‌تر از
            آروان است ولی در بودجهٔ سرور حساب نمی‌شود. ترتیب انتخاب عمق: سقف پلن ← جا
            شدن در بودجهٔ {faNumber(REVIEW_BUDGET_SECONDS)} ثانیه‌ای یک درخواست ← جا شدن
            در ثانیه‌های باقی‌ماندهٔ روز ← دکمهٔ «سریع‌تر» کاربر (فقط کاهش). هزینه با عمق
            فوق‌خطی رشد می‌کند، برای همین یک بازی طولانی خودکار کم‌عمق‌تر تحلیل می‌شود نه
            اینکه نیمه‌کاره بماند.
          </p>
        </Section>

        <Section
          title="قضاوت حرکت و دقت"
          hint="همان روشی که تحلیل بازیکن را معنا می‌دهد: از ارزیابی موتور تا برچسب حرکت."
        >
          <Prose>
            هر حرکت با «امتیاز انتظاری از دست رفته» سنجیده می‌شود، نه فقط با اختلاف
            سنتی‌پاون: ارزیابی موتور به شانس برد تبدیل می‌شود و مقدار کاهش آن، برچسب
            حرکت را تعیین می‌کند (بازه‌های منتشرشده توسط Chess.com به همین شکل استفاده
            شده‌اند). این‌طور یک مهرهٔ جاگذاشته برای بازیکن ۸۰۰ و ۲۲۰۰ یکسان قضاوت
            نمی‌شود.
          </Prose>
          <Table minWidth={420}>
            <thead>
              <tr className="border-b border-[#3f3b38]">
                <th className={HEAD}>برچسب</th>
                <th className={HEAD}>کاهش شانس برد</th>
              </tr>
            </thead>
            <tbody>
              {[
                ['excellent', EXPECTED_POINT_BANDS.excellent],
                ['good', EXPECTED_POINT_BANDS.good],
                ['inaccuracy', EXPECTED_POINT_BANDS.inaccuracy],
                ['mistake', EXPECTED_POINT_BANDS.mistake],
                ['blunder', EXPECTED_POINT_BANDS.blunder],
              ].map(([key, band]) => (
                <Row
                  key={key as string}
                  cells={[
                    CLASS_LABELS[key as string] ?? (key as string),
                    (band as [number, number]).map((edge) => faNumber(edge)).join(' تا '),
                  ]}
                />
              ))}
            </tbody>
          </Table>
          <ul className="mt-2 space-y-1 text-[10px] leading-5 text-[#7f7a73]">
            <li>
              «بهترین» و «کتاب» جدا برچسب می‌خورند: حرکت مطابق بهترین خط موتور، یا
              حرکت شناخته‌شدهٔ کتابخانهٔ شروع.
            </li>
            <li>
              «درخشان» فدای درست مهره است و «عالی» حرکتی که وضعیت بازی را عوض کرده
              (باخت به تعادل، تعادل به برد، یا تنها حرکت درست)؛ «از دست دادن» یعنی
              اشتباه حریف را بی‌جواب گذاشتن.
            </li>
            <li>
              امتیاز Elo هر حرکت از اختلاف سنتی‌پاون با مقیاس ۵۰ سنتی‌پاون برای هر ۱۰۰
              امتیاز (مدل Regan) تخمین زده می‌شود و بین ۶۰۰ و ۳۰۰۰ محدود است.
            </li>
            <li>
              دقت هر حرکت از همان شانس برد محاسبه می‌شود
              (≈ ۱۰۳٫۱۷ × e<sup>-۰٫۰۴۳۵ × Δ</sup> - ۳٫۱۷) و دقت کل بازی میانگین
              وزنی‌شان با وزن نوسان هر پنجره و میانگین هارمونیک است - همان شکل مدل
              لیچس. عددها درجه‌بندی‌اند، نه ادعای فرمول رسمی.
            </li>
          </ul>
        </Section>

        <Section
          title="ریتینگ"
          hint="Elo کلاسیک با K فاکتور فدراسیون جهانی؛ جدا برای هر دستهٔ زمانی."
        >
          <Table minWidth={420}>
            <thead>
              <tr className="border-b border-[#3f3b38]">
                <th className={HEAD}>شرایط</th>
                <th className={HEAD}>K</th>
              </tr>
            </thead>
            <tbody>
              <Row cells={['کمتر از ۳۰ بازی رتبه‌دار', faNumber(40)]} />
              <Row cells={['ریتینگ ۲۴۰۰ و بالاتر', faNumber(10)]} />
              <Row cells={['بقیه', faNumber(20)]} />
            </tbody>
          </Table>
          <ul className="mt-2 space-y-1 text-[10px] leading-5 text-[#7f7a73]">
            <li>
              شانس برد با منحنی لجستیک ۴۰۰ امتیازی حساب می‌شود؛ ریتینگ شروع ۱۲۰۰ است.
            </li>
            <li>
              ریتینگ برای هر دستهٔ زمانی (bullet/blitz/rapid) جدا نگه داشته می‌شود.
            </li>
            <li>
              وقتی حساب سایت به لیچس/چس‌کام وصل و «ادغام رتبه» روشن باشد، رتبهٔ همان سایت
              مبنا می‌شود و فقط حرکت‌های خود سایت بالای ۱۲۰۰ به‌صورت آفست روی آن می‌مانند؛
              بازی‌های واردشده دوباره با Elo ما بازپخش نمی‌شوند.
            </li>
            <li>پازل با سیستم Glicko (ثابت tau = ۰٫۷۵) رتبه می‌گیرد، نه Elo.</li>
          </ul>
        </Section>

        <Section
          title="ضدتقلب"
          hint="همان جستجوی موتور، همزمان شواهد تقلب را هم اندازه می‌گیرد؛ آدم تصمیم نهایی را می‌گیرد."
        >
          <ul className="space-y-1.5 text-[11px] leading-6 text-[#b9b5ae]">
            <li>
              برای هر طرف: رتبهٔ تخمینی (p25/p50/p75)، میانگین از دست دادن سنتی‌پاون،
              یکنواختی زمان فکر، نرخ «بهترین حرکت»، نسبت موقعیت‌های اجباری به شاخه‌دار،
              و دوقله‌ای بودن توزیع.
            </li>
            <li>
              حکم: {' '}
              <strong className="text-[#e8e2d4]">سالم</strong> /{' '}
              <strong className="text-[#e8e2d4]">قابل توجه</strong> /{' '}
              <strong className="text-[#e8e2d4]">مشکوک</strong> - فقط وقتی چند سیگنال
              مستقل با هم توافق کنند (پیش‌فرض: حداقل ۳ سیگنال و ۵ بازی، با ۵ نمونهٔ پایه
              و ۳۰ روز فاصله بین هشدارها؛ ۱۶ نیم‌حرکت حداقل و ۸ نیم‌حرکت شروع نادیده
              گرفته می‌شود).
            </li>
            <li>
              تحلیل سمت مرورگر «ادعا» است نه حکم: سرور نمونه‌ای از آن‌ها را با موتور خودش
              بازبینی می‌کند و تا آن بازبینی، هیچ‌چیز به‌عنوان شاهد قطعی خوانده نمی‌شود.
            </li>
            <li>
              هشدار، محدودیت موقت و اعتراض (appeal) مسیر انسانی‌اش را دارند؛ مسدودسازی
              خودکار نیست.
            </li>
          </ul>
        </Section>

        <Section
          title="موتور تحلیل: native و WASM"
          hint="یک موتور، دو راه اجرا؛ رول‌بک با یک متغیر محیطی و بدون بیلد دوباره."
        >
          <ul className="space-y-1.5 text-[11px] leading-6 text-[#b9b5ae]">
            <li>
              <strong className="text-[#e8e2d4]">WASM (پیش‌فرض تاریخی):</strong> بیلد
              Emscripten استاکفیش ۱۹ در worker thread؛ همان بیلدی که مرورگر کاربر هم
              اجرا می‌کند. سبک و بدون باینری مخصوص معماری.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">native (روشن روی این سرور):</strong>{' '}
              باینری رسمی Stockfish 19 به‌صورت پروسهٔ فرزند با پروتکل UCI، در استخر دو
              پروسه‌ای. شبکهٔ کامل NNUE را دارد (کیفیت بیشتر در همان عمق) و پاسخ‌ها با
              variant جدا (<code>native-sf19</code>) کش می‌شوند تا با جواب‌های WASM
              قاطی نشوند.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">اگر native بالا نیاید:</strong> یک بار
              تلاش می‌شود؛ بعد برای همان پروسه به استخر WASM برمی‌گردد و نام variant هم
              با موتور واقعی هم‌راست می‌ماند. رول‌بک دستی:{' '}
              <code>ENGINE_NATIVE</code> را بردار و ری‌استارت کن.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">آزادسازی حافظه:</strong> موتور بیکار
              CPU مصرف نمی‌کند ولی رم می‌گیرد. اگر یک ساعت هیچ کاری نباشد استخر بسته
              می‌شود و درخواست بعدی دوباره می‌سازدش
              (<code>ENGINE_IDLE_TIMEOUT_MS</code>، صفر یعنی همیشه روشن).
            </li>
            <li>
              همهٔ تحلیل‌های سمت سرور - مرور بازی، کلید، ارزیابی زنده و ضدتقلب - از همین
              یک ماژول می‌گذرند، پس این انتخاب روی همهٔ آن‌ها اعمال می‌شود. اعداد سرعت
              در جدول «عمق و هزینه» است.
            </li>
          </ul>
        </Section>

        <Section
          title="ستارهٔ بازی ربات"
          hint="ستاره یک نشان برد است، نه تحلیل کامل؛ برای همین ارزان و محدود است."
        >
          <ul className="space-y-1.5 text-[11px] leading-6 text-[#b9b5ae]">
            <li>
              فقط برای بازی رباتی که انسان برده باشد. بازی ربات به صف ضدتقلب نمی‌رود
              (حریف موتور است، نه نفر).
            </li>
            <li>
              یک پاس مرور کامل در عمق ۸ روی کل بازی؛ دقت طرف انسانی گرفته می‌شود و به
              ستاره تبدیل می‌شود: ۱–۳۳ یک ستاره، ۳۴–۶۶ دو، ۶۷–۱۰۰ سه. بهترین رکورد
              برای «شناسهٔ مرورگر + سطح ربات» ذخیره می‌شود.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">محدودیت:</strong> ۱۲ بررسی در ۱۰ دقیقه
              برای هر بازیکن و ۴۰ برای هر IP، تا حلقه‌ای از بازی‌های ربات صف مرور را پر
              نکند.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">ماشین مدیر:</strong> اگر کلید «ماشین
              مدیر» در پنل روشن باشد و اتصالش خوب، درخواست در صف می‌ماند و مودال
              می‌گوید «در حال بررسی… می‌تونی خارج بشی». اگر تا ۱۰ دقیقه هیچ ماشینی آن را
              انجام نداد، کران سرور برش می‌دارد. بازی‌ها در payload فقط شناسهٔ مرورگر،
              سطح ربات، رنگ انسان و وضعیت بازی را دارند - نه توکن اتاق.
            </li>
          </ul>
        </Section>

        <Section
          title="کلید (نمایش بهترین حرکات) و ارزیابی زنده"
          hint="هر دو تک‌پوزیشن‌اند و اول در مرورگر کاربر؛ سرور فقط وقتی که مرورگر نتواند."
        >
          <ul className="space-y-1.5 text-[11px] leading-6 text-[#b9b5ae]">
            <li>
              <strong className="text-[#e8e2d4]">کلید:</strong> یک جستجوی MultiPV روی
              همان پوزیشن تخته (۱۰ خط). اول موتور WASM مرورگر کاربر؛ اگر نبود،
              <code>/api/chess/best-move</code> روی سرور با عمق انتخابی کاربر تا سقف
              پلن (۸، ۱۲، ۱۶ یا ۱۸؛ حداکثر ۱۸). جواب در <code>engine_answers</code> کش
              می‌شود و هر فشار کلید یک مصرف <code>best-move.key</code> است، با شناسهٔ
              یکتا تا دوبار حساب نشود.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">انتخاب عمق کلید:</strong> در تنظیمات،
              پله‌های ۸/۱۲/۱۶/۱۸ تا سقف پلن؛ پیش‌فرض همان سقف است. یک جستجو، پس تفاوت
              سریع/دقیق همان چیزی است که کاربر می‌خواهد.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">ارزیابی زنده:</strong> نوار کنار تخته
              فقط در بازی ربات و فقط وقتی موتور مرورگر کاربر آماده است - برای همهٔ
              پلن‌ها. اگر مرورگر نتواند، نه نوار نمایش داده می‌شود و نه درخواست سرور زده
              می‌شود؛ بازی ربات نه ساعت دارد و نه رتبه که این بار را توجیه کند.
            </li>
          </ul>
        </Section>

        <Section
          title="تحلیل کلاس آنلاین"
          hint="تحلیل زندهٔ کلاس فقط روی مرورگر مربی اجرا می‌شود؛ سرور هیچ سهمی در محاسبه ندارد."
        >
          <ul className="space-y-1.5 text-[11px] leading-6 text-[#b9b5ae]">
            <li>
              <strong className="text-[#e8e2d4]">فقط مرورگر مربی.</strong> ارزیابی مربی و
              فلش بهترین حرکت با موتور WASM همان سایت در دستگاه مربی محاسبه می‌شود
              (<code>fetchBestMoveBrowserOnly</code>). چون کلاس می‌تواند طولانی باشد و هر
              پوزیشن هزینهٔ CPU سرور دارد، این مسیر هیچ‌وقت به سرور fallback نمی‌کند و به{' '}
              <code>/api/chess/best-move</code> یا مسیرهای تحلیل سرور درخواست نمی‌زند.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">نمایش به دانش‌آموزان.</strong> وقتی مربی
              «نمایش تحلیل به کلاس» را روشن کند، فقط نتیجهٔ محاسبه‌شدهٔ مرورگر خودش در
              وضعیت کلاس ذخیره و برای دانش‌آموزان نمایش داده می‌شود؛ خود دانش‌آموزان و سرور
              موتوری اجرا نمی‌کنند.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">دستگاه بدون پشتیبانی.</strong> اگر مرورگر
              مربی موتور لوکال را بالا نیاورد (خطا، تایم‌اوت یا نبود WASM)، تحلیل خاموش
              می‌ماند و فقط به مربی این پیام نشان داده می‌شود: «متاسفانه این مورد روی
              دستگاه شما پشتیبانی نمیشه . در صورت امکان از یک دستگاه دیگه استفاده کنید .»
            </li>
          </ul>
        </Section>

        <Section
          title="نمونه‌گیری ممیزی سرور برای ضدتقلب"
          hint="سیاست پیشنهادی: هنوز در کد اجرا نمی‌شود. تحلیل مرورگر «ادعا» است، پس درصد کمی از بازی‌ها با موتور سرور ممیزی می‌شوند و بخش بزرگ‌تر را مالک می‌تواند روی لپ‌تاپ تحلیل کند."
        >
          <ul className="space-y-1.5 text-[11px] leading-6 text-[#b9b5ae]">
            <li>
              <strong className="text-[#e8e2d4]">سهم روزانهٔ سرور:</strong> ۵٪ از
              بازی‌های رتبه‌دار انسانی هر روز، با <strong>حداقل ۵</strong> و{" "}
              <strong>حداکثر ۲۰</strong> بازی. سهم از همان بودجهٔ روزانه است، با یک
              رزرو ثابت که نه کاربران را گرسنه کند نه ممیزی را. عمق ممیزی ۸ است.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">سقف هزینه:</strong> علاوه بر سقف
              تعداد، سقف ثانیهٔ موتور و سقف نیم‌حرکت برای هر بازی. ۲۰ بازی ۳۰۰
              نیم‌حرکتی سه برابر ۲۰ بازی کوتاه هزینه دارد، پس سقف روی ثانیه و طول بازی
              است، نه فقط تعداد.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">وزن انتخاب:</strong> از داده‌ای که
              سرور خودش دارد، نه از ادعای تحلیل مرورگری - یک متقلب می‌تواند یک تحلیل
              ظاهراً سالم جعل کند و وزنش را کم کند. انتخاب تصادفی وزن‌دار و بدون
              جایگزینی است و مجموعهٔ انتخاب‌شدهٔ هر روز ثبت می‌شود تا قابل بازبینی باشد.
              چون بازیکنان تصادفی مچ می‌شوند، همسان بودن عمق دو طرف روی مرورگر سیگنال
              نادری است و وزن زیادی نباید بگیرد.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">شرایط ورود:</strong> بازی ربات یا بدون
              رتبه نه؛ بازی کوتاه‌تر از حداقل نیم‌حرکت نه؛ بازی‌ای که review دارد نه؛
              اولویت پایین برای اینکه کاربری که منتظر تحلیل است صبر نکند.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">زمان‌بندی:</strong> سرور تا ساعت ۲
              بامداد به وقت ایران صبر می‌کند (پنجرهٔ لپ‌تاپ)؛ بعد از آن اگر سهم روز
              انجام نشده باشد، با اولویت پایین انجام می‌شود. سهم روز باید قبل از پایان
              روز انجام شود و باقی‌مانده فقط تا یک سقف به فردا منتقل می‌شود تا صف
              عقب‌ماندگی بی‌نهایت نشود.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">چک‌پوینت عمق ۸:</strong> جستجو
              تکراری‌عمق‌شونده (iterative deepening) است، پس جستجوی عمق ۱۲ از عمق ۸ هم
              می‌گذرد و خط‌های عمق ۸ در خروجی موتور هست - می‌شود بدون جستجوی دوباره
              ضبطش کرد. ولی به‌خاطر وضعیت جدول جابجایی از پوزیشن‌های قبلی، عیناً برابر
              یک جستجوی مستقل عمق ۸ نیست؛ پس فقط سیگنال است، نه مقایسهٔ تأییدشده.
              ممیزی سرور مستقل از پلن کاربر و پیش‌فرض روی همان عمق ۸
              (<code>anti_cheat_settings.engine_depth</code>) اجرا می‌شود، یعنی
              «همه روی یک عمق» جایی که اهمیت دارد از قبل برقرار است.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">ممیزی روی لپ‌تاپ مالک:</strong> مالک
              می‌تواند روزانه <strong>۲۰ تا ۸۰</strong> بازی را با موتور native روی
              لپ‌تاپ خودش (و در صورت علامت‌خوردن، عمق بالاتر) بررسی کند؛ این بخش بار
              سرور را برمی‌دارد. برای اینکه نتیجه قابل دفاع باشد، انتخاب نمونه با همان
              الگوریتم وزن‌دار انجام می‌شود و هر نتیجه با نام اجراکننده، زمان، عمق و
              هش باینری موتور ثبت می‌شود.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">قاعدهٔ ۲ بامداد:</strong> اگر مالک تا
              ساعت ۲ بامداد حداقل ۵ بازی را روی لپ‌تاپ تحلیل و ثبت کرده باشد، سرور آن
              روز چیزی تحلیل نمی‌کند. اگر کمتر باشد، سرور بقیهٔ سهم را تا سقف ۲۰ بازی
              پر می‌کند. اگر لپ‌تاپ چند روز خاموش بماند، سرور همچنان حداقل ۵ بازی هر
              روز را انجام می‌دهد؛ ممیزی به لپ‌تاپ وابسته نیست.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">پیامد:</strong> نتیجهٔ ممیزی حکم
              نیست؛ همان مسیر هشدار، اعتراض و تصمیم انسانی طی می‌شود.
            </li>
          </ul>
          <Table minWidth={420}>
            <thead>
              <tr className="border-b border-[#3f3b38]">
                <th className={HEAD}>سیگنال (از دادهٔ سرور)</th>
                <th className={HEAD}>وزن پیشنهادی شانس ممیزی</th>
              </tr>
            </thead>
            <tbody>
              <Row cells={['گزارش کاربر روی همان بازی', faNumber(4)]} />
              <Row cells={['ناهم‌خوانی ادعای مرورگر با بازبینی سرور', faNumber(3)]} />
              <Row cells={['تکرار client_id در بازی‌های زیاد', faNumber(2)]} />
              <Row cells={['بدون سیگنال', faNumber(1)]} />
            </tbody>
          </Table>
        </Section>

        <Section
          title="سهمیه و بودجهٔ موتور"
          hint="دو شمارندهٔ جدا: تعداد درخواست هر نفر، و ثانیهٔ CPU کل سایت."
        >
          <Table minWidth={560}>
            <thead>
              <tr className="border-b border-[#3f3b38]">
                <th className={HEAD}>مورد</th>
                <th className={HEAD}>مقدار</th>
              </tr>
            </thead>
            <tbody>
              <Row cells={['سقف حرکات هر بازی', `${faNumber(MAX_GAME_PLIES)} نیم‌حرکت`]} />
              <Row cells={['حداقل عمق تحلیل', faNumber(REVIEW_DEPTHS[0].depth)]} />
              <Row
                cells={['بودجهٔ روزانهٔ موتور (این سرور)', `${faNumber(ENGINE_DAILY_BUDGET_SECONDS)} ثانیه`]}
              />
              <Row
                cells={['سهم پلن رایگان از بودجه', `${faNumber(ENGINE_FREE_DAILY_BUDGET_SECONDS)} ثانیه`]}
              />
              <Row
                cells={['سهم رایگان وقتی هیچ پلن پولی فعال نیست', `${faNumber(ENGINE_DAILY_BUDGET_SECONDS)} ثانیه`]}
              />
            </tbody>
          </Table>
          <ul className="mt-2 space-y-1 text-[10px] leading-5 text-[#7f7a73]">
            <li>
              سهمیهٔ هر نفر در جدول <code>daily_usage</code> بر اساس هویت و روز تقویم
              تهران شمرده می‌شود؛ یک کلیک با شناسهٔ رویداد یکسان دو بار حساب نمی‌شود.
            </li>
            <li>
              بودجهٔ روزانه سقف همهٔ کاربران است و با هر جستجو از ثانیه‌های واقعی مصرف‌شده
              پر می‌شود؛ صف موتور اولویت دارد (پولی جلوتر) و هر منتظر مهلت صف دارد.
            </li>
            <li>
              سهم رایگان فقط وقتی جدا می‌شود که پلن پولی فعالی وجود داشته باشد؛ بدون آن،
              رایگان‌ها کل بودجهٔ روز را دارند.
            </li>
          </ul>
        </Section>

        <Section
          title="فیلتر محتوا"
          hint="یک لیست مشترک برای همهٔ متن‌هایی که کاربر می‌نویسد - در فایل src/lib/moderation/chat-filter.ts."
        >
          <ul className="space-y-1.5 text-[11px] leading-6 text-[#b9b5ae]">
            <li>
              <strong className="text-[#e8e2d4]">کجا اعمال می‌شود (سمت سرور، قبل از ذخیره):</strong>{' '}
              پیام چت بازی‌های آنلاین و دوستانه و رباتیک، چت کلاس درس، نام کاربری
              (ثبت‌نام، تغییر نام، ورود گوگل)، نام بازیکن در ساخت/ورود اتاق، نام و توضیح
              باشگاه، و نام و عنوان کلاس درس و نام شرکت‌کننده. هر فیلد تازه باید به همین
              لیست و به <code>tests/e2e/chat-filter-pure.spec.ts</code> اضافه شود.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">سه دسته:</strong> جنسی، توهین/فحش، و
              «ممنوعه» (نام‌ها و عنوان‌های مقامات سیاسی و مذهبی ایران و اصطلاحات دینی
              حساس مثل قرآن، پیامبر، اسلام، الله، مقدسات، و ارجاع به اسرائیل/صهیونیسم).
              هر دسته یک پیام یکسان برمی‌گرداند و نمی‌گوید کدام کلمه گرفت؛ وگرنه خود پیام
              راهنمای دور زدن لیست می‌شد.
            </li>
            <li>
              <strong className="text-[#e8e2d4]">نرمال‌سازی:</strong> ی/ك عربی به فارسی،
              حذف اعراب و کشیده و کاراکترهای صفرعرض و نشانه‌های جهت‌دهی، کوچک‌کردن لاتین،
              بازگرداندن leetspeak، حذف فاصله و نقطه‌گذاری برای تطبیق، فشرده‌کردن حروف
              تکراری («fuuuck» = «fuck») و چسباندن حروف جداشده («f u c k»).
            </li>
            <li>
              <strong className="text-[#e8e2d4]">محدودیت‌ها:</strong> لیست کلمه هیچ‌وقت
              کامل نیست؛ می‌شود دورش زد. متن‌های کوتاه و مشترک با کلمات عادی (مثل «کس»
              در «کسب و کار» یا «الله» در «انشالله») فقط به‌صورت کلمهٔ کامل گرفته می‌شوند
              تا گفتگوی عادی مسدود نشود. فیلتر لایهٔ حفاظتی است، نه تضمین.
            </li>
          </ul>
        </Section>

        <Section
          title="گزارش تخلف، سابقه و مسدودی"
          hint="چه چیزی از یک تخلف می‌ماند، چه چیزی نمی‌ماند، چه کسی می‌بیند و چه مدت."
        >
          <Table minWidth={680}>
            <thead>
              <tr className="border-b border-[#3f3b38]">
                <th className={HEAD}>جدول/مسیر</th>
                <th className={HEAD}>چه چیزی ذخیره می‌شود</th>
                <th className={HEAD}>نگهداری</th>
                <th className={HEAD}>دسترسی</th>
              </tr>
            </thead>
            <tbody>
              <Row
                cells={[
                  'game_chat',
                  'پیام‌های مجاز بازی: فرستنده، رنگ، نوع (متن/استیکر)، متن و زمان. حداکثر ۳۰ پیام آخر هر اتاق.',
                  'همراه تاریخ بازی',
                  'service_role و پنل مدیریت',
                ]}
              />
              <Row
                cells={[
                  'classroom_events',
                  'رخدادهای کلاس از جمله چت کلاس: فرستنده، متن، زمان.',
                  'همراه عمر کلاس',
                  'service_role و پنل مدیریت',
                ]}
              />
              <Row
                cells={[
                  'chat_reports',
                  'گزارش کاربر: متن گزارش‌شده (حداکثر ۳۰۰ نویسه)، نام گزارش‌دهنده و گزارش‌شده، دلیل، یادداشت اختیاری، وضعیت و بازبین. با حذف پیام اصلی، متن گزارش باقی می‌ماند.',
                  'حداکثر ۳۶۵ روز',
                  'service_role و مدیران دارای chat.view',
                ]}
              />
              <Row
                cells={[
                  'moderation_events',
                  'فقط: نشیمنگاه/حساب فرستنده، نام نمایشی، دسته (جنسی/توهین/ممنوعه)، نوع فیلد، اتاق و زمان. متن یا تصویر ردشده ذخیره نمی‌شود.',
                  '۱۸۰ روز',
                  'service_role و مدیران دارای chat.view',
                ]}
              />
              <Row
                cells={[
                  'online_play_bans',
                  'منع بازی: کلید بازیکن (شناسهٔ مرورگر یا حساب)، پایان منع، دلیل، زمان صدور و رفع.',
                  'تا رفع/پایان یا سابقهٔ اداری',
                  'service_role، ضدتقلب و پنل مدیریت',
                ]}
              />
            </tbody>
          </Table>
          <ul className="mt-2 space-y-1 text-[10px] leading-5 text-[#7f7a73]">
            <li>
              <strong className="text-[#b9b5ae]">چه چیزی ذخیره نمی‌شود:</strong> متن یا
              تصویری که فیلتر رد کرده. فقط دسته و هویت فرستنده ثبت می‌شود تا تکرار دیده
              شود، بدون ساختن نسخهٔ دوم همان محتوایی که فیلتر برای جلوگیری از آن وجود
              دارد.
            </li>
            <li>
              <strong className="text-[#b9b5ae]">چه کسی می‌بیند:</strong> هیچ‌کدام از این
              جدول‌ها grant عمومی ندارد (RLS روشن، دسترسی فقط service_role). در پنل،
              دیدن به مجوز <code>chat.view</code> و تغییر وضعیت/منع به{' '}
              <code>chat.manage</code> نیاز دارد.
            </li>
            <li>
              <strong className="text-[#b9b5ae]">اقدام مدیر در /admin/chat:</strong>{' '}
              دیدن متن گزارش‌شده و پیام زنده، تغییر وضعیت (بررسی‌شده/ردشده/اقدام‌شده)،
              حذف پیام و صدور منع بازی با دلیل اجباری. منع از همان جدولی است که ساخت و
              ورود اتاق بررسی می‌کنند.
            </li>
            <li>
              <strong className="text-[#b9b5ae]">مسیر اعتراض:</strong> بازیکن مسدود
              می‌تواند از صفحهٔ اعتراض درخواست بازبینی بدهد و مدیر در
              <code>/admin/players</code> تصمیم بگیرد.
            </li>
            <li>
              <strong className="text-[#b9b5ae]">مبنای حقوقی:</strong> اجرای سرویس، امنیت
              و پیشگیری از سوءاستفاده، و رعایت قوانین جمهوری اسلامی دربارهٔ محتوای
              کاربران؛ سابقه فقط هویت، دسته و زمان است، نه محتوا. این توضیح نظر حقوقی
              نیست و باید توسط مشاور حقوقی ایران بازبینی شود.
            </li>
          </ul>
        </Section>

        <Section title="داده‌ها و نگهداری" hint="چه چیزی ذخیره می‌شود و چه چیزی دوره‌ای پاک می‌شود.">
          <ul className="space-y-1.5 text-[11px] leading-6 text-[#b9b5ae]">
            <li>بازی‌ها و نتایج و تحلیل‌ها نگه داشته می‌شوند؛ بازی تمام‌شده تاریخ است.</li>
            <li>
              رویدادهای مرورگر (خطاها) ۳۰ روز، شمارنده‌های مصرف روزانه ۳۵ روز، و پاسخ‌های
              موتور طبق سیاست نگهداری خودشان پاک می‌شوند.
            </li>
            <li>
              سابقهٔ مسدودسازی فیلتر محتوا ۱۸۰ روز و گزارش‌های چت حداکثر ۳۶۵ روز، با
              توابع دسته‌ای <code>prune_moderation_events_batch</code> و{' '}
              <code>prune_chat_reports_batch</code> که در همان مسیر
              <code>/api/chess/prune</code> اجرا می‌شوند.
            </li>
            <li>
              نشست‌های آنلاین و اتاق‌های رهاشده با توابع نگه‌داری بسته/پاک‌سازی می‌شوند،
              نه با حذف تاریخ بازی‌های تمام‌شده.
            </li>
            <li>
              بکاپ‌ها از سمت هاست گرفته می‌شوند و وضعیتشان در پنل بکاپ دیده می‌شود.
            </li>
          </ul>
        </Section>
      </div>
    </AdminShell>
  )
}
