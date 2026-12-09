"use client";

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type TouchEvent,
} from "react";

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
      "تحلیل متعادل",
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
      "تحلیل دقیق",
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
      "تحلیل عمیق (عمیق‌ترین سطح در دسترس)",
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
    "تحلیل سریع",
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
  { label: "کلاس درس", href: "/classroom" },
  { label: "اخبار", href: "/news" },
  { label: "قیمت", href: "/pricing", active: true },
];

/**
 * The width where the paid plans stop being a row and become a swipeable deck.
 *
 * Kept the same as the `min-[900px]` classes that turn the section into a
 * three-column grid: one breakpoint for the layout and this hook, so they can
 * never disagree about which view is on screen.
 */
const STACK_MEDIA_QUERY = "(max-width: 899px)";

/** How far a finger must travel before the deck deals the next card. */
const SWIPE_THRESHOLD_PX = 48;

/** A gesture must clear this before it is called horizontal at all. */
const DRAG_DEAD_ZONE_PX = 8;

/** A short, fast swipe counts even when it travels less than the threshold. */
const FLICK_MIN_DISTANCE_PX = 24;
const FLICK_MAX_DURATION_MS = 280;

/** The card pulls much less at the ends, so the deck feels finite, not broken. */
const EDGE_RESISTANCE = 0.3;

/** An edge pull stops here long before the card could leave the viewport. */
const EDGE_MAX_PX = 24;

/**
 * How far the active card is allowed to travel under the neighbour it is
 * swiping towards. The card is 76% of its container, so even on the narrowest
 * phone it keeps ~34px of margin on each side; 32px never leaves the box.
 */
const MAX_TUCK_PX = 32;

/**
 * What a neighbour shows while it is peeled over the active card: its 15%
 * peek. The fan's 16% shift and 0.97 scale put that very line on the active
 * card's edge, so the clip is invisible until it starts opening.
 */
const PEEL_HIDDEN_PERCENT = 85;

/** Long enough for the 320ms settle to finish before the peel is torn down. */
const PEEL_CLEAR_MS = 380;

