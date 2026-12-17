"use client";

import { useState } from "react";

import { showAppToast } from "@/components/ui/app-toast";
import { toPersianDigits } from "@/lib/news/format";
import {
  BILLING_LABELS,
  discountOfferLabel,
  discountPlanScopeLabel,
  type PublicDiscountCode,
} from "@/lib/discounts/types";

type BillingPeriod = "monthly" | "yearly";

function formatToman(value: number): string {
  return toPersianDigits(value.toLocaleString("en-US")).replace(/,/g, "٬");
}

function expiryLabel(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("fa-IR", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

/**
 * The public codes the panel has flagged for the pricing page.
 *
 * Only the code string is secret enough to matter, and it is meant to be copied:
 * the rules (plan, period, minimum, expiry) are printed next to it so a visitor
 * does not copy a code their purchase cannot use. Codes tied to one billing
 * period are hidden while the other period is selected.
 */
export function PublicDiscountCodes({
  codes,
  period,
}: {
  codes: PublicDiscountCode[];
  period: BillingPeriod;
}) {
  const [copied, setCopied] = useState<string | null>(null);
  const visible = codes.filter(
    (code) => code.billingPeriod === "both" || code.billingPeriod === period,
  );

  if (visible.length === 0) return null;

  async function copy(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(code);
      showAppToast(`کد ${code} کپی شد.`);
    } catch {
      showAppToast("مرورگر اجازهٔ کپی نداد؛ کد را دستی انتخاب کنید.");
    }
  }

  return (
    <section
      aria-label="کدهای تخفیف"
      data-testid="pricing-discount-codes"
      className="mx-auto mt-8 w-full max-w-2xl rounded-3xl border border-white/[0.12] bg-[linear-gradient(145deg,rgba(39,40,45,0.88),rgba(17,18,21,0.94))] p-5 shadow-[0_18px_55px_rgba(0,0,0,0.3),inset_0_1px_rgba(255,255,255,0.07)]"
    >
      <div className="text-center">
        <h2 className="text-sm font-bold text-[#f5f5f6]">کد تخفیف داری؟</h2>
        <p className="mt-1 text-[11px] leading-6 text-[#8b8c93]">
          کد را کپی کن و هنگام خرید وارد کن. محدودیت هر کد کنارش نوشته شده است.
        </p>
      </div>

      <ul className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-2">
        {visible.map((code) => {
          const expiry = expiryLabel(code.endsAt);
          const details = [
            code.minSubtotalToman > 0
              ? `حداقل خرید ${formatToman(code.minSubtotalToman)} تومان`
              : null,
            discountPlanScopeLabel(code.planIds) !== "همهٔ پلن‌ها"
              ? `فقط ${discountPlanScopeLabel(code.planIds)}`
              : null,
            code.billingPeriod === "both" ? null : BILLING_LABELS[code.billingPeriod],
            expiry ? `تا ${expiry}` : null,
            code.publicNote,
          ].filter((entry): entry is string => Boolean(entry));

          return (
            <li
              key={code.code}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.03] px-3 py-2.5"
            >
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#e3e3e6]">
                  {discountOfferLabel(code)}
                  {code.maxDiscountToman
                    ? ` · حداکثر ${formatToman(code.maxDiscountToman)} تومان`
                    : ""}
                </p>
                {details.length > 0 ? (
                  <p className="mt-1 text-[10px] leading-5 text-[#898a91]">
                    {details.join(" · ")}
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => void copy(code.code)}
                data-testid={`pricing-discount-copy-${code.code}`}
                className="shrink-0 rounded-xl border border-[#e8b53a]/50 bg-[#29251a] px-3 py-2 font-mono text-xs font-bold tracking-wide text-[#f3c34f] transition hover:border-[#ffcf4a] hover:text-[#ffe08a]"
                dir="ltr"
                title="کپی کد تخفیف"
              >
                {code.code}
                {copied === code.code ? (
                  <span className="ms-1 text-emerald-300">✓</span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
