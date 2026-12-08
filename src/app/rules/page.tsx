import Link from 'next/link'
import type { Metadata } from 'next'

import { PageRail } from '@/components/home/page-rail'

export const metadata: Metadata = {
  title: 'قوانین | ChilliChess',
  description: 'قوانین حساب، بازی منصفانه، پلن‌ها، سهمیه‌ها و داده‌ها در ChilliChess.',
}

/**
 * The rules page: the product rules that used to live only in code comments and
 * chats, in one place the reader can actually reach. It states how the service
 * behaves today; numbers that the code owns (plan quotas, class seats) are written
 * as "current" because they can change with a plan change.
 */
export default function RulesPage() {
  return (
    <main
      className="flex min-h-screen flex-col bg-[#080D1E] text-[#f0f0f0] lg:flex-row"
      data-testid="rules-page"
    >
      <PageRail activeDestinationId="rules" />

      <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
        <header className="flex items-center justify-between gap-3">
          <h1 className="text-xl font-bold text-slate-100">قوانین استفاده</h1>
          <Link
            href="/"
            data-testid="rules-back-btn"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-cyan-400 px-3 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-300"
          >
            بازگشت
          </Link>
        </header>

        <div className="mt-4 flex flex-wrap gap-2 text-xs">
          <Link
            href="/privacy"
            className="rounded-full border border-[#3A3A3A] bg-[#1B1B1B] px-3 py-1.5 text-slate-300 transition hover:border-cyan-400/60 hover:text-cyan-200"
          >
            حریم خصوصی
          </Link>
          <Link
            href="/terms"
            className="rounded-full border border-[#3A3A3A] bg-[#1B1B1B] px-3 py-1.5 text-slate-300 transition hover:border-cyan-400/60 hover:text-cyan-200"
          >
            شرایط خرید و بازگشت وجه
          </Link>
          <Link
            href="/contact"
            className="rounded-full border border-[#3A3A3A] bg-[#1B1B1B] px-3 py-1.5 text-slate-300 transition hover:border-cyan-400/60 hover:text-cyan-200"
          >
            تماس با ما
          </Link>
        </div>

        <section className="mt-6 space-y-3">
          <h2 className="text-base font-bold text-slate-100">حساب کاربری</h2>
          <p className="text-sm leading-7 text-slate-400">
            بازی بدون حساب هم ممکن است، ولی تاریخچه، همگام‌سازی و اشتراک به حساب نیاز
            دارند. هر نفر یک حساب دارد؛ ساختن حساب‌های تکراری برای دور زدن سهمیه یا
            محدودیت‌ها مجاز نیست و ممکن است به محدودیت حساب برسد.
          </p>
        </section>

        <section className="mt-6 space-y-3">
          <h2 className="text-base font-bold text-slate-100">بازی منصفانه</h2>
          <p className="text-sm leading-7 text-slate-400">
            در بازی‌های رتبه‌دار استفاده از موتور شطرنج یا کمک بیرونی ممنوع است. بازی‌ها
            بررسی می‌شوند و ممکن است نشان بررسی، هشدار یا محدودیت بازی دریافت کنند. اگر
            فکر می‌کنی اشتباهی رخ داده، از صفحهٔ اعتراض (appeal) درخواست بازبینی بده.
          </p>
          <p className="text-sm leading-7 text-slate-400">
            بازی با ربات بدون ساعت و بدون تأثیر بر رتبه است؛ ربات حریف تمرینی است، نه
            بازی رتبه‌دار.
          </p>
        </section>

        <section className="mt-6 space-y-3">
          <h2 className="text-base font-bold text-slate-100">پلن‌ها و سهمیه‌ها</h2>
          <p className="text-sm leading-7 text-slate-400">
            پلن‌های پولی تعداد تحلیل و کلید روزانهٔ بیشتری می‌دهند (فعلاً: رایگان ۱ و با
            ورود گوگل ۳، برنزی ۵، نقره‌ای ۶، طلایی ۸). علاوه بر سهمیهٔ هر نفر، کل سایت
            یک بودجهٔ روزانهٔ ثانیهٔ موتور دارد؛ مصرف رایگان‌ها از این بودجه سهم محدودی
            دارد تا ظرفیت برای پلن‌های پولی بماند.
          </p>
          <p className="text-sm leading-7 text-slate-400">
            عمق تحلیل را کاربر انتخاب نمی‌کند: سرور آن را از سقف پلن، طول بازی و بودجهٔ
            باقی‌ماندهٔ روز انتخاب می‌کند و همیشه عمیق‌ترین عمقی که در آن شرایط ممکن است
            را اجرا می‌کند. اگر حین تحلیل عجله داشته باشی، می‌توانی «سریع‌تر» را بزنی تا
            یک پله از عمق کم شود.
          </p>
          <p className="text-sm leading-7 text-slate-400">
            قیمت‌های فعلی در صفحهٔ «قیمت» است و ممکن است با تغییر پلن‌ها عوض شود.
          </p>
        </section>

        <section className="mt-6 space-y-3">
          <h2 className="text-base font-bold text-slate-100">همگام‌سازی</h2>
          <p className="text-sm leading-7 text-slate-400">
            می‌توانی حساب لیچس یا چس‌کام خود را متصل کنی. بازی‌های واردشده برای آمار و
            تاریخچه استفاده می‌شوند و اگر ادغام رتبه روشن باشد، رتبهٔ همان سایت مبنای
            نمایش تو می‌شود.
          </p>
        </section>

        <section className="mt-6 space-y-3">
          <h2 className="text-base font-bold text-slate-100">کلاس درس</h2>
          <p className="text-sm leading-7 text-slate-400">
            ظرفیت هر کلاس به پلن بستگی دارد (فعلاً از ۸ نفر در رایگان تا ۴۰ نفر در
            طلایی). تخته، چت و تماس صوتی/تصویری برای همه باز است و تفاوت پلن‌ها فقط
            ظرفیت نفرات است؛ تماس هم‌زمان حداکثر ۱۶ نفر است که محدودیت فنی است، نه پلن.
          </p>
        </section>

        <section className="mt-6 space-y-3">
          <h2 className="text-base font-bold text-slate-100">داده‌ها</h2>
          <p className="text-sm leading-7 text-slate-400">
            بازی‌ها و نتایج روی سرور نگه داشته می‌شوند تا بازی را ببندی و بعداً ادامه بدهی.
            خطاهای مرورگر و درخواست‌های ناموفق برای رفع اشکال ثبت می‌شوند و داده‌های
            موقت دوره‌ای پاک می‌شوند.
          </p>
        </section>

        <section className="mt-6 space-y-3">
          <h2 className="text-base font-bold text-slate-100">تغییر قوانین</h2>
          <p className="text-sm leading-7 text-slate-400">
            این قوانین با تغییر محصول به‌روز می‌شوند؛ نسخهٔ همیشه به‌روز همین صفحه است.
          </p>
        </section>
      </div>
    </main>
  )
}
