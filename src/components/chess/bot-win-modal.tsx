"use client";

import { Bot, LineChart, Star, Trophy, X } from "lucide-react";

import { toPersianDigits } from "@/lib/news/format";

export type BotWinStarStatus = "pending" | "ready" | "failed";

interface BotWinModalProps {
  roomId: string;
  /** Stars this game earned, once the review has answered. */
  stars: number | null;
  accuracy: number | null;
  status: BotWinStarStatus;
  onClose: () => void;
}

/**
 * The result of a won bot game, as a modal rather than a line on the seat tag.
 *
 * Beating the bot is the one result on this page with something to collect, so the
 * stars get the screen for a moment instead of arriving as a number nobody looks at.
 * The card is deliberately the only warm thing in the room: gold on the bot page's
 * charcoal, the same gold the ladder's stars use, so the reward reads as one object
 * in two places.
 *
 * The stars are drawn before the review answers and filled when it does. The review
 * is the slow part, and a card that waited for it would either delay the result or
 * arrive with nothing to say; grey stars and a line of text say "we are counting"
 * without inventing a count.
 */
export function BotWinModal({
  roomId,
  stars,
  accuracy,
  status,
  onClose,
}: BotWinModalProps) {
  const earned = status === "ready" ? (stars ?? 0) : 0;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 px-4 py-6 backdrop-blur-sm"
      data-testid="bot-win-modal"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="bot-win-title"
        className="bot-win-in relative max-h-[calc(100dvh-3rem)] w-full max-w-sm overflow-y-auto rounded-2xl bg-[#262421] text-center shadow-[0_24px_80px_rgba(0,0,0,0.7)]"
      >
        {/* The glow is behind the card's content and clipped by the card's own
            radius, so the win is lit from above without painting over the text. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 left-1/2 h-52 w-52 -translate-x-1/2 rounded-full bg-amber-300/20 blur-3xl"
        />

        <button
          type="button"
          onClick={onClose}
          aria-label="بستن"
          className="absolute left-3 top-3 z-10 rounded-full p-1.5 text-[#8f8a84] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0]"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="relative px-6 pb-6 pt-8">
          <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-b from-[#f7df8c] via-[#e8b74a] to-[#b87918] shadow-[0_10px_30px_rgba(232,183,74,0.35)]">
            <Trophy className="h-10 w-10 text-[#3b2a0b]" strokeWidth={2.2} />
          </div>

          <h2
            id="bot-win-title"
            className="mt-4 text-3xl font-black leading-tight text-[#f7f2e8]"
          >
            برنده شدی!
          </h2>
          <div
            className="mt-5 flex items-center justify-center gap-2"
            dir="ltr"
            data-testid="bot-win-stars"
            data-stars={status === "ready" ? String(earned) : ""}
          >
            {[1, 2, 3].map((index) => {
              const filled = index <= earned;
              return (
                <Star
                  key={`${index}-${filled}`}
                  aria-hidden="true"
                  className={[
                    "h-11 w-11 transition-colors",
                    filled
                      ? "bot-star-pop fill-amber-400 text-amber-400 drop-shadow-[0_0_10px_rgba(251,191,36,0.55)]"
                      : "fill-[#3a3733] text-[#4a4744]",
                  ].join(" ")}
                  style={filled ? { animationDelay: `${(index - 1) * 110}ms` } : undefined}
                />
              );
            })}
          </div>

          {status !== "ready" ? (
            <div className="mt-3">
              <p
                className={[
                  "text-sm font-semibold",
                  status === "failed" ? "text-[#c9a3a0]" : "text-[#f0e2a8]",
                  status === "pending" ? "animate-pulse" : "",
                ].join(" ")}
              >
                {status === "pending"
                  ? "در حال بررسی ستاره‌ها…"
                  : "ستاره‌ها این بار ثبت نشدند."}
              </p>
              {status === "pending" ? (
                <p className="mt-1 text-[11px] leading-5 text-[#8f8a84]">
                  می‌تونی از این صفحه خارج بشی؛ بعد از بررسی، ستاره‌ها اضافه می‌شن.
                </p>
              ) : null}
            </div>
          ) : null}

          {status === "ready" && accuracy !== null ? (
            <p className="mt-3 text-xs text-[#8f8a84]">
              دقت حرکات: {toPersianDigits(String(Math.round(accuracy)))}٪
            </p>
          ) : null}

          <div className="mt-6 flex flex-col gap-2">
            <a
              href="/bot"
              onClick={onClose}
              className="flex w-full items-center justify-center gap-2 rounded-[4px] bg-[#2F6A66] px-3 py-2.5 text-sm font-semibold text-[#E8E2D4] shadow-[inset_0_1px_0_rgba(232,226,212,0.18),inset_0_-2px_3px_-2px_rgba(0,0,0,0.45),0_1px_1px_rgba(20,44,42,0.75),0_8px_18px_-10px_rgba(0,0,0,0.6)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#3A7D78] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.12),inset_0_-1px_2px_-1px_rgba(0,0,0,0.4),0_1px_2px_rgba(20,44,42,0.5)]"
            >
              <Bot className="h-5 w-5 shrink-0" />
              ربات جدید
            </a>
            <a
              href={`/analysis?room=${roomId}`}
              onClick={onClose}
              className="flex w-full items-center justify-center gap-2 rounded-[4px] bg-[#403d39] px-3 py-2.5 text-sm font-semibold text-[#e6e2da] shadow-[inset_0_1px_0_rgba(232,226,212,0.12),inset_0_-2px_3px_-2px_rgba(0,0,0,0.5),0_1px_1px_rgba(0,0,0,0.6),0_8px_18px_-10px_rgba(0,0,0,0.55)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#4a4744] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.06),inset_0_-1px_2px_-1px_rgba(0,0,0,0.45),0_1px_2px_rgba(0,0,0,0.5)]"
            >
              <LineChart className="h-5 w-5 shrink-0" />
              تحلیل بازی
            </a>
            <button
              type="button"
              onClick={onClose}
              className="mt-1 text-xs font-semibold text-[#8f8a84] transition-colors hover:text-[#d9d4cd]"
            >
              بعداً
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