function useStackView(): boolean {
  const [isStack, setIsStack] = useState(false);

  useEffect(() => {
    const query = window.matchMedia(STACK_MEDIA_QUERY);
    const sync = () => setIsStack(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  return isStack;
}

interface TouchStart {
  x: number;
  y: number;
  at: number;
  dragX: number;
  horizontal: boolean | null;
}

/**
 * The neighbour card currently being peeled over the active card.
 *
 * `side` is +1 when it sits to the right of the active plan and -1 when it
 * sits to the left; `open` runs from 0 (only its peek is visible, the state at
 * rest) to 1 (fully uncovered and painted above the active card). `outgoing`
 * is the card being dealt away: it stays above its new peers until the settle
 * ends, because dropping it to their level mid-flight would let the third card
 * paint over it in the sliver the incoming card has not covered yet.
 */
interface Peel {
  cardIndex: number;
  side: 1 | -1;
  open: number;
  outgoing: number | null;
}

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
  const isStack = useStackView();
  const [activePlan, setActivePlan] = useState(0);
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [peel, setPeel] = useState<Peel | null>(null);
  const touchStart = useRef<TouchStart | null>(null);
  const settleFrame = useRef<number | null>(null);
  const peelClearTimer = useRef<number | null>(null);

  const cancelSettle = () => {
    if (settleFrame.current !== null) {
      cancelAnimationFrame(settleFrame.current);
      settleFrame.current = null;
    }
  };

  const cancelPeelClear = () => {
    if (peelClearTimer.current !== null) {
      window.clearTimeout(peelClearTimer.current);
      peelClearTimer.current = null;
    }
  };

  // Keep the peeled card above the active card until its clip has finished
  // closing; dropping it earlier would pop its whole face back over the deck.
  // A gesture in progress defers the teardown, because clearing mid-drag would
  // drop that same card behind the active one all at once.
  const schedulePeelClear = () => {
    cancelPeelClear();
    peelClearTimer.current = window.setTimeout(() => {
      peelClearTimer.current = null;
      if (touchStart.current !== null) {
        schedulePeelClear();
        return;
      }
      setPeel(null);
    }, PEEL_CLEAR_MS);
  };

  // The transition is switched off while the finger is down so the card can
  // track it exactly. Re-arm it in one commit and only then move the cards:
  // restoring the transition and changing the transform in the same style
  // recalculation starts no transition at all, so the card would teleport
  // under its neighbour instead of sliding under it. The peeled card's clip
  // opens (on a commit) or closes (on a cancel) in the same move.
  const settleDeck = (nextPlan: number) => {
    setDragging(false);
    const finish = () => {
      settleFrame.current = null;
      setDragX(0);
      setActivePlan(nextPlan);
      setPeel((current) => {
        if (!current) return null;
        const committed = nextPlan !== activePlan;
        return {
          ...current,
          open: committed ? 1 : 0,
          outgoing: committed ? activePlan : null,
        };
      });
      schedulePeelClear();
    };
    settleFrame.current = requestAnimationFrame(() => {
      settleFrame.current = requestAnimationFrame(finish);
    });
  };

  useEffect(() => () => {
    if (settleFrame.current !== null) {
      cancelAnimationFrame(settleFrame.current);
    }
    if (peelClearTimer.current !== null) {
      window.clearTimeout(peelClearTimer.current);
    }
  }, []);

  const handlePaidPlan = () => {
    showAppToast(
      "پرداخت آنلاین به‌زودی فعال می‌شود؛ برای فعال‌سازی طرح پیش از راه‌اندازی با پشتیبانی تماس بگیرید.",
    );
  };

  const handleTouchStart = (event: TouchEvent<HTMLElement>) => {
    if (!isStack) return;
    cancelSettle();
    const touch = event.touches[0];
    touchStart.current = {
      x: touch.clientX,
      y: touch.clientY,
      at: Date.now(),
      dragX: 0,
      horizontal: null,
    };
  };

  const handleTouchMove = (event: TouchEvent<HTMLElement>) => {
    const start = touchStart.current;
    if (!start) return;
    const touch = event.touches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;

    // Wait for a few pixels before deciding: a mostly vertical move is the page
    // scrolling, and once the gesture is called vertical it stays vertical.
    if (start.horizontal === null) {
      if (
        Math.abs(dx) < DRAG_DEAD_ZONE_PX &&
        Math.abs(dy) < DRAG_DEAD_ZONE_PX
      ) {
        return;
      }
      start.horizontal = Math.abs(dx) > Math.abs(dy);
      if (start.horizontal) {
        setDragging(true);
        cancelPeelClear();
      }
    }
    if (!start.horizontal) return;

    start.dragX = dx;
    const direction: 1 | -1 = dx >= 0 ? 1 : -1;
    const neighbour = activePlan + direction;

    if (neighbour < 0 || neighbour >= PLANS.length) {
      setPeel(null);
      setDragX(direction * Math.min(Math.abs(dx) * EDGE_RESISTANCE, EDGE_MAX_PX));
      return;
    }

    // The touched card tucks under its neighbour from the very first pixels,
    // but only as far as MAX_TUCK_PX; the neighbour peels open over it at the
    // same pace, so the card is already underneath when the finger lifts.
    const travel = Math.max(0, Math.abs(dx) - DRAG_DEAD_ZONE_PX);
    const open = Math.min(
      1,
      travel / (SWIPE_THRESHOLD_PX - DRAG_DEAD_ZONE_PX),
    );
    setPeel({ cardIndex: neighbour, side: direction, open, outgoing: null });
    setDragX(direction * Math.min(Math.abs(dx), MAX_TUCK_PX));
  };

  const handleTouchEnd = () => {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start || !start.horizontal) {
      setDragging(false);
      setDragX(0);
      return;
    }

    const dx = start.dragX;
    const direction: 1 | -1 = dx >= 0 ? 1 : -1;
    const neighbour = activePlan + direction;
    const towardsCard = neighbour >= 0 && neighbour < PLANS.length;
    const flick =
      Math.abs(dx) >= FLICK_MIN_DISTANCE_PX &&
      Date.now() - start.at <= FLICK_MAX_DURATION_MS;
    const passed = Math.abs(dx) >= SWIPE_THRESHOLD_PX || flick;

    // Dragging towards the right reveals the card fanned to the right; the
    // touched card is the one that goes under it.
    settleDeck(towardsCard && passed ? neighbour : activePlan);
  };

  // A cancelled gesture (system gesture, another finger) settles the deck where
  // it is without treating the interruption as a swipe.
  const handleTouchCancel = () => {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start || !start.horizontal) {
      setDragging(false);
      setDragX(0);
      return;
    }
    settleDeck(activePlan);
  };

  // One card markup for both views: on the phone the CSS fans the three in a
  // single grid cell, the active card in front and its neighbours peeking from
  // the sides; from 900px up the same elements are the three grid columns.
  const renderPlanCard = (plan: PricingPlan, index: number) => {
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

    const depth = Math.abs(index - activePlan);
    const isActive = index === activePlan;
    const buried = isStack && !isActive;
    // Neighbours peek out on their own side so the deck reads as three cards
    // even when the middle plan is the one on top: left and right of it.
    const shift = Math.sign(index - activePlan) * (depth === 1 ? 16 : 24);
    const scale = depth === 0 ? 1 : depth === 1 ? 0.97 : 0.92;

    // The card being swiped towards is lifted above the active card while the
    // finger is down, but clipped to exactly the 15% peek that was already
    // visible, so the z change itself draws nothing. As the finger moves its
    // clip opens over the active card, which is simultaneously tucking under
    // it; by the time the finger lifts the old card is already underneath, so
    // the settle has no z-order jump left to make.
    const peelClip =
      peel && peel.cardIndex === index
        ? peel.side === 1
          ? `inset(0 0 0 ${(1 - peel.open) * PEEL_HIDDEN_PERCENT}%)`
          : `inset(0 ${(1 - peel.open) * PEEL_HIDDEN_PERCENT}% 0 0)`
        : undefined;
    const peelsOver = peel !== null && peel.cardIndex === index;
    const beingDealtAway = peel !== null && peel.outgoing === index;

    return (
      <article
        key={plan.id}
        data-testid={`pricing-plan-${plan.id}`}
        data-active={isActive}
        aria-hidden={buried || undefined}
        style={
          {
            zIndex: peelsOver
              ? PLANS.length + 1
              : beingDealtAway
                ? PLANS.length
                : PLANS.length - depth,
            clipPath: peelClip,
            "--card-shift": `${shift}%`,
            "--card-scale": scale,
            // Only the card under the finger follows it; the others stay put.
            "--drag-x": isActive ? `${dragX}px` : "0px",
          } as CSSProperties
        }
        className={[
          "pricing-stack-card relative flex h-full flex-col overflow-hidden rounded-3xl border p-[29px] pb-[25px] backdrop-blur-[16px] min-[900px]:min-h-[448px]",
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
          tabIndex={buried ? -1 : undefined}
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
            className={[
              "pricing-stack mx-auto mt-10 grid w-full max-w-[520px] touch-pan-y gap-[18px] overflow-x-clip min-[900px]:max-w-[1110px] min-[900px]:grid-cols-3 min-[900px]:items-stretch min-[900px]:gap-[22px]",
              dragging ? "pricing-stack--dragging" : "",
            ].join(" ")}
            aria-label="طرح‌های قیمت"
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            onTouchCancel={handleTouchCancel}
          >
            {PLANS.map(renderPlanCard)}
          </section>

          <div
            className="mt-5 flex items-center justify-center gap-2 min-[900px]:hidden"
            aria-label="انتخاب طرح قیمت"
          >
            {PLANS.map((plan, index) => (
              <button
                key={plan.id}
                type="button"
                onClick={() => setActivePlan(index)}
                aria-label={`نمایش طرح ${plan.name}`}
                aria-current={index === activePlan ? "true" : undefined}
                data-testid={`pricing-dot-${plan.id}`}
                className={[
                  "h-2.5 rounded-full transition-all duration-300",
                  index === activePlan
                    ? "w-7 bg-[#ffbf18]"
                    : "w-2.5 bg-white/20 hover:bg-white/35",
                ].join(" ")}
              />
            ))}
          </div>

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
            <nav className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
              <Link href="/rules" className="transition hover:text-[#a5a6ac]">
                قوانین
              </Link>
              <Link href="/privacy" className="transition hover:text-[#a5a6ac]">
                حریم خصوصی
              </Link>
              <Link href="/terms" className="transition hover:text-[#a5a6ac]">
                شرایط خرید و بازگشت وجه
              </Link>
              <Link href="/contact" className="transition hover:text-[#a5a6ac]">
                تماس
              </Link>
            </nav>
            <span>هر حرکتی مهم است.</span>
          </footer>
        </div>
      </div>
    </main>
  );
}
