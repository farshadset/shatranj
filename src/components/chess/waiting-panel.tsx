"use client";

/**
 * The panel that covers the board while the room is waiting for an opponent.
 *
 * Shaped in three bands — a heading bar, a body, and a footer of actions — because the
 * panel is asked for three different things at once and they belong at three different
 * levels of urgency. The heading says which of the three states this is, the body
 * explains it in a sentence, and the footer offers what can be done about it. Running
 * them together, as an earlier version did, left a title floating above two paragraphs
 * that both read like more of the title.
 *
 * The heading carries an icon because the three states differ more by cause than by
 * wording — one is a search in progress, one is a friend who has not arrived, and one
 * is a search that found nobody — and a picture settles which of those is happening
 * before the words are read.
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
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4 backdrop-blur-[2px]"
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
        className="relative z-10 w-full max-w-sm overflow-hidden rounded-[10px] border border-[#3f3b38] bg-[#262421] shadow-[0_18px_50px_-12px_rgba(0,0,0,0.85)]"
      >
        {/* Heading: which of the three states this is, and the way out of it. The
            close sits in the bar rather than floating over the corner, because a
            control that overlaps the content has to be positioned against every
            padding the content might want. */}
        <header className="flex items-center gap-2 border-b border-[#3f3b38] px-4 py-3">
          <span
            aria-hidden="true"
            data-testid="waiting-panel-icon"
            className={[
              "flex h-6 w-6 shrink-0 items-center justify-center text-[#e6e3de]",
            ].join(" ")}
          >
            <span className="h-5 w-5 [&>svg]:h-full [&>svg]:w-full">
              {copy.icon}
            </span>
          </span>
          <h2
            id="waiting-panel-title"
            className="flex-1 text-base font-bold text-[#ffffff]"
            data-testid={
              variant === "noOpponent"
                ? "waiting-title-not-found"
                : "waiting-panel-title"
            }
          >
            {copy.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            data-testid="waiting-close-btn"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] text-[#b9b5ae] transition hover:bg-[#403d39] hover:text-[#ffffff]"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
              className="h-4 w-4"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </header>

        <div className="px-5 py-4 text-center">
          {isSearching ? (
            <p
              className="text-sm leading-6 text-[#e6e3de]"
              data-testid="waiting-searching-text"
            >
              {copy.body}
            </p>
          ) : (
            // The place the Google ad unit goes once its tag arrives. Sized and
            // outlined now so the dialog does not change shape when it lands.
            <div
              data-testid="waiting-ad-slot"
              className="flex min-h-[120px] w-full items-center justify-center rounded-[4px] border border-dashed border-[#3f3b38] bg-[#2a2724] p-4 text-center text-xs leading-5 text-[#7e766f]"
            >
              جای بنر تبلیغات
            </div>
          )}

          {/* Fifteen seconds is past the ten-second line where a spinner stops
              being reassurance and starts being doubt, so this is a determinate bar
              and it fills rather than drains: a bar that empties reads as a warning,
              and the same wait shown as work completed reads as the system working. */}
          {isSearching ? (
            <div className="mt-4">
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
                  className="relative h-full overflow-hidden rounded-full bg-[#2F6A66] transition-[width] duration-[250ms] ease-linear"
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
        </div>

        {/* Actions in their own band, below a rule. While the search is still running
            the only action offered is the one that ends the wait usefully: NN/G's rule
            for anything past ten seconds is that the reader needs a way to spend the
            time or to stop waiting, and "try again" beside a live search would be
            asking for a decision nobody has been given. A bot starts this second. */}
        {isSearching ? (
          <footer className="border-t border-[#3f3b38] px-4 py-4">
            <a
              href="/bot"
              data-testid="waiting-bot-btn"
              className="block w-full rounded-[4px] border border-[#4a4744] bg-[#2f2c29] px-3 py-2.5 text-center text-sm font-semibold text-[#e6e3de] shadow-[inset_0_1px_0_rgba(232,226,212,0.14),inset_0_-2px_3px_-2px_rgba(0,0,0,0.5),0_1px_1px_rgba(0,0,0,0.65),0_8px_18px_-10px_rgba(0,0,0,0.55)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#403d39] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.09),inset_0_-1px_2px_-1px_rgba(0,0,0,0.45),0_1px_2px_rgba(0,0,0,0.5)]"
            >
              بازی با ربات
            </a>
          </footer>
        ) : (
          <footer className="space-y-2 border-t border-[#3f3b38] px-4 py-4">
            <button
              type="button"
              onClick={onRetry}
              disabled={isRetryingMatch}
              data-testid="waiting-retry-btn"
              className="w-full rounded-[4px] bg-[#2F6A66] px-3 py-2.5 text-sm font-semibold text-[#E8E2D4] shadow-[inset_0_1px_0_rgba(232,226,212,0.18),inset_0_-2px_3px_-2px_rgba(0,0,0,0.45),0_1px_1px_rgba(20,44,42,0.75),0_8px_18px_-10px_rgba(0,0,0,0.6)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#3A7D78] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.12),inset_0_-1px_2px_-1px_rgba(0,0,0,0.4),0_1px_2px_rgba(20,44,42,0.5)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isRetryingMatch ? "در حال تلاش..." : "تلاش مجدد"}
            </button>
            <button
              type="button"
              onClick={onShare}
              data-testid="waiting-share-btn"
              className="w-full rounded-[4px] border border-[#4a4744] bg-transparent px-3 py-2.5 text-sm font-semibold text-[#ffffff] shadow-[inset_0_1px_0_rgba(232,226,212,0.10),0_1px_1px_rgba(0,0,0,0.45),0_6px_16px_-12px_rgba(0,0,0,0.6)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#403d39] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.06),0_1px_2px_rgba(0,0,0,0.45)]"
            >
              اشتراک‌گذاری لینک
            </button>
            <a
              href="/bot"
              data-testid="waiting-bot-btn"
              className="block w-full rounded-[4px] border border-[#4a4744] bg-[#2f2c29] px-3 py-2.5 text-center text-sm font-semibold text-[#e6e3de] shadow-[inset_0_1px_0_rgba(232,226,212,0.14),inset_0_-2px_3px_-2px_rgba(0,0,0,0.5),0_1px_1px_rgba(0,0,0,0.65),0_8px_18px_-10px_rgba(0,0,0,0.55)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#403d39] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.09),inset_0_-1px_2px_-1px_rgba(0,0,0,0.45),0_1px_2px_rgba(0,0,0,0.5)]"
            >
              بازی با ربات
            </a>
          </footer>
        )}
      </section>
    </div>
  );
}
