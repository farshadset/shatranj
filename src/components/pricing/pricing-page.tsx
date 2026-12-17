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
    "۳ تحلیل در روز",
    "۳ کلید در روز",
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

/** A gesture must clear this before it is called horizontal at all. */
const DRAG_DEAD_ZONE_PX = 8;

/**
 * Finger travel for the whole preview. Half of it commits: by then the two
 * cards have visibly traded places, so letting go finishes the trade instead
 * of undoing it.
 */
const DRAG_FULL_PX = 96;
const COMMIT_PROGRESS = 0.5;

/** At full drag, how far the front card follows and the next one opens. */
const DRAG_PULL_PERCENT = 12;
const DRAG_OPEN_PERCENT = 10;

/** The fan at rest: one card peeks out on each side of the active one. */
const FAN_NEAR_SHIFT_PERCENT = 16;
const FAN_NEAR_SCALE = 0.97;
const FAN_FAR_SCALE = 0.92;

/** Must match the transform transition in globals.css (.pricing-stack-card). */
const SETTLE_MS = 320;

/**
 * The order the phone deck lays the paid plans out in, as `PLANS` indices:
 * bronze, silver, gold. It is a line a → b → c, not a loop, and silver stays
 * in the middle. The desktop row keeps the table order; only the phone fan and
 * its dots follow this.
 */
const DECK_ORDER = ["bronze", "silver", "gold"].map((planId) =>
  PLANS.findIndex((plan) => plan.planId === planId),
);

/** `PLANS` index → the card's place in the phone deck. */
const DECK_POSITION = PLANS.map((_, index) => DECK_ORDER.indexOf(index));

/** The deck opens on the featured silver plan, not on the first card. */
const INITIAL_DECK_POS = DECK_ORDER.findIndex(
  (planIndex) => PLANS[planIndex].planId === "silver",
);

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
  horizontal: boolean | null;
}

/**
 * The deck mid-gesture.
 *
 * `direction` is where the finger pulls the front card: +1 to the right, -1 to
 * the left. A rightward pull is the way forward through the deck, so it
 * uncovers the card on the left; `incoming` is that card's deck position, or
 * -1 at either end, where there is no card to bring in and the front card only
 * follows the finger before springing back. During the drag the front card
 * follows the finger while the incoming card opens further away, so the two
 * stay visibly apart; on release the trade settles: the incoming card slides
 * to the front over the outgoing one, which slides under it to the side the
 * incoming card came from.
 */
interface Drag {
  direction: 1 | -1;
  incoming: number;
  progress: number;
}

/** The release animation: `t` runs 0 → 1, and `commit` says where it ends. */
interface Settle {
  t: number;
  commit: boolean;
}

/**
 * The fan at rest, in deck order. A rightward pull is forward and uncovers the
 * card on the left, so the next card peeks out on the left and the previous
 * one on the right. The deck does not wrap: the first card has nothing on its
 * right and the last nothing on its left, and the card two places away hides
 * behind its neighbour.
 */
function restOffsets(active: number): number[] {
  return DECK_ORDER.map((_, position) => {
    const delta = position - active;
    if (delta === 0) return 0;
    return -Math.sign(delta) * FAN_NEAR_SHIFT_PERCENT;
  });
}

