import type { Metadata } from 'next'

import {
  LegalLink,
  LegalList,
  LegalNav,
  LegalP,
  LegalPage,
  LegalSection,
} from '@/components/legal/legal-page'
import { SITE_LEGAL } from '@/lib/legal/site-legal'

export const metadata: Metadata = {
  title: 'تماس با ما | ChilliChess',
  description:
    'راه‌های تماس با ChilliChess: ایمیل پشتیبانی و اطلاعات فروشنده برای پیگیری سفارش، بازگشت وجه و گزارش.',
}

/**
 * The contact page eNamad and buyers expect: a reachable seller identity next
 * to the support routes. Phone and address render only when real values exist
 * in `SITE_LEGAL`; a fake number would be worse than none.
 */
export default function ContactPage() {
  return (
    <LegalPage
      title="تماس با ما"
      subtitle="پشتیبانی، پیگیری سفارش و اطلاعات فروشنده"
      activeDestinationId="contact"
      testId="contact-page"
    >
      <LegalNav current="contact" />

      <LegalSection title="ایمیل (راه اصلی)">
        <LegalP>
          تنها کانال رسمی پشتیبانی، ایمیل است. پیام‌ها معمولاً در روزهای کاری
          همان روز بررسی می‌شوند.
        </LegalP>
        <a
          href={`mailto:${SITE_LEGAL.email}`}
          className="mt-1 inline-flex items-center gap-2 rounded-full bg-cyan-400 px-4 py-2 text-sm font-bold text-slate-950 transition hover:bg-cyan-300"
        >
          {SITE_LEGAL.email}
        </a>
        <LegalP>
          برای اینکه سریع‌تر جواب بگیری، نام کاربری سایت، مرورگر، و اگر مربوط
          به پرداخت است، شمارهٔ پیگیری تراکنش را بنویس. برای خرابی صفحات، عکس
          یا متن خطا هم کمک می‌کند.
        </LegalP>
      </LegalSection>

      <LegalSection title="اطلاعات فروشنده">
        <LegalList>
          <li>نام تجاری: {SITE_LEGAL.brandFa} ({SITE_LEGAL.brand})</li>
          <li>دامنه: {SITE_LEGAL.domain}</li>
          <li>ایمیل: {SITE_LEGAL.email}</li>
          {SITE_LEGAL.phone ? <li>تلفن: {SITE_LEGAL.phone}</li> : null}
          {SITE_LEGAL.address ? <li>نشانی: {SITE_LEGAL.address}</li> : null}
          {SITE_LEGAL.postalCode ? (
            <li>کد پستی: {SITE_LEGAL.postalCode}</li>
          ) : null}
        </LegalList>
      </LegalSection>

      <LegalSection title="پیگیری‌های رایج">
        <LegalList>
          <li>
            <LegalLink href="/support">پشتیبانی و پرسش‌های رایج</LegalLink>:
            بازی نیمه‌کاره، همگام‌سازی، تنظیمات.
          </li>
          <li>
            <LegalLink href="/appeal">اعتراض به مسدودی حساب</LegalLink>.
          </li>
          <li>
            <LegalLink href="/terms#refund">شرایط لغو و بازگشت وجه</LegalLink>.
          </li>
          <li>
            <LegalLink href="/privacy">حریم خصوصی</LegalLink>: چه داده‌ای نگه
            داشته می‌شود و چطور حذفش کنی.
          </li>
          <li>
            <LegalLink href="/rules">قوانین استفاده</LegalLink>.
          </li>
        </LegalList>
      </LegalSection>

      <LegalSection title="پاسخ‌گویی رسمی">
        <LegalP>
          برای درخواست‌های حقوقی، حذف داده یا گزارش محتوا، از همان ایمیل
          پشتیبانی استفاده کن؛ درخواست‌ها ثبت و پیگیری می‌شوند.
        </LegalP>
      </LegalSection>
    </LegalPage>
  )
}
