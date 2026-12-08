import type { Metadata } from 'next'

import {
  LegalLink,
  LegalList,
  LegalNav,
  LegalP,
  LegalPage,
  LegalSection,
} from '@/components/legal/legal-page'
import { SITE_LEGAL, SITE_LEGAL_UPDATED } from '@/lib/legal/site-legal'

export const metadata: Metadata = {
  title: 'حریم خصوصی | ChilliChess',
  description:
    'چه داده‌ای در ChilliChess ذخیره می‌شود، چرا، چه مدت، با چه کسی به اشتراک گذاشته می‌شود و چطور حذفش کنی.',
}

/**
 * The privacy policy the site is legally expected to carry. Every claim here
 * must match what the code does: if a stored field or a third party changes,
 * this page changes with it.
 */
export default function PrivacyPage() {
  return (
    <LegalPage
      title="حریم خصوصی"
      subtitle={`آخرین به‌روزرسانی: ${SITE_LEGAL_UPDATED}`}
      activeDestinationId="privacy"
      testId="privacy-page"
    >
      <LegalNav current="privacy" />

      <LegalSection title="خلاصه">
        <LegalP>
          این صفحه توضیح می‌دهد {SITE_LEGAL.brandFa} ({SITE_LEGAL.domain}) چه
          داده‌ای از تو ذخیره می‌کند، چرا، چه مدت نگه می‌دارد، چه کسی آن را
          می‌بیند و چطور می‌توانی حذفش کنی. با ساختن حساب یا استفاده از سایت،
          این سیاست را می‌پذیری.
        </LegalP>
        <LegalP>
          ما داده‌ات را نمی‌فروشیم و برای تبلیغات به دیگران نمی‌دهیم.
        </LegalP>
      </LegalSection>

      <LegalSection title="چه داده‌ای ذخیره می‌شود">
        <LegalP>بسته به اینکه چه بخشی از سایت را استفاده کنی:</LegalP>

        <h3 className="pt-1 text-sm font-bold text-slate-200">حساب و ورود</h3>
        <LegalList>
          <li>نام کاربری و هش رمز عبور؛ رمز خام هیچ‌وقت ذخیره نمی‌شود.</li>
          <li>
            اگر با گوگل وارد شوی: ایمیل، نام نمایشی و تصویر پروفایل که گوگل
            برمی‌گرداند.
          </li>
          <li>
            اگر با شماره تلفن ثبت‌نام کنی: شماره موبایل تأییدشده؛ برای ورود و
            برای اینکه یک شماره چند حساب نسازد.
          </li>
        </LegalList>

        <h3 className="pt-1 text-sm font-bold text-slate-200">فعالیت در سایت</h3>
        <LegalList>
          <li>
            بازی‌ها، حرکات، نتیجه، ریتینگ، پازل‌ها و آمار پروفایل.
          </li>
          <li>
            پیام‌های چت داخل بازی‌ها، عضویت باشگاه‌ها، اعلان‌ها و بازدیدهای
            صفحهٔ پروفایل.
          </li>
          <li>
            بازی‌های آنلاین روی سرور می‌مانند تا بتوانی نیمه‌کاره رهاکنی و
            بعداً ادامه بدهی.
          </li>
          <li>
            تصویر پروفایلی که آپلود می‌کنی در فضای ذخیره‌سازی سایت نگه داشته
            می‌شود و قبل از نمایش بررسی می‌شود.
          </li>
        </LegalList>

        <h3 className="pt-1 text-sm font-bold text-slate-200">کلاس درس</h3>
        <LegalList>
          <li>
            صدای (و تصویر) تو فقط به‌صورت هم‌زمان برای شرکت‌کنندگان همان کلاس
            پخش می‌شود، با اتصال مستقیم بین مرورگرها؛ ضبط یا ذخیره نمی‌شود.
          </li>
          <li>
            فقط رخدادهای متنی درس (حرکات تخته، پیام‌های چت، ورود و خروج) روی
            سرور ذخیره می‌شود.
          </li>
          <li>
            اگر با دوربین QR اتاق را اسکن کنی، تصویر دوربین ارسال یا ذخیره
            نمی‌شود.
          </li>
        </LegalList>

        <h3 className="pt-1 text-sm font-bold text-slate-200">
          همگام‌سازی با سایت‌های شطرنج
        </h3>
        <LegalList>
          <li>
            فقط وقتی خودت حساب لیچس یا چس‌کام را متصل کنی: نام کاربری آن سایت،
            بازی‌های واردشده و آمار همگام‌سازی.
          </li>
          <li>
            توکن دسترسی لیچس به‌صورت رمزگذاری‌شده نگه داشته می‌شود، نه خام. با
            قطع اتصال، دادهٔ اتصال حذف می‌شود.
          </li>
        </LegalList>

        <h3 className="pt-1 text-sm font-bold text-slate-200">دادهٔ فنی و خطاها</h3>
        <LegalList>
          <li>
            یک شناسهٔ تصادفی مرورگر در حافظهٔ محلی مرورگر، برای تشخیص همین
            مرورگر از مرورگر دیگر؛ این شناسه نام یا ایمیل نیست.
          </li>
          <li>
            خطاهای مرورگر و درخواست‌های ناموفق: مسیر صفحه (بدون نام کاربری)،
            شناسهٔ اتاق، متن خطا، نسخهٔ مرورگر و جزئیات فنی. این موارد پس از
            ۳۰ روز پاک می‌شوند.
          </li>
          <li>
            لاگ استاندارد دسترسی سرور، شامل نشانی IP، که برای امنیت و رفع
            اختلال استفاده می‌شود.
          </li>
        </LegalList>

        <h3 className="pt-1 text-sm font-bold text-slate-200">پرداخت</h3>
        <LegalP>
          پرداخت در درگاه شرکت ارائه‌دهندهٔ خدمات پرداخت انجام می‌شود. شماره
          کارت، رمز دوم و CVV2 هرگز به سرور ما نمی‌رسد و ذخیره نمی‌شود؛ ما فقط
          نتیجهٔ تراکنش و مبلغ را برای فعال‌سازی اشتراک می‌بینیم.
        </LegalP>
      </LegalSection>

      <LegalSection title="چه چیزی ذخیره نمی‌کنیم">
        <LegalList>
          <li>رمز عبور به‌صورت خام؛ فقط هش یک‌طرفه.</li>
          <li>کد پیامکی ورود به‌صورت خام؛ فقط هش آن، که ۲ دقیقه اعتبار دارد.</li>
          <li>شماره کارت بانکی، رمز دوم یا CVV2.</li>
          <li>دفترچه تلفن، موقعیت مکانی دقیق یا داده‌ای از برنامه‌های دیگر گوشی.</li>
        </LegalList>
      </LegalSection>

      <LegalSection title="چرا این داده‌ها را داریم">
        <LegalList>
          <li>
            <span className="text-slate-200">اجرای سرویس:</span> ساختن حساب،
            انجام بازی، تاریخچه، تحلیل، اشتراک و همگام‌سازی.
          </li>
          <li>
            <span className="text-slate-200">امنیت و جلوگیری از تقلب:</span>{' '}
            تشخیص حساب‌های تکراری، حمله و بازی ناعادلانه.
          </li>
          <li>
            <span className="text-slate-200">پشتیبانی و رفع خطا:</span> پیدا
            کردن خرابی‌ها از روی خطاهای مرورگر.
          </li>
          <li>
            <span className="text-slate-200">الزام قانونی:</span> پاسخ به مراجع
            قضایی و سوابق مالیاتی و مالی.
          </li>
        </LegalList>
      </LegalSection>

      <LegalSection title="کوکی‌ها و حافظهٔ مرورگر">
        <LegalList>
          <li>
            کوکی نشست ورود (فقط برای خواندن توسط سرور) تا در سایت وارد بمانی.
          </li>
          <li>
            کوکی موقت وضعیت اتصال به لیچس/چس‌کام، فقط در جریان همان اتصال.
          </li>
          <li>کوکی ورود مدیر، فقط برای پنل مدیریت.</li>
          <li>
            حافظهٔ محلی مرورگر: شناسهٔ تصادفی مرورگر، تم، تنظیمات صدا، نام
            کاربری ذخیره‌شده و کلید مهمان.
          </li>
        </LegalList>
        <LegalP>
          با پاک کردن کوکی‌ها و دادهٔ سایت در تنظیمات مرورگر، همهٔ این‌ها حذف
          می‌شوند (و از حساب خارج می‌شوی). ما کوکی تبلیغاتی یا ردیاب بین‌سایتی
          نداریم.
        </LegalP>
      </LegalSection>

      <LegalSection title="چه کسانی داده را دریافت می‌کنند">
        <LegalList>
          <li>
            <span className="text-slate-200">گوگل:</span> فقط اگر با گوگل وارد
            شوی.
          </li>
          <li>
            <span className="text-slate-200">لیچس و چس‌کام:</span> فقط اگر
            حسابشان را متصل کنی.
          </li>
          <li>
            <span className="text-slate-200">شرکت پیامک:</span> شمارهٔ تلفنت،
            برای ارسال کد ورود.
          </li>
          <li>
            <span className="text-slate-200">درگاه پرداخت و بانک:</span> برای
            انجام و تسویهٔ پرداخت.
          </li>
          <li>
            <span className="text-slate-200">زیرساخت:</span> میزبانی روی ابر
            آروان و پایگاه داده روی سرویس Supabase؛ دسترسی فقط برای نگهداری.
          </li>
          <li>
            <span className="text-slate-200">مراجع قانونی:</span> فقط با حکم یا
            الزام قانونی.
          </li>
        </LegalList>
      </LegalSection>

      <LegalSection title="چه مدت نگه داشته می‌شود">
        <LegalList>
          <li>خطاهای مرورگر: ۳۰ روز، سپس حذف.</li>
          <li>کدهای پیامکی: حداکثر ۲۴ ساعت.</li>
          <li>نشست ورود: تا خروج یا انقضا.</li>
          <li>
            حساب و داده‌هایش (بازی‌ها، چت، پروفایل): تا وقتی حساب وجود دارد یا
            تا درخواست حذف بدهی. با حذف حساب، سابقهٔ بازی‌ها برای درستی
            تاریخچهٔ حریفان با نام «بازیکن حذف‌شده» بینام می‌شود.
          </li>
          <li>
            سوابق تراکنش: تا مدتی که قوانین مالی و بانکی برای پاسخ‌گویی لازم
            می‌دانند.
          </li>
        </LegalList>
      </LegalSection>

      <LegalSection title="امنیت">
        <LegalP>
          ارتباط سایت روی HTTPS است، رمزها هش می‌شوند، توکن اتصال لیچس
          رمزگذاری می‌شود و دسترسی به داده‌ها محدود به افرادی است که برای
          ادارهٔ سرویس لازم دارند.
        </LegalP>
      </LegalSection>

      <LegalSection title="حقوق تو و چطور اعمالش کنی">
        <LegalList>
          <li>دیدن داده‌هایت و گرفتن نسخه از آن‌ها.</li>
          <li>اصلاح اطلاعات پروفایل از صفحهٔ تنظیمات.</li>
          <li>حذف حساب و داده‌های مرتبط با درخواست از ایمیل پشتیبانی.</li>
          <li>لغو اشتراک یا تمدید نکردن آن.</li>
        </LegalList>
        <LegalP>
          درخواست را از ایمیل ثبت‌شده در حساب به{' '}
          <a
            href={`mailto:${SITE_LEGAL.email}`}
            className="text-cyan-300 transition hover:text-cyan-200"
          >
            {SITE_LEGAL.email}
          </a>{' '}
          بفرست و نام کاربری‌ات را بنویس. حداکثر ۳۰ روز پاسخ می‌دهیم. با حذف
          حساب، داده‌های اصلی پاک می‌شوند؛ ممکن است سوابق مالیاتی یا تراکنشی یا
          چیزی که برای دفاع حقوقی لازم است، طبق قانون بیشتر بماند.
        </LegalP>
      </LegalSection>

      <LegalSection title="کودکان">
        <LegalP>
          اگر زیر ۱۸ سال داری، فقط با اجازهٔ والد یا سرپرست قانونی از سایت
          استفاده کن. برای کودکان زیر ۱۳ سال حساب نمی‌سازیم و اگر چنین حسابی
          شناسایی شود، حذف می‌شود.
        </LegalP>
      </LegalSection>

      <LegalSection title="تغییرات این سیاست">
        <LegalP>
          اگر روش پردازش داده تغییر کند، همین صفحه به‌روز می‌شود و تاریخ بالای
          آن عوض می‌شود. نسخهٔ همیشه معتبر همین صفحهٔ سایت است.
        </LegalP>
      </LegalSection>

      <LegalSection title="تماس">
        <LegalP>
          پرسش دربارهٔ داده‌ها: <LegalLink href="/contact">صفحهٔ تماس با ما</LegalLink>{' '}
          یا ایمیل{' '}
          <a
            href={`mailto:${SITE_LEGAL.email}`}
            className="text-cyan-300 transition hover:text-cyan-200"
          >
            {SITE_LEGAL.email}
          </a>
          . شرایط خرید و بازگشت وجه در صفحهٔ{' '}
          <LegalLink href="/terms">شرایط خرید</LegalLink> آمده است.
        </LegalP>
      </LegalSection>
    </LegalPage>
  )
}