/** Peeking cards are smaller; the further out, the smaller. */
function scaleForShift(shift: number): number {
  const distance = Math.abs(shift);
  if (distance <= FAN_NEAR_SHIFT_PERCENT) {
    return 1 - (1 - FAN_NEAR_SCALE) * (distance / FAN_NEAR_SHIFT_PERCENT);
  }
  const beyond = Math.min(
    1,
    (distance - FAN_NEAR_SHIFT_PERCENT) / FAN_NEAR_SHIFT_PERCENT,
  );
  return FAN_NEAR_SCALE - (FAN_NEAR_SCALE - FAN_FAR_SCALE) * beyond;
}

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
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
  const [activePos, setActivePos] = useState(INITIAL_DECK_POS);
  const [offsets, setOffsets] = useState<number[]>(() =>
    restOffsets(INITIAL_DECK_POS),
  );
  const [drag, setDrag] = useState<Drag | null>(null);
  const [settle, setSettle] = useState<Settle | null>(null);
  const touchStart = useRef<TouchStart | null>(null);
  const settleFrame = useRef<number | null>(null);

  const stopSettle = () => {
    if (settleFrame.current !== null) {
      cancelAnimationFrame(settleFrame.current);
      settleFrame.current = null;
    }
  };

  // The trade, once the release animation has run its course: a commit keeps
  // the incoming card in front and hands the deck its new resting layout.
  const finishSettle = (commit: boolean, incoming: number) => {
    stopSettle();
    if (commit && incoming >= 0) {
      setActivePos(incoming);
      setOffsets(restOffsets(incoming));
    }
    setDrag(null);
    setSettle(null);
  };

  // Frame by frame rather than a CSS transition: the two cards cross, and the
  // incoming one has to take the top exactly when they coincide, which no
  // transition can time. `drag` stays set until the end so the transition is
  // still off when the last frame lands on the resting layout.
  const startSettle = (commit: boolean) => {
    if (!drag) return;
    const { incoming } = drag;
    const startedAt = performance.now();
    setSettle({ t: 0, commit });
    const step = (now: number) => {
      const t = Math.min(1, (now - startedAt) / SETTLE_MS);
      if (t >= 1) {
        finishSettle(commit, incoming);
        return;
      }
      setSettle((current) => (current ? { ...current, t } : current));
      settleFrame.current = requestAnimationFrame(step);
    };
    settleFrame.current = requestAnimationFrame(step);
  };

  useEffect(() => () => {
    if (settleFrame.current !== null) {
      cancelAnimationFrame(settleFrame.current);
    }
  }, []);

  const handlePaidPlan = () => {
    showAppToast(
      "پرداخت آنلاین به‌زودی فعال می‌شود؛ برای فعال‌سازی طرح پیش از راه‌اندازی با پشتیبانی تماس بگیرید.",
    );
  };

  const handleTouchStart = (event: TouchEvent<HTMLElement>) => {
    if (!isStack || settle) return;
    const touch = event.touches[0];
    touchStart.current = {
      x: touch.clientX,
      y: touch.clientY,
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
    }
    if (!start.horizontal) return;

    const direction: 1 | -1 = dx >= 0 ? 1 : -1;
    // Right is forward through the deck and left is back. At either end the
    // pull has no card to uncover: the front card still follows the finger and
    // the release springs it back.
    const next = activePos + direction;
    setDrag({
      direction,
      incoming: next >= 0 && next < DECK_ORDER.length ? next : -1,
      progress: Math.min(1, Math.abs(dx) / DRAG_FULL_PX),
    });
  };

  const handleTouchEnd = () => {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start || !start.horizontal || !drag) return;
    startSettle(drag.incoming >= 0 && drag.progress >= COMMIT_PROGRESS);
  };

  // A cancelled gesture (system gesture, another finger) settles the deck
  // without treating the interruption as a swipe.
  const handleTouchCancel = () => {
    touchStart.current = null;
    if (!drag || settle) return;
    startSettle(false);
  };

  // Where each card is drawn this frame, by deck position: the resting fan,
  // the drag preview, or the release animation between the two. During the
  // drag the front card follows the finger and the incoming card opens away
  // from it; a commit ends on the incoming card's resting layout, the outgoing
  // card sliding under on the side the finger pulled toward.
  const shifts = DECK_ORDER.map((_, position) => {
    const rest = offsets[position];
    if (!drag) return rest;
    const preview =
      position === activePos
        ? drag.direction * DRAG_PULL_PERCENT * drag.progress
        : position === drag.incoming
          ? rest - drag.direction * DRAG_OPEN_PERCENT * drag.progress
          : rest;
    if (!settle) return preview;
    const eased = easeOutCubic(settle.t);
    const target =
      settle.commit && drag.incoming >= 0
        ? position === drag.incoming
          ? 0
          : position === activePos
            ? drag.direction * FAN_NEAR_SHIFT_PERCENT
            : restOffsets(drag.incoming)[position]
        : rest;
    return preview + (target - preview) * eased;
  });
  // The incoming card crosses the outgoing one; it must own the top from the
  // moment they coincide, or the swap would show as a pop.
  const incomingOnTop =
    drag !== null &&
    drag.incoming >= 0 &&
    settle !== null &&
    Math.abs(shifts[drag.incoming]) < Math.abs(shifts[activePos]);

  // The accent belongs to the card in front, and it follows the same crossing
  // the z-order does: switched any earlier, the card still centered would turn
  // plain and the deck would look dark until the incoming one arrived.
  const frontPos =
    incomingOnTop && drag && drag.incoming >= 0 ? drag.incoming : activePos;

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

    const position = DECK_POSITION[index];
    const isActive = position === activePos;
    const buried = isStack && !isActive;
    // On the phone the accent follows whichever card is in front; on the wide
    // row it stays on the plan marked as featured.
    const highlighted = isStack ? position === frontPos : plan.featured;
    const shift = shifts[position];
    // The tag sits on the silver card's left corner (the page is RTL), so it
    // is only worth showing while that side - or the whole card - is exposed;
    // when the fan exposes the right side instead there is nothing of it to see.
    const tagHidden =
      plan.featured && isStack && position !== frontPos && shift > 0;
    // Depth in the deck, not the drawn shift: the two cards on one side rest at
    // the same offset, and the nearer one must own the visible strip.
    let zIndex = PLANS.length - Math.abs(position - activePos);
    if (drag) {
      zIndex =
        position === activePos
          ? incomingOnTop
            ? 2
            : 4
          : position === drag.incoming
            ? incomingOnTop
              ? 4
              : 2
            : 1;
    }

    return (
      <article
        key={plan.id}
        data-testid={`pricing-plan-${plan.id}`}
        data-active={isActive}
        aria-hidden={buried || undefined}
        style={
          {
            zIndex,
            "--card-shift": `${shift}%`,
            "--card-scale": scaleForShift(shift),
          } as CSSProperties
        }
        className={[
          "pricing-stack-card relative flex h-full flex-col overflow-hidden rounded-3xl border p-[29px] pb-[25px] min-[900px]:backdrop-blur-[16px] min-[900px]:min-h-[448px]",
          highlighted
            ? "border-[rgba(203,211,224,0.55)] bg-[linear-gradient(145deg,#3a3e46,#16171b_54%,#1e2025)] shadow-[0_0_0_1px_rgba(210,218,230,0.14),0_18px_65px_rgba(0,0,0,0.533),0_0_36px_rgba(185,196,212,0.08),inset_0_1px_rgba(255,255,255,0.22)] min-[900px]:-translate-y-1"
            : "border-white/[0.14] bg-[linear-gradient(145deg,#27282d,#111215_58%,#17181c)] shadow-[0_20px_55px_rgba(0,0,0,0.28),inset_0_1px_rgba(255,255,255,0.07)]",
        ].join(" ")}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -top-[120px] left-[20%] h-[160px] w-[240px] bg-white opacity-[0.06] blur-[55px]"
        />

        {/* The popular tag is glued to the silver card at its usual corner, at
            one size, so its inset from the card edge never changes; while the
            card is behind another one, only the tag's end shows in the strip. */}
        {plan.featured && !tagHidden ? (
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
            highlighted
              ? "border border-[#dfe3e9] bg-[linear-gradient(110deg,#eef1f5,#b9c0cb)] text-[#17191d] shadow-[0_6px_22px_rgba(190,200,214,0.18),inset_0_1px_rgba(255,255,255,0.553)]"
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

        <ul className="grid grid-cols-[minmax(0,1fr)] gap-[14px]">
          {plan.features.map((feature) => (
            <li
              key={feature}
              className="flex items-center gap-[13px] text-[14px] leading-[1.2] text-[#c6c6cb]"
            >
              <span
                aria-hidden="true"
                className={[
                  "grid h-5 w-5 shrink-0 place-items-center rounded-full border text-[12px] font-bold leading-none",
                  highlighted
                    ? "border-[#9aa2ae] bg-[#26282d] text-[#e3e7ee]"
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

        <div className="relative mx-auto w-full max-w-[1320px] overflow-x-clip px-4 pb-14 pt-10 sm:px-6 lg:px-4 lg:pt-14">          <header className="mx-auto max-w-2xl text-center">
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
              "pricing-stack mx-auto mt-10 grid w-full max-w-[520px] touch-pan-y gap-[18px] min-[900px]:max-w-[1110px] min-[900px]:grid-cols-3 min-[900px]:items-stretch min-[900px]:gap-[22px]",
              drag ? "pricing-stack--dragging" : "",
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
            {DECK_ORDER.map((planIndex, position) => {
              const plan = PLANS[planIndex];
              return (
                <button
                  key={plan.id}
                  type="button"
                  onClick={() => {
                    stopSettle();
                    setDrag(null);
                    setSettle(null);
                    setActivePos(position);
                    setOffsets(restOffsets(position));
                  }}
                  aria-label={`نمایش طرح ${plan.name}`}
                  aria-current={position === frontPos ? "true" : undefined}
                  data-testid={`pricing-dot-${plan.id}`}
                  className={[
                    "h-2.5 rounded-full transition-all duration-300",
                    position === frontPos
                      ? "w-7 bg-[#ffbf18]"
                      : "w-2.5 bg-white/20 hover:bg-white/35",
                  ].join(" ")}
                />
              );
            })}
          </div>

          <section
            className="mx-auto mt-[18px] w-full max-w-[520px] min-[900px]:max-w-[1110px]"
            aria-label="پلن رایگان"
          >
            <article
              data-testid="pricing-plan-free"
              className="relative flex h-full flex-col overflow-hidden rounded-3xl border border-white/[0.14] bg-[linear-gradient(145deg,#27282d,#111215_58%,#17181c)] p-[29px] pb-[25px] shadow-[0_20px_55px_rgba(0,0,0,0.28),inset_0_1px_rgba(255,255,255,0.07)]"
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

          <p className="mx-auto mt-8 max-w-xl text-center text-xs leading-6 text-[#77787f]">
            ثبت سفارش به معنی پذیرفتن کلیه{' '}
            <Link href="/terms" className="underline underline-offset-4 transition hover:text-[#a5a6ac]">
              شرایط و قوانین سایت
            </Link>{' '}
            از سوی کاربر است.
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
