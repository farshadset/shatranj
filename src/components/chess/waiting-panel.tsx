"use client";

import { Bot, RefreshCw, Share2, X } from "lucide-react";

/**
 * The panel that covers the board while the room is waiting for an opponent.
 *
 * The card follows the bot win result: one centred object, a large title, a short
 * explanation, and a column of full-width actions. That shape gives the three states
 * one place to speak from — the medallion says which state this is, the title names it,
 * and the buttons sit where the reader is already looking — instead of a header bar
 * whose small icon competed with the room behind it.
 *
 * The medallion is teal rather than the win card's gold. Waiting is not a result, and
 * borrowing the reward colour here would make "nobody found" read as something earned.
 *
 * Everything is a prop rather than read from anywhere: the panel appears in a game that
 * is waiting, and the state it describes belongs to the room, not to the panel.
 */

export type WaitingPanelVariant = "searching" | "waitingFriend" | "noOpponent";

const COPY: Record<
  WaitingPanelVariant,
  { icon: JSX.Element; title: string; body: string }
> = {
  searching: {
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
    ),
    title: "در حال پیدا کردن حریف",
    body: "در انتظار حریف…",
  },
  waitingFriend: {
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="8" r="4" />
        <path d="M4 20c0-3.3 3.6-6 8-6s8 2.7 8 6" />
      </svg>
    ),
    title: "در انتظار دوست",
    body: "این اتاق منتظر دوسته. می‌تونی لینکش رو براش بفرستی.",
  },
  noOpponent: {
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7.5v5M12 16h.01" />
      </svg>
    ),
    title: "حریفی پیدا نشد",
    body: "می‌تونی دوباره تلاش کنی یا لینک اتاقت رو برای دوستت بفرستی.",
  },
};

export interface WaitingPanelProps {
  variant: WaitingPanelVariant;
  onClose: () => void;
  /** Only meaningful while searching: what is left of the window, in seconds. */
  searchSecondsLeft?: number | null;
  /** The whole search window, so the bar can show how much of it is left. */
  searchWindowSeconds?: number;
  isRetryingMatch?: boolean;
  /** The bot strength, named on the button so nobody has to ask what they will face. */
  onRetry: () => void;
  onShare: () => void;
}

