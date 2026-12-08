import Link from 'next/link'
import type { Metadata } from 'next'

import { PageRail } from '@/components/home/page-rail'

export const metadata: Metadata = {
  title: 'پشتیبانی | ChilliChess',
  description: 'راه تماس با پشتیبانی ChilliChess و پاسخ پرسش‌های رایج.',
}

/** The address the sync pages already give as the site's contact. */
const SUPPORT_EMAIL = 'chilless.ir@gmail.com'

const FAQ = [
  {
    question: 'بازی‌ام نیمه‌کاره ماند؛ از دست رفت؟',
    answer:
      'بازی‌های آنلاین روی سرور نگه داشته می‌شوند. تا وقتی ساعت بازی تمام نشده، با همان حساب وارد شوید و از «بازی‌های من» ادامه دهید. بازی با ربات هم با بستن تب پاک نمی‌شود و دفعهٔ بعد پیشنهاد ادامه می‌شود.',
  },
  {
    question: 'همگام‌سازی با Lichess کار نمی‌کند.',
    answer:
      'اول از صفحهٔ «همگام سازی» دوباره تلاش کنید. اگر خطا ماند، نام کاربری سایت و نام حساب Lichess را برای پشتیبانی بفرستید تا سمت سرور بررسی شود.',
  },
  {
    question: 'چطور سطح پازل را عوض کنم؟',
    answer:
      'در «تنظیمات» بخش پازل، سطح دلخواه را انتخاب کنید. همان انتخاب دفعهٔ بعد که تب پازل را باز می‌کنید اعمال می‌شود؛ سؤال شروع هم دیگر پرسیده نمی‌شود.',
  },
  {
    question: 'رمز عبورم را عوض کنم یا نام کاربری‌ام را تغییر دهم.',
    answer:
      'از «پروفایل» وارد «مدیریت حساب» شوید. نام کاربری، تصویر پروفایل، رمز عبور و وضعیت آنلاین همان‌جا تغییر می‌کنند. حسابی که با Google ساخته شده رمزش را از خود Google عوض می‌کند.',
  },
]

export default function SupportPage() {
  return (
    <main
      className="flex min-h-screen flex-col bg-[#161616] text-[#f0f0f0] lg:flex-row"
      data-testid="support-page"
    >
      <PageRail activeDestinationId="support" />

      <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
        <header className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-100">پشتیبانی</h1>
            <p className="mt-1 text-xs text-slate-400">
              اگر جایی گیر کردید یا چیزی درست کار نکرد، بنویسید.
            </p>
          </div>
          <Link
            href="/"
            data-testid="support-back-btn"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-cyan-400 px-3 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-300"
          >
            بازگشت
          </Link>
        </header>

        <section
          className="mt-6 rounded-2xl border border-[#3A3A3A] bg-[#1B1B1B] p-4"
          data-testid="support-contact-section"
        >
          <h2 className="text-base font-semibold text-white">راه تماس</h2>
          <p className="mt-2 text-sm leading-7 text-slate-400">
            تنها راه پشتیبانی ایمیل است. پیام‌ها معمولاً در همان روز بررسی می‌شوند.
          </p>
          <a
            href={`mailto:${SUPPORT_EMAIL}`}
            data-testid="support-email-link"
            className="mt-3 inline-flex items-center gap-2 rounded-full bg-cyan-400 px-4 py-2 text-sm font-bold text-slate-950 transition hover:bg-cyan-300"
          >
            {SUPPORT_EMAIL}
          </a>
          <p className="mt-3 text-xs leading-6 text-slate-500">
            برای اینکه سریع‌تر جواب بگیرید، نام کاربری سایت، مرورگری که استفاده
            می‌کنید و توضیح کوتاه مشکل را بنویسید. اگر پیام خطایی دیدید یا صفحه
            عجیب شد، یک عکس هم ضمیمه کنید.
          </p>
          <p className="mt-3 text-xs leading-6 text-slate-500">
            پیگیری سفارش، لغو و بازگشت وجه در{' '}
            <Link href="/terms" className="text-cyan-300 transition hover:text-cyan-200">
              شرایط خرید
            </Link>{' '}
            و اطلاعات فروشنده و راه‌های تماس در{' '}
            <Link href="/contact" className="text-cyan-300 transition hover:text-cyan-200">
              تماس با ما
            </Link>{' '}
            آمده است.
          </p>
        </section>

        <section
          className="mt-4 rounded-2xl border border-[#3A3A3A] bg-[#1B1B1B] p-4"
          data-testid="support-faq-section"
        >
          <h2 className="text-base font-semibold text-white">پرسش‌های رایج</h2>
          <div className="mt-3 space-y-4">
            {FAQ.map((item) => (
              <div key={item.question}>
                <h3 className="text-sm font-bold text-slate-200">
                  {item.question}
                </h3>
                <p className="mt-1 text-sm leading-7 text-slate-400">
                  {item.answer}
                </p>
              </div>
            ))}
          </div>
        </section>

        <p className="mt-4 text-xs leading-6 text-slate-500">
          تنظیمات بازی و پازل را می‌توانید از{' '}
          <Link
            href="/settings"
            className="text-cyan-300 transition hover:text-cyan-200"
          >
            صفحهٔ تنظیمات
          </Link>{' '}
          عوض کنید.
        </p>
      </div>
    </main>
  )
}
