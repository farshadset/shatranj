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
  title: 'شرایط خرید، لغو و بازگشت وجه | ChilliChess',
  description:
    'شرایط استفاده از ChilliChess، خرید اشتراک، حق انصراف هفت‌روزه، لغو و بازگشت وجه طبق قانون تجارت الکترونیکی.',
}

/**
 * The purchase terms. The withdrawal and refund text follows articles 33 to
 * 39 of the Electronic Commerce Act: the seven-business-day right of
 * withdrawal for services runs from the day the contract is concluded and
 * the received amount is returned without penalty.
 */
export default function TermsPage() {
  return (
    <LegalPage
      title="شرایط خرید، لغو و بازگشت وجه"
      subtitle={`آخرین به‌روزرسانی: ${SITE_LEGAL_UPDATED}`}
      activeDestinationId="terms"
      testId="terms-page"
    >
      <LegalNav current="terms" />

      <div className="mt-5 rounded-2xl border border-[#3A3A3A] bg-[#1B1B1B] p-4">
        <h2 className="text-base font-semibold text-white">
          خلاصهٔ بازگشت وجه
        </h2>
        <LegalList>
          <li>
            تا ۷ روز کاری از خرید اشتراک، بدون دلیل و بدون جریمه می‌توانی
            انصراف بدهی و کل مبلغ پرداختی برمی‌گردد.
          </li>
          <li>
            درخواست را با ایمیل، همراه با نام کاربری و شمارهٔ پیگیری تراکنش
            بفرست؛ برگشت به همان حساب/روش پرداخت انجام می‌شود.
          </li>
          <li>
            اگر سرویس از طرف ما قطع شود یا نتوانیم ارائه کنیم، مبلغ باقی‌مانده
            برمی‌گردد.
          </li>
          <li>
            بعد از ۷ روز، مبلغ دورهٔ جاری برگشت ندارد، ولی می‌توانی تمدید نکنی.
          </li>
        </LegalList>
        <LegalP>
          جزئیات و استثناها در بخش{' '}
          <LegalLink href="/terms#refund">بازگشت وجه</LegalLink> آمده است.
        </LegalP>
      </div>

      <LegalSection title="این شرایط چیست">
        <LegalP>
          این صفحه قرارداد استفاده از {SITE_LEGAL.brandFa} و شرایط خرید
          اشتراک است. با ساخت حساب یا خرید پلن، آن را می‌پذیری. قوانین بازی
          منصفانه و حساب در صفحهٔ <LegalLink href="/rules">قوانین</LegalLink> و
          داده‌ها در <LegalLink href="/privacy">حریم خصوصی</LegalLink> آمده
          است.
        </LegalP>
      </LegalSection>

      <LegalSection title="فروشنده">
        <LegalList>
          <li>نام تجاری: {SITE_LEGAL.brandFa} ({SITE_LEGAL.brand})</li>
          <li>دامنه: {SITE_LEGAL.domain}</li>
          <li>
            ایمیل:{' '}
            <a
              href={`mailto:${SITE_LEGAL.email}`}
              className="text-cyan-300 transition hover:text-cyan-200"
            >
              {SITE_LEGAL.email}
            </a>
          </li>
          {SITE_LEGAL.phone ? <li>تلفن: {SITE_LEGAL.phone}</li> : null}
          {SITE_LEGAL.address ? <li>نشانی: {SITE_LEGAL.address}</li> : null}
          {SITE_LEGAL.postalCode ? (
            <li>کد پستی: {SITE_LEGAL.postalCode}</li>
          ) : null}
        </LegalList>
      </LegalSection>

      <LegalSection title="حساب کاربری">
        <LegalList>
          <li>
            برای استفاده از اشتراک و تاریخچه، به حساب نیاز داری. هر نفر یک
            حساب دارد؛ ساختن حساب تکراری برای دور زدن سهمیه یا محدودیت مجاز
            نیست.
          </li>
          <li>واقعیت کد ملی و شماره‌ای که ثبت می‌کنی باید متعلق به خودت باشد.</li>
          <li>امنیت رمز و حساب به عهدهٔ توست؛ رمزت را به کسی نده.</li>
          <li>اگر زیر ۱۸ سال داری، با اجازهٔ والد یا سرپرست قانونی.</li>
        </LegalList>
      </LegalSection>

      <LegalSection title="سرویس و پلن‌ها">
        <LegalList>
          <li>
            سرویس: شطرنج آنلاین، تحلیل، پازل، آموزش، کلاس درس، باشگاه و
            اخبار.
          </li>
          <li>
            پلن‌های پولی سهمیه و امکانات بیشتری می‌دهند؛ فهرست و قیمت روز در
            صفحهٔ <LegalLink href="/pricing">قیمت</LegalLink> است.
          </li>
          <li>
            ویژگی‌های سرویس تغییر می‌کنند؛ آنچه هنگام خرید به تو نشان داده
            می‌شود ملاک همان خرید است.
          </li>
        </LegalList>
      </LegalSection>

      <LegalSection title="قیمت و پرداخت">
        <LegalList>
          <li>قیمت‌ها به تومان و شامل همان چیزی است که هنگام پرداخت نمایش داده می‌شود.</li>
          <li>
            پرداخت از طریق درگاه بانکی انجام می‌شود؛ شماره کارت و رمز دوم نزد
            ما ذخیره نمی‌شود.
          </li>
          <li>
            اشتراک برای دورهٔ اعلام‌شده فعال می‌شود. اگر تمدید خودکار برای
            پلنی فعال باشد، در صفحهٔ خرید صریحاً اعلام می‌شود و می‌توانی قبل از
            تمدید لغو کنی.
          </li>
          <li>
            اگر مبلغ کم شد ولی اشتراک فعال نشد، با نام کاربری و شمارهٔ پیگیری
            همراه با رسید پیام بده؛ بعد از بررسی، فعال می‌کنیم یا کامل برمی‌گردانیم.
          </li>
        </LegalList>
      </LegalSection>

      <LegalSection title="بازگشت وجه و حق انصراف" id="refund">
        <LegalP>
          طبق مواد ۳۷ و ۳۸ قانون تجارت الکترونیکی، در معاملهٔ از راه دور
          حداقل ۷ روز کاری حق انصراف داری.
        </LegalP>
        <LegalList>
          <li>
            مهلت برای خدمات از تاریخ خرید (انعقاد قرارداد) شروع می‌شود.
          </li>
          <li>بدون جریمه و بدون نیاز به اعلام دلیل؛ عین مبلغ دریافتی برمی‌گردد.</li>
          <li>
            درخواست را از ایمیل حساب به {SITE_LEGAL.email} با نام کاربری و
            شمارهٔ پیگیری تراکنش بفرست.
          </li>
          <li>
            برگشت به همان روش/حساب پرداخت انجام می‌شود و در اسرع وقت، حداکثر
            ۷ روز کاری پس از تأیید، پیگیری می‌شود.
          </li>
          <li>
            اگر مبلغی را با تخفیف پرداخت کرده باشی، همان مبلغ پرداختی برمی‌گردد.
          </li>
          <li>
            اگر سرویس را به هر دلیلی نتوانیم ارائه کنیم یا قطع شود، مبلغ
            دورهٔ باقی‌مانده برمی‌گردد (ماده ۳۹ قانون تجارت الکترونیکی).
          </li>
          <li>
            بعد از پایان مهلت ۷ روزه، مبلغ دورهٔ جاری برگشت ندارد مگر خرابی از
            طرف ما باشد؛ اما می‌توانی تمدید نکنی.
          </li>
        </LegalList>
        <LegalP>
          مواردی که قانون برای برخی خدمات استثنا کرده ممکن است در آیین‌نامه
          متفاوت باشد؛ در صورت اختلاف، حقوق قانونی تو بر این متن مقدم است.
        </LegalP>
      </LegalSection>

      <LegalSection title="لغو اشتراک">
        <LegalList>
          <li>
            لغو به معنی توقف اشتراک برای ادامهٔ دوره نیست؛ اشتراک تا پایان
            دورهٔ پرداخت‌شده استفاده می‌شود و تمدید نمی‌شود.
          </li>
          <li>
            اگر تمدید خودکار فعال باشد، لغو تا ۴۸ ساعت قبل از تمدید اعمال
            می‌شود.
          </li>
          <li>حق انصراف هفت‌روزهٔ بالا با لغو اشتراک منافات ندارد.</li>
        </LegalList>
      </LegalSection>

      <LegalSection title="استفادهٔ مجاز و موارد ممنوع">
        <LegalList>
          <li>استفادهٔ شخصی، بدون فروش مجدد حساب یا امکانات.</li>
          <li>
            تقلب در بازی رتبه‌دار (موتور، کمک بیرونی، همکاری چند حساب) ممنوع
            است.
          </li>
          <li>
            تلاش برای نفوذ، بار زیاد، استخراج داده، دور زدن محدودیت‌ها یا سهمیه.
          </li>
          <li>
            محتوای توهین‌آمیز، خشونت‌آمیز، مجرمانه یا نقض حقوق دیگران در چت و
            باشگاه‌ها ممنوع است.
          </li>
        </LegalList>
      </LegalSection>

      <LegalSection title="محتوای کاربران و گزارش تخلف">
        <LegalP>
          پیام‌هایی که می‌نویسی مال خودت است، ولی برای نمایش در سایت مجوز
          محدود می‌دهی. محتوای خلاف قوانین بالا را می‌توانیم حذف کنیم. برای
          گزارش، با ایمیل پشتیبانی همراه با اتاق/نام کاربری پیام بده.
        </LegalP>
      </LegalSection>

      <LegalSection title="تعلیق و مسدودی حساب">
        <LegalList>
          <li>در صورت نقض این شرایط یا قوانین بازی منصفانه، حساب ممکن است محدود یا مسدود شود.</li>
          <li>در صورت امکان، دلیل اعلام می‌شود و از صفحهٔ <LegalLink href="/appeal">اعتراض</LegalLink> می‌توانی درخواست بازبینی بدهی.</li>
          <li>مسدودی به دلیل تقلب، حق بازگشت وجه را از بین نمی‌برد اگر قانون آن را داده باشد.</li>
        </LegalList>
      </LegalSection>

      <LegalSection title="مالکیت فکری">
        <LegalP>
          کد، طراحی، برند {SITE_LEGAL.brandFa} و محتوای سایت متعلق به ماست و
          با خرید اشتراک، فقط حق استفادهٔ شخصی از سرویس را می‌گیری، نه مالکیت
          آن را. مهره‌ها و منابعی که مجوز جداگانه دارند، در صفحهٔ{' '}
          <LegalLink href="/about">درباره ما</LegalLink> معرفی شده‌اند.
        </LegalP>
      </LegalSection>

      <LegalSection title="در دسترس بودن سرویس">
        <LegalP>
          برای اینکه همیشه در دسترس باشد تلاش می‌کنیم، ولی قطعی، نگهداری یا
          اختلال شبکه ممکن است پیش بیاید. اگر قطعی طولانی شود، طبق بخش بازگشت
          وجه جبران می‌شود.
        </LegalP>
      </LegalSection>

      <LegalSection title="محدودیت مسئولیت">
        <LegalP>
          مسئولیت ما برای خسارت مرتبط با سرویس، در حدی که قانون اجازه می‌دهد،
          به مبلغی که برای همان دوره پرداخت کرده‌ای محدود است. این محدودیت
          شامل تقصیر عمدی و مواردی که قانون منع کرده نمی‌شود، و شروط غیرمنصفانه
          به ضرر تو (ماده ۴۶ قانون تجارت الکترونیکی) بی‌اثر است.
        </LegalP>
      </LegalSection>

      <LegalSection title="تغییر این شرایط">
        <LegalP>
          با تغییر سرویس یا قوانین، این صفحه به‌روز می‌شود. تغییر مهمی که به
          زیان خریدهای قبلی باشد، روی همان خرید اثر نمی‌کند و در صورت تغییر
          مؤثر، از طریق سایت اطلاع داده می‌شود.
        </LegalP>
      </LegalSection>

      <LegalSection title="قانون حاکم و حل اختلاف">
        <LegalP>
          قانون جمهوری اسلامی ایران حاکم است. اول با پشتیبانی مطرح کن؛ اگر حل
          نشد، مرجع رسیدگی دادگاه صالح خواهد بود و سازمان‌های حمایت از حقوق
          مصرف‌کننده هم می‌توانند میانجی باشند.
        </LegalP>
      </LegalSection>

      <LegalSection title="تماس">
        <LegalP>
          سفارش، لغو، بازگشت وجه یا هر پرسش: <LegalLink href="/contact">تماس با ما</LegalLink>{' '}
          یا ایمیل{' '}
          <a
            href={`mailto:${SITE_LEGAL.email}`}
            className="text-cyan-300 transition hover:text-cyan-200"
          >
            {SITE_LEGAL.email}
          </a>
          .
        </LegalP>
      </LegalSection>
    </LegalPage>
  )
}
