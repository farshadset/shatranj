"use client";

import Image from "next/image";
import Link from "next/link";

import { PageRail } from "@/components/home/page-rail";
import { PublicDiscountCodes } from "@/components/pricing/public-discount-codes";
import { showAppToast } from "@/components/ui/app-toast";
import { toPersianDigits } from "@/lib/news/format";
import type { PublicDiscountCode } from "@/lib/discounts/types";
import {
  effectiveToman,
  isDiscountActive,
  type PaidPlanId,
  type PlanPrice,
} from "@/lib/plans/prices";

interface PricingPlan {
  id: string;
  planId: PaidPlanId;
  name: string;
  tagline: [string, string];
  cta: string;
  featured?: boolean;
  features: string[];
}

/**
 * The paid plans, as the plan table actually reads.
 *
 * Every line is one entitlement in `src/lib/plans/entitlements.ts`: the daily
 * counters, the review and key depths, how many accounts can be synced and how
 * much of their history, live sync, the history window and the classroom seats.
 * A line that is not an entitlement does not belong here, or the page promises
 * something no code enforces.
 */
const PLANS: PricingPlan[] = [
  {
    id: "paid-1",
    planId: "bronze",
    name: "برنزی",
    tagline: ["برای بازیکنانی که", "در حال پیشرفت‌اند"],
    cta: "انتخاب برنزی",
    features: [
      "تحلیل تا عمق ۱۲",
      "۵ تحلیل در روز",
      "۵ کلید در روز",
      "همگام‌سازی یک حساب (۱۰۰۰ بازی آخر)",
      "آمار بازی تمام دوره",
      "کلاس درس تا ۱۵ نفر",
    ],
  },
  {
    id: "paid-2",
    planId: "silver",
    name: "نقره‌ای",
    tagline: ["برای بازیکنان جدی", "و تمرین منظم"],
    cta: "انتخاب نقره‌ای",
    featured: true,
    features: [
      "تحلیل تا عمق ۱۶",
      "۶ تحلیل در روز",
      "۶ کلید در روز",
      "همگام‌سازی یک حساب، همهٔ بازی‌ها",
      "همگام‌سازی زنده",
      "آمار بازی تمام دوره",
      "کلاس درس تا ۲۵ نفر",
    ],
  },
  {
    id: "paid-3",
    planId: "gold",
    name: "طلایی",
    tagline: ["برای حرفه‌ای‌ها", "و تمرین فشرده"],
    cta: "انتخاب طلایی",
    features: [
      "تحلیل تا عمق ۱۹ (کلید تا ۱۸)",
      "۸ تحلیل در روز",
      "۸ کلید در روز",
      "همگام‌سازی دو حساب، همهٔ بازی‌ها",
      "همگام‌سازی زنده",
      "آمار بازی تمام دوره",
      "کلاس درس تا ۴۰ نفر",
    ],
  },
];

/**
 * The plan everybody starts on, drawn under the paid ones.
 *
 * Its numbers are the free entitlements in `src/lib/plans/entitlements.ts`, plus
 * the one-time Google bonus the server grants a free account. Kept as a plain
 * list here like the paid plans, so the page stays a presentation of the plan
 * table rather than a second source of the limits.
 */
const FREE_PLAN = {
  name: "سرگرمی",
  tagline: "برای شروع، بدون هزینه؛ همهٔ بازی و آشنایی با سایت",
  cta: "شروع رایگان",
  features: [
    "تحلیل تا عمق ۸",
    "۱ تحلیل در روز (۳ با ورود گوگل)",
    "۱ کلید در روز (۳ با ورود گوگل)",
    "آمار بازی‌های ۱۲ ماه اخیر",
    "کلاس درس تا ۸ نفر",
    "بدون همگام‌سازی حساب (با ورود گوگل: یک حساب و ۳۰۰ بازی آخر)",
  ],
};

const TOP_NAV_LINKS = [
  { label: "خانه", href: "/" },
  { label: "پازل", href: "/?tab=puzzle" },
  { label: "آموزش", href: "/learn" },
  { label: "اخبار", href: "/news" },
  { label: "قیمت", href: "/pricing", active: true },
];

function formatToman(value: number): string {
  return toPersianDigits(value.toLocaleString("en-US")).replace(/,/g, "٬");
}

