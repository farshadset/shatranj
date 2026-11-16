"use client";

import { useEffect, useState } from "react";

import { toPersianDigits } from "@/lib/news/format";
import { DISCONNECT_GRACE_MS } from "@/lib/chess/connection-lag";

/**
 * The four-bar connection mark chess.com puts beside a name.
 *
 * Two of these sit on a game: the reader's own connection, measured on the poll
 * this page already makes every few seconds, and the opponent's, which the server
 * relays from what their polls reported. Both are display only — a lag figure is a
 * claim about a wire, never a decision — so the thresholds are deliberately wide:
 * a bar that flickers between three and four on every poll is noise, and four
 * buckets at 250/500/1000ms keep a jittery link on one steady level.
 *
 * The bars are equal and the lit ones are white, because the count is the message
 * and colour only carries the two states that matter beyond it: one lit bar is red
 * (the link is barely alive) and a silent link is every bar red and blinking, with
 * the server's thirty-second verdict counting down beside it.
 */

export interface ConnectionState {
  lagMs: number | null;
  /** True when the reports have stopped arriving, or two polls in a row failed. */
  down: boolean;
  /**
   * Client-frame moment the silence began.
   *
   * Own silence is stamped by this browser the moment its polls started failing;
   * the opponent's is their last report's arrival, carried in from the server's
   * age. The countdown is computed against it, so what the reader watches is the
   * same thirty seconds the server is counting.
   */
  downAt?: number | null;
}

const HEIGHTS = [12, 12, 12, 12];

/** `lagMs` to a lit-bar count: 4 under 250ms, 3 under half a second, 2 under a second, else 1. */
export function connectionLevel(state: ConnectionState): number {
  if (state.down || state.lagMs === null) return 0;
  if (state.lagMs < 250) return 4;
  if (state.lagMs < 500) return 3;
  if (state.lagMs < 1000) return 2;
  return 1;
}

const WORDS = ["قطع", "ضعیف", "متوسط", "خوب", "عالی"] as const;

const LIT_WHITE = "#f0f0f0";
const WEAK_RED = "#f87171";
const UNLIT = "#4a4744";

export function ConnectionBars({
  state,
  isOwn,
  testId,
}: {
  state: ConnectionState;
  isOwn: boolean;
  testId: string;
}) {
  const level = connectionLevel(state);
  // The countdown ticks its own second, and only while there is something to count:
  // a mark that is merely showing quality must not cost the page a timer.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!state.down) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [state.down]);

  const downAt = state.downAt ?? (state.down ? now : null);
  const secondsLeft = state.down
    ? Math.max(0, Math.ceil((DISCONNECT_GRACE_MS - (now - (downAt ?? now))) / 1000))
    : null;

  const word = WORDS[level];
  const label = isOwn ? `اتصال شما: ${word}` : `اتصال حریف: ${word}`;
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-testid={testId}
      data-level={level}
      dir="ltr"
      className="flex shrink-0 items-center gap-[3px]"
    >
      <span className="flex items-center gap-[2px]">
        {HEIGHTS.map((height, index) => {
          const lit = index < level;
          // White is the mark of a working link, whatever its grade; red is
          // reserved for the two states a player must notice: one bar of life,
          // and the silence where every bar burns red at once.
          const color = !lit
            ? level === 0
              ? WEAK_RED
              : UNLIT
            : level === 1
              ? WEAK_RED
              : LIT_WHITE;
          return (
            <span
              key={index}
              aria-hidden="true"
              style={{
                height,
                width: 3,
                backgroundColor: color,
              }}
              className={
                level === 0 ? "animate-pulse rounded-[1px]" : "rounded-[1px]"
              }
            />
          );
        })}
      </span>
      {secondsLeft !== null ? (
        <span
          dir="rtl"
          className="whitespace-nowrap text-[10px] font-semibold leading-none text-[#f87171]"
          data-testid={`${testId}-countdown`}
        >
          {toPersianDigits(String(secondsLeft))} ثانیه
        </span>
      ) : null}
    </span>
  );
}
