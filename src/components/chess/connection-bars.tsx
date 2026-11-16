"use client";

/**
 * The four-bar connection mark chess.com puts beside a name.
 *
 * Two of these sit on a game: the reader's own connection, measured on the poll
 * this page already makes every few seconds, and the opponent's, which the server
 * relays from what their polls reported. Both are display only — a lag figure is a
 * claim about a wire, never a decision — so the thresholds are deliberately wide:
 * a bar that flickers between three and four on every poll is noise, and four
 * buckets at 250/500/1000ms keep a jittery link on one steady level.
 */

export interface ConnectionState {
  lagMs: number | null;
  /** True when the reports have stopped arriving, or two polls in a row failed. */
  down: boolean;
}

const HEIGHTS = [4, 7, 10, 13];

/** `lagMs` to a lit-bar count: 4 under 250ms, 3 under half a second, 2 under a second, else 1. */
export function connectionLevel(state: ConnectionState): number {
  if (state.down || state.lagMs === null) return 0;
  if (state.lagMs < 250) return 4;
  if (state.lagMs < 500) return 3;
  if (state.lagMs < 1000) return 2;
  return 1;
}

const WORDS = ["قطع", "ضعیف", "متوسط", "خوب", "عالی"] as const;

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
  // Three and four read as healthy and share the green; two is a link that works
  // but hesitates; one is a link on the way down; zero means the reports stopped.
  const litColor =
    level >= 3 ? "#4ade80" : level === 2 ? "#fbbf24" : level === 1 ? "#f87171" : "#f87171";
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
      className="flex shrink-0 items-end gap-[2px]"
    >
      {HEIGHTS.map((height, index) => {
        const lit = index < level;
        return (
          <span
            key={index}
            aria-hidden="true"
            style={{
              height,
              width: 3,
              backgroundColor: lit
                ? litColor
                : level === 0
                  ? "rgba(248,113,113,0.35)"
                  : "#4a4744",
            }}
            className={
              level === 0 ? "animate-pulse rounded-[1px]" : "rounded-[1px]"
            }
          />
        );
      })}
    </span>
  );
}