export function PricingPage({
  prices,
  discountCodes,
}: {
  prices: Record<PaidPlanId, PlanPrice> | null;
  discountCodes: PublicDiscountCode[];
}) {
  const pricesAvailable = prices !== null;

  const handlePaidPlan = () => {
    showAppToast(
      "پرداخت آنلاین به‌زودی فعال می‌شود؛ برای فعال‌سازی طرح پیش از راه‌اندازی با پشتیبانی تماس بگیرید.",
    );
  };

  return (
    <main
      className="relative flex min-h-screen flex-col bg-[#101113] text-slate-100 lg:flex-row"
      data-testid="pricing-page"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-y-0 left-0 right-0 z-0"
        style={{
          backgroundColor: "#101113",
          backgroundImage:
            "linear-gradient(130deg, transparent 0 22%, rgba(255,255,255,0.025) 22.1% 32%, transparent 32.1%), linear-gradient(40deg, transparent 0 65%, rgba(255,255,255,0.025) 65.1% 77%, transparent 77.1%), radial-gradient(ellipse at 50% 28%, #222327 0%, #141518 40%, #0e0f11 78%)",
          backgroundSize: "140% 140%",
          backgroundPosition: "50% 28%",
          backgroundRepeat: "no-repeat",
        }}
      >
        <div className="absolute -left-[260px] top-[12%] h-[460px] w-[460px] rounded-full bg-[#737b91] opacity-[0.11] blur-[120px]" />
        <div className="absolute -right-[300px] top-[23%] h-[460px] w-[460px] rounded-full bg-[#a47b2e] opacity-[0.07] blur-[120px]" />
        <div
          className="absolute bottom-[-12%] left-[-10%] right-[-10%] top-[36%] opacity-[0.42]"
          style={{
            backgroundImage:
              "linear-gradient(90deg, transparent 49.8%, rgba(255,255,255,0.06) 50%, transparent 50.2%), linear-gradient(0deg, transparent 49.8%, rgba(255,255,255,0.06) 50%, transparent 50.2%)",
            backgroundSize: "170px 110px",
            transform: "perspective(500px) rotateX(58deg) scale(1.35)",
            transformOrigin: "center top",
            maskImage:
              "linear-gradient(to bottom, transparent, #000 18%, transparent 92%)",
            WebkitMaskImage:
              "linear-gradient(to bottom, transparent, #000 18%, transparent 92%)",
          }}
        />
      </div>

      <PageRail activeDestinationId="pricing" showDesktopSidebar={false} />

      <div className="relative z-10 flex-1">
        <div className="mx-auto hidden w-full max-w-[1320px] px-4 pt-4 sm:px-6 lg:block lg:px-4">
          <header className="flex min-h-[76px] items-center justify-between rounded-[28px] border border-white/[0.12] bg-[rgba(16,17,19,0.76)] px-[26px] shadow-[0_18px_60px_rgba(0,0,0,0.28),inset_0_1px_rgba(255,255,255,0.04)] backdrop-blur-[18px]">
            <Link
              href="/"
              className="inline-flex items-center gap-2 rounded-[24px] border border-white/[0.09] bg-[linear-gradient(145deg,#333438,#202125)] px-5 py-[13px] text-[14px] font-semibold text-white shadow-[inset_0_1px_rgba(255,255,255,0.08)] transition hover:brightness-110"
            >
              <span aria-hidden="true" className="text-[20px] leading-none">
                ‹
              </span>
              شروع رایگان
            </Link>

            <nav
              aria-label="ناوبری اصلی"
              className="ms-[70px] flex items-center gap-[18px]"
            >
              {TOP_NAV_LINKS.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={link.active ? "page" : undefined}
                  className={[
                    "rounded-[24px] px-5 py-3 text-[14px] transition",
                    link.active
                      ? "bg-[linear-gradient(145deg,#424348,#292a2e)] text-white shadow-[inset_0_1px_1px_rgba(255,255,255,0.13),0_3px_12px_rgba(0,0,0,0.33)]"
                      : "text-[#d0d0d4] hover:bg-[linear-gradient(145deg,#424348,#292a2e)] hover:text-white hover:shadow-[inset_0_1px_1px_rgba(255,255,255,0.13),0_3px_12px_rgba(0,0,0,0.33)]",
                  ].join(" ")}
                >
                  {link.label}
                </Link>
              ))}
            </nav>

            <Link
              href="/"
              className="inline-flex items-center gap-[14px] text-[18px] font-[650] tracking-[-0.4px] text-[#f5f5f6]"
            >
              <span
                aria-hidden="true"
                className="grid h-[42px] w-[42px] place-items-center rounded-[13px] bg-[linear-gradient(145deg,#55575d,#25262b)] shadow-[inset_0_1px_1px_rgba(255,255,255,0.27),0_5px_18px_rgba(0,0,0,0.53)]"
              >
                <Image
                  src="/icons/logo/logo.webp"
                  alt=""
                  width={208}
                  height={256}
                  className="h-9 w-auto"
                />
              </span>
              <span>ChilliChess</span>
            </Link>
          </header>
        </div>

        <div className="relative mx-auto w-full max-w-[1320px] px-4 pb-14 pt-10 sm:px-6 lg:px-4 lg:pt-14">
          <header className="mx-auto max-w-2xl text-center">
            <h1 className="text-3xl font-extrabold leading-[1.3] tracking-tight text-white sm:text-4xl lg:text-[44px]">
              از تفریح تا تمرین حرفه‌ای
              <span className="mt-8 block text-[#a7a8ae]">
                پلن مناسب خودت رو انتخاب کن
              </span>
            </h1>

            {!pricesAvailable ? (
              <div
                role="alert"
                className="mx-auto mt-6 max-w-xl rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-center text-xs leading-6 text-amber-100"
                data-testid="pricing-unavailable"
              >
                قیمت‌ها در حال حاضر در دسترس نیستند؛ برای جلوگیری از نمایش قیمت نادرست،
                نمایش قیمت و انتخاب پلن موقتاً غیرفعال است.
              </div>
            ) : null}

          </header>

          <PublicDiscountCodes codes={discountCodes} period="monthly" />

          <section
            className="mx-auto mt-10 grid w-full max-w-[520px] gap-[18px] min-[900px]:max-w-[1110px] min-[900px]:grid-cols-3 min-[900px]:items-stretch min-[900px]:gap-[22px]"
            aria-label="طرح‌های قیمت"
          >
            {PLANS.map((plan) => {
              const storedPrice = prices?.[plan.planId] ?? null;
              const discountActive = storedPrice
                ? isDiscountActive(storedPrice)
                : false;
              const discountPercent = storedPrice && discountActive
                ? storedPrice.discountPercent
                : 0;
              const basePrice = storedPrice ? storedPrice.monthlyToman : 0;
              const price = storedPrice
                ? effectiveToman(basePrice, discountPercent)
                : null;

              return (
                <article
                  key={plan.id}
                  data-testid={`pricing-plan-${plan.id}`}
                  className={[
                    "relative flex h-full flex-col overflow-hidden rounded-3xl border p-[29px] pb-[25px] backdrop-blur-[16px] min-[900px]:min-h-[448px]",
                    plan.featured
                      ? "border-[rgba(255,194,55,0.62)] bg-[linear-gradient(145deg,rgba(57,54,48,0.9),rgba(24,24,26,0.96)_54%,rgba(28,27,25,0.94))] shadow-[0_0_0_1px_rgba(255,196,58,0.125),0_18px_65px_rgba(0,0,0,0.533),0_0_36px_rgba(232,169,39,0.086),inset_0_1px_rgba(255,255,255,0.2)] min-[900px]:-translate-y-1"
                      : "border-white/[0.14] bg-[linear-gradient(145deg,rgba(39,40,45,0.88),rgba(17,18,21,0.94)_58%,rgba(23,24,28,0.9))] shadow-[0_20px_55px_rgba(0,0,0,0.28),inset_0_1px_rgba(255,255,255,0.07)]",
                  ].join(" ")}
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute -top-[120px] left-[20%] h-[160px] w-[240px] bg-white opacity-[0.06] blur-[55px]"
                  />

                  {plan.featured ? (
                    <span className="absolute left-[25px] top-[24px] rounded-[22px] border border-[#d99e18] bg-[#29251a] px-3 py-2 text-[12px] font-bold leading-[1.2] text-[#ffbf18]">
                      ★
                      <span className="ms-1 font-[550] text-white">
                        محبوب‌ترین
                      </span>
                    </span>
                  ) : null}

                  <h2 className="mb-[17px] text-[21px] font-[550] leading-[1.2] text-[#e3e3e6]">
                    {plan.name}
                  </h2>

                  <p className="mb-[15px] flex flex-wrap items-baseline gap-[7px]">
                    {storedPrice && discountPercent > 0 ? (
                      <span className="text-[15px] text-[#898a91] line-through">
                        {formatToman(basePrice)}
                      </span>
                    ) : null}
                    {price === null ? (
                      <span className="text-[24px] font-[650] leading-[1.3] text-[#a7a8ae]">
                        قیمت در دسترس نیست
                      </span>
                    ) : (
                      <>
                        <strong className="text-[clamp(34px,3.2vw,47px)] font-[650] leading-[1.2] tracking-[-1.7px] text-[#f5f5f6] max-[900px]:text-[43px]">
                          {formatToman(price)}
                        </strong>
                        <span className="text-[14px] text-[#898a91]">
                          تومان / ماه
                        </span>
                      </>
                    )}
                  </p>

                  {storedPrice && discountPercent > 0 ? (
                    <p className="mb-3 text-[12px] font-semibold text-[#f3c34f]">
                      {toPersianDigits(String(discountPercent))}٪ تخفیف
                      {storedPrice.discountNote ? ` · ${storedPrice.discountNote}` : ""}
                    </p>
                  ) : null}

                  <p className="mb-[19px] min-h-[47px] text-[15px] leading-[1.55] text-[#b9b9bf]">
                    {plan.tagline[0]}{" "}
                    <br className="max-[900px]:hidden" />
                    {plan.tagline[1]}
                  </p>

                  <button
                    type="button"
                    onClick={handlePaidPlan}
                    disabled={!storedPrice}
                    data-testid={`pricing-cta-${plan.id}`}
                    className={[
                      "flex min-h-[48px] w-full items-center justify-center rounded-[13px] px-4 text-[14px] font-semibold transition hover:-translate-y-0.5 hover:brightness-[1.12] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0 disabled:hover:brightness-100",
                      plan.featured
                        ? "border border-[#ffda5a] bg-[linear-gradient(110deg,#ffcb32,#ffad05)] text-[#17130a] shadow-[0_6px_22px_rgba(245,173,25,0.188),inset_0_1px_rgba(255,255,255,0.533)]"
                        : "border border-[#ffffff2b] bg-[linear-gradient(145deg,#36373c,#242529)] text-[#f4f4f5] shadow-[inset_0_1px_rgba(255,255,255,0.125),0_5px_15px_rgba(0,0,0,0.2)]",
                    ].join(" ")}
                  >
                    {storedPrice ? plan.cta : "قیمت در دسترس نیست"}
                  </button>

                  <div className="mb-[18px] mt-[25px] flex items-center gap-3 text-[11px] font-normal leading-[1.2] tracking-[2px] text-[#85868d]">
                    <span className="h-px flex-1 bg-[linear-gradient(90deg,rgba(255,255,255,0.165),transparent)]" />
                    <span>امکانات</span>
                    <span className="h-px flex-1 bg-[linear-gradient(90deg,transparent,rgba(255,255,255,0.165))]" />
                  </div>

                  <ul className="grid gap-[14px]">
                    {plan.features.map((feature) => (
                      <li
                        key={feature}
                        className="flex items-center gap-[13px] text-[14px] leading-[1.2] text-[#c6c6cb]"
                      >
                        <span
                          aria-hidden="true"
                          className={[
                            "grid h-5 w-5 shrink-0 place-items-center rounded-full border text-[12px] font-bold leading-none",
                            plan.featured
                              ? "border-[#e9a900] bg-[#292316] text-[#ffbf18]"
                              : "border-[#777980] bg-[linear-gradient(145deg,#55575d,#292a2e)] text-[#e6e7e9]",
                          ].join(" ")}
                        >
                          ✓
                        </span>
                        <span>{feature}</span>
                      </li>
                    ))}
                  </ul>
                </article>
              );
            })}
          </section>

          <section
            className="mx-auto mt-[18px] w-full max-w-[520px] min-[900px]:max-w-[1110px]"
            aria-label="پلن رایگان"
          >
            <article
              data-testid="pricing-plan-free"
              className="relative flex h-full flex-col overflow-hidden rounded-3xl border border-white/[0.14] bg-[linear-gradient(145deg,rgba(39,40,45,0.88),rgba(17,18,21,0.94)_58%,rgba(23,24,28,0.9))] p-[29px] pb-[25px] shadow-[0_20px_55px_rgba(0,0,0,0.28),inset_0_1px_rgba(255,255,255,0.07)] backdrop-blur-[16px]"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -top-[120px] left-[20%] h-[160px] w-[240px] bg-white opacity-[0.06] blur-[55px]"
              />

              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
                <div className="min-w-0">
                  <h2 className="flex flex-wrap items-center gap-2 text-[21px] font-[550] leading-[1.2] text-[#e3e3e6]">
                    {FREE_PLAN.name}
                    <span className="rounded-[22px] border border-white/[0.12] bg-white/[0.04] px-3 py-1 text-[11px] font-bold leading-[1.2] text-[#c9c9cf]">
                      رایگان
                    </span>
                  </h2>
                  <p className="mt-[10px] text-[15px] leading-[1.55] text-[#b9b9bf]">
                    {FREE_PLAN.tagline}
                  </p>
                </div>
                <Link
                  href="/"
                  data-testid="pricing-cta-free"
                  className="flex min-h-[48px] shrink-0 items-center justify-center rounded-[13px] border border-[#ffffff2b] bg-[linear-gradient(145deg,#36373c,#242529)] px-5 text-[14px] font-semibold text-[#f4f4f5] shadow-[inset_0_1px_rgba(255,255,255,0.125),0_5px_15px_rgba(0,0,0,0.2)] transition hover:-translate-y-0.5 hover:brightness-[1.12]"
                >
                  {FREE_PLAN.cta}
                </Link>
              </div>

              <div className="mb-[18px] mt-[25px] flex items-center gap-3 text-[11px] font-normal leading-[1.2] tracking-[2px] text-[#85868d]">
                <span className="h-px flex-1 bg-[linear-gradient(90deg,rgba(255,255,255,0.165),transparent)]" />
                <span>امکانات</span>
                <span className="h-px flex-1 bg-[linear-gradient(90deg,transparent,rgba(255,255,255,0.165))]" />
              </div>

              <ul className="grid gap-[14px] min-[900px]:grid-cols-2">
                {FREE_PLAN.features.map((feature) => (
                  <li
                    key={feature}
                    className="flex items-center gap-[13px] text-[14px] leading-[1.2] text-[#c6c6cb]"
                  >
                    <span
                      aria-hidden="true"
                      className="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-[#777980] bg-[linear-gradient(145deg,#55575d,#292a2e)] text-[12px] font-bold leading-none text-[#e6e7e9]"
                    >
                      ✓
                    </span>
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>
            </article>
          </section>

          <p className="mx-auto mt-8 max-w-2xl text-center text-xs leading-6 text-[#8b8c93]">
            بازی آنلاین، پازل، آموزش، باشگاه‌ها و اخبار برای همه رایگان است. در کلاس درس،
            تخته، چت، ورود با QR و تماس صوتی/تصویری برای همهٔ پلن‌ها باز است و تفاوت
            پلن‌ها فقط ظرفیت نفرات است؛ تماس هم‌زمان حداکثر ۱۶ نفر (محدودیت فنی، نه پلن).
          </p>
          <p className="mx-auto mt-2 max-w-xl text-center text-xs leading-6 text-[#77787f]">
            قیمت‌ها به تومان و برای پرداخت ماهانه است.
          </p>

          <footer className="mx-auto mt-10 flex max-w-5xl flex-col items-center justify-between gap-2 border-t border-white/[0.07] pt-5 text-xs text-[#686a71] sm:flex-row">
            <span className="font-semibold text-[#a5a6ac]">♞ ChilliChess</span>
            <span>هر حرکتی مهم است.</span>
          </footer>
        </div>
      </div>
    </main>
  );
}