export function WaitingPanel({
  variant,
  onClose,
  searchSecondsLeft = null,
  searchWindowSeconds = 60,
  isRetryingMatch = false,
  onRetry,
  onShare,
}: WaitingPanelProps) {
  const copy = COPY[variant];
  const isSearching = variant === "searching";
  const searchWindow = Math.max(1, searchWindowSeconds);
  const searchProgress = Math.min(
    100,
    Math.max(
      0,
      ((searchWindow - (searchSecondsLeft ?? searchWindow)) / searchWindow) *
        100,
    ),
  );

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      data-testid="waiting-actions-panel"
    >
      {/* The dimmed page behind the dialog is a target like any other: a dialog the
          pointer cannot get past leaves the reader with no way back to the board but
          the close button in its corner. */}
      <button
        type="button"
        aria-label="بستن"
        onClick={onClose}
        className="absolute inset-0 cursor-default"
        data-testid="waiting-backdrop"
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="waiting-panel-title"
        className="relative z-10 max-h-[calc(100dvh-3rem)] w-full max-w-sm overflow-y-auto rounded-2xl bg-[#262421] text-center shadow-[0_24px_80px_rgba(0,0,0,0.7)]"
      >
        {/* The glow belongs to the card, not the page: clipped by its radius and
            placed behind the content so the medallion reads as the source of light. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 left-1/2 h-52 w-52 -translate-x-1/2 rounded-[3rem] bg-[#3A7D78]/25 blur-3xl"
        />

        <button
          type="button"
          onClick={onClose}
          aria-label="بستن"
          data-testid="waiting-close-btn"
          className="absolute left-3 top-3 z-10 rounded-full p-1.5 text-[#8f8a84] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0]"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="relative px-6 pb-6 pt-8">
          <div
            aria-hidden="true"
            data-testid="waiting-panel-icon"
            className="mx-auto flex h-20 w-20 items-center justify-center rounded-[20px] bg-gradient-to-b from-[#6fbdb4] via-[#3A7D78] to-[#24514e] text-[#0c1517] shadow-[0_10px_30px_rgba(58,125,120,0.35)]"
          >
            <span className="h-10 w-10 [&>svg]:h-full [&>svg]:w-full">
              {copy.icon}
            </span>
          </div>

          <h2
            id="waiting-panel-title"
            className="mt-4 text-3xl font-black leading-tight text-[#f7f2e8]"
            data-testid={
              variant === "noOpponent"
                ? "waiting-title-not-found"
                : "waiting-panel-title"
            }
          >
            {copy.title}
          </h2>

          <p
            className="mt-3 text-sm leading-6 text-[#b9b5ae]"
            data-testid={
              isSearching ? "waiting-searching-text" : "waiting-panel-body"
            }
          >
            {copy.body}
          </p>

          {/* Fifteen seconds is past the ten-second line where a spinner stops
              being reassurance and starts being doubt, so this is a determinate bar
              and it fills rather than drains: a bar that empties reads as a warning,
              and the same wait shown as work completed reads as the system working. */}
          {isSearching ? (
            <div className="mt-5">
              <div
                className="h-1.5 w-full overflow-hidden rounded-full bg-[#E8E2D4]/20"
                role="progressbar"
                data-testid="waiting-search-progress"
                aria-label="پیشرفت جست‌وجوی حریف"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(searchProgress)}
              >
                <div
                  className="relative h-full overflow-hidden rounded-full bg-[#3A7D78] transition-[width] duration-[250ms] ease-linear"
                  style={{ width: `${searchProgress}%` }}
                >
                  {/* A light passing over the filled part: the difference between a
                      bar that is moving and a bar that has stopped, which at fifteen
                      seconds is the difference between waiting and being stuck. */}
                  <span className="absolute inset-0 animate-search-sweep bg-gradient-to-l from-transparent via-white/30 to-transparent motion-reduce:hidden" />
                </div>
              </div>
            </div>
          ) : null}

          {/* Actions keep the win card's hierarchy: one filled action the reader came
              for, one quieter full-width alternative, and a text link for the thing
              that is a way out rather than the next step. While the search is still
              running the only action offered is the bot, because NN/G's rule for
              anything past ten seconds is that the reader needs a way to spend the
              time or to stop waiting; "try again" beside a live search would be asking
              for a decision nobody has been given. */}
          <div className="mt-6 flex flex-col gap-2">
            {isSearching ? (
              <a
                href="/bot"
                data-testid="waiting-bot-btn"
                className="flex w-full items-center justify-center gap-2 rounded-[4px] bg-[#2F6A66] px-3 py-2.5 text-sm font-semibold text-[#E8E2D4] shadow-[inset_0_1px_0_rgba(232,226,212,0.18),inset_0_-2px_3px_-2px_rgba(0,0,0,0.45),0_1px_1px_rgba(20,44,42,0.75),0_8px_18px_-10px_rgba(0,0,0,0.6)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#3A7D78] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.12),inset_0_-1px_2px_-1px_rgba(0,0,0,0.4),0_1px_2px_rgba(20,44,42,0.5)]"
              >
                <Bot className="h-5 w-5 shrink-0" />
                بازی با ربات
              </a>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onRetry}
                  disabled={isRetryingMatch}
                  data-testid="waiting-retry-btn"
                  className="flex w-full items-center justify-center gap-2 rounded-[4px] bg-[#2F6A66] px-3 py-2.5 text-sm font-semibold text-[#E8E2D4] shadow-[inset_0_1px_0_rgba(232,226,212,0.18),inset_0_-2px_3px_-2px_rgba(0,0,0,0.45),0_1px_1px_rgba(20,44,42,0.75),0_8px_18px_-10px_rgba(0,0,0,0.6)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#3A7D78] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.12),inset_0_-1px_2px_-1px_rgba(0,0,0,0.4),0_1px_2px_rgba(20,44,42,0.5)] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <RefreshCw
                    className={[
                      "h-5 w-5 shrink-0",
                      isRetryingMatch ? "animate-spin" : "",
                    ].join(" ")}
                  />
                  {isRetryingMatch ? "در حال تلاش..." : "تلاش مجدد"}
                </button>
                <button
                  type="button"
                  onClick={onShare}
                  data-testid="waiting-share-btn"
                  className="flex w-full items-center justify-center gap-2 rounded-[4px] bg-[#403d39] px-3 py-2.5 text-sm font-semibold text-[#e6e2da] shadow-[inset_0_1px_0_rgba(232,226,212,0.12),inset_0_-2px_3px_-2px_rgba(0,0,0,0.5),0_1px_1px_rgba(0,0,0,0.6),0_8px_18px_-10px_rgba(0,0,0,0.55)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#4a4744] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.06),inset_0_-1px_2px_-1px_rgba(0,0,0,0.45),0_1px_2px_rgba(0,0,0,0.5)]"
                >
                  <Share2 className="h-5 w-5 shrink-0" />
                  اشتراک‌گذاری لینک
                </button>
                <a
                  href="/bot"
                  data-testid="waiting-bot-btn"
                  className="mt-1 flex items-center justify-center gap-2 text-xs font-semibold text-[#8f8a84] transition-colors hover:text-[#d9d4cd]"
                >
                  <Bot className="h-4 w-4 shrink-0" />
                  بازی با ربات
                </a>
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
