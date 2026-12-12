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
          <p className="text-sm leading-7 text-slate-400">
            هر بازی حداکثر ۲۰۰ حرکت (۴۰۰ نیم‌حرکت) ادامه دارد؛ اگر بازی به این سقف
            برسد، مساوی اعلام می‌شود.
          </p>
        </section>

        <section className="mt-6 space-y-3">
          <h2 className="text-base font-bold text-slate-100">پلن‌ها و سهمیه‌ها</h2>
          <p className="text-sm leading-7 text-slate-400">
            پلن‌های پولی تعداد تحلیل و کلید روزانهٔ بیشتری می‌دهند (فعلاً: رایگان ۳،
            برنزی ۵، نقره‌ای ۶، طلایی ۸). علاوه بر سهمیهٔ هر نفر، کل سایت
            یک بودجهٔ روزانهٔ ثانیهٔ موتور دارد و مصرف رایگان‌ها از آن سهم محدودی دارد تا
            ظرفیت برای پلن‌های پولی بماند. تا وقتی پلن پولی فعالی وجود ندارد، این سهم
            همان کل بودجهٔ روز است.
          </p>
          <p className="text-sm leading-7 text-slate-400">
            عمق تحلیل را کاربر انتخاب نمی‌کند: سامانه آن را از سقف پلن، طول بازی و
            بودجهٔ باقی‌ماندهٔ روز انتخاب می‌کند و همیشه عمیق‌ترین عمقی که در آن شرایط
            ممکن است را اجرا می‌کند. اگر حین تحلیل عجله داشته باشی، می‌توانی «سریع‌تر» را
            بزنی تا یک پله از عمق کم شود.
          </p>
          <p className="text-sm leading-7 text-slate-400">
            سقف تحلیل سمت سرور برای هر بازی در پلن رایگان ۲۰۰ حرکت (۴۰۰ نیم‌حرکت) و در
            پلن‌های پولی ۳۵۰ حرکت (۷۰۰ نیم‌حرکت) است؛ بازی طولانی‌تر از این سقف توسط
            سرور تحلیل نمی‌شود و پیام همان سقف نمایش داده می‌شود.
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
          <h2 className="text-base font-bold text-slate-100">گفتگو و محتوای کاربران</h2>
          <p className="text-sm leading-7 text-slate-400">
            چت بازی آنلاین، بازی با دوست، بازی با ربات و کلاس درس، و همچنین نام
            کاربری، نام بازیکن، نام و توضیح باشگاه و نام و عنوان کلاس، پیش از ذخیره
            با فیلتر محتوا بررسی می‌شوند. متن‌هایی که شامل الفاظ رکیک، محتوای جنسی یا
            توهین به مقدسات و مقامات باشد ذخیره نمی‌شوند و فرستنده پیام خطا می‌بیند.
          </p>
          <p className="text-sm leading-7 text-slate-400">
            وقتی متنی رد می‌شود، خود متن ذخیره نمی‌شود؛ فقط اینکه کدام حساب یا
            نشیمنگاه، در چه دسته‌ای، در کدام اتاق و چه زمانی آن را فرستاده ثبت
            می‌شود تا تکرار بررسی شود. این سابقه پس از ۱۸۰ روز پاک می‌شود.
          </p>
          <p className="text-sm leading-7 text-slate-400">
            هر کاربر می‌تواند پیام دیگری را از دکمهٔ گزارش زیر همان پیام گزارش کند.
            گزارش شامل متن گزارش‌شده، نام گزارش‌دهنده و گزارش‌شده است و فقط مدیران آن
            را می‌بینند؛ گزارش‌ها حداکثر یک سال نگه داشته می‌شوند. گزارش دروغ یا
            تکراری می‌تواند برای خود گزارش‌دهنده هم پیامد داشته باشد.
          </p>
          <ul className="space-y-2 text-sm leading-7 text-slate-400">
            <li>
              <span className="text-slate-200">چه چیزی فیلتر می‌شود:</span> چت بازی
              آنلاین، بازی با دوست، بازی با ربات و کلاس درس؛ نام کاربری؛ نام بازیکن؛
              نام و توضیح باشگاه؛ نام و عنوان کلاس درس. سه دسته مسدود است: محتوای
              جنسی، فحش و توهین، و مطالب مربوط به مقامات سیاسی/مذهبی و اصطلاحات دینی
              حساس. ارسال تصویر در چت وجود ندارد؛ استیکرها فقط از مجموعهٔ بستهٔ
              ایموجی و نماد شطرنج‌اند.
            </li>
            <li>
              <span className="text-slate-200">وقتی متنی رد می‌شود:</span> خود متن
              ذخیره نمی‌شود. فقط نشیمنگاه یا حساب فرستنده، دستهٔ محتوا، نوع فیلد، اتاق
              و زمان ثبت می‌شود تا تکرار دیده شود؛ این سابقه پس از ۱۸۰ روز پاک می‌شود
              و فقط مدیران مجاز آن را می‌بینند.
            </li>
            <li>
              <span className="text-slate-200">گزارش کاربران:</span> دکمهٔ گزارش زیر
              هر پیام. گزارش شامل متن گزارش‌شده (تا ۳۰۰ نویسه)، نام گزارش‌دهنده و
              گزارش‌شده، دلیل و زمان است و حداکثر یک سال نگه داشته می‌شود. گزارش دروغ
              یا تکراری می‌تواند برای خود گزارش‌دهنده هم پیامد داشته باشد.
            </li>
            <li>
              <span className="text-slate-200">بررسی و پیامد:</span> مدیران گزارش‌ها
              را بررسی می‌کنند و می‌توانند پیام را حذف یا برای بازیکن منع بازی صادر
              کنند. منع با شناسهٔ مرورگر یا حساب است و در ساخت و ورود اتاق بررسی
              می‌شود. تخلف مکرر یا جدی می‌تواند به منع طولانی منجر شود؛ اگر فکر می‌کنی
              اشتباهی رخ داده، از صفحهٔ اعتراض درخواست بازبینی بده.
            </li>
            <li>
              <span className="text-slate-200">مسئولیت محتوا:</span> پیامی که
              می‌فرستی مسئولیتش با توست. فیلتر یک لایهٔ حفاظتی است و ضمانت کامل نیست:
              اگر محتوایی دیدی که نباید، آن را گزارش کن.
            </li>
          </ul>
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
