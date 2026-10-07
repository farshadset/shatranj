"use client";

import { HelpCircle, BadgeAlert } from "lucide-react";

/**
 * The mark beside a rated player's number.
 *
 * Two marks rather than one, and the pair means something. A question mark says
 * this player is under review; an exclamation says review has repeated. Rendering
 * both for a first warning would waste the second mark on the least serious case,
 * and rendering only the exclamation would make a single mistaken warning look like
 * a conviction.
 *
 * The escalation is driven by warnings issued, which is already recorded and
 * already the thing that widens the gap between warnings. Nothing new is measured
 * here; the marker only reads what the decision path already concluded.
 *
 * Both marks appear next to the opponent's rating as well as the player's own,
 * because the rating is public in the room. A mark only one person could see would
 * not be a mark at all, since the whole purpose is that a player can decide for
 * themselves whether to play.
 *
 * The wording on hover stays restrained and says the rating is under review rather
 * than that cheating was proved, because the detector produces a suspicion and not
 * a verdict.
 */
export function RatingSuspicionMark({
  warningsIssued,
  ownRating,
}: {
  warningsIssued: number;
  /** True when this is the rating of the person looking at the screen. */
  ownRating?: boolean;
}) {
  if (warningsIssued <= 0) return null;

  // A first warning is the ambiguous case, so it gets the ambiguous mark. The
  // exclamation is held back until the pattern has repeated, which is what
  // separates a player the detector flagged once from one it keeps flagging.
  const repeated = warningsIssued >= 2;
  const times =
    warningsIssued === 1
      ? "یک بار"
      : `${warningsIssued.toLocaleString("fa-IR")} بار`;

  const label = repeated
    ? `ریتینگ این بازیکن ${times} هشدار داده شده است.`
    : `ریتینگ این بازیکن یک بار هشدار داده شده است.`;

  return (
    <span
      title={ownRating ? `${label} اگر فکر می‌کنید اشتباه شده، درخواست بررسی مجدد بدهید.` : label}
      data-testid="rating-suspicion-mark"
      data-warnings={warningsIssued}
      data-severity={repeated ? "repeated" : "first"}
      className="inline-flex items-center gap-0.5 align-middle text-amber-400/90 transition hover:text-amber-300"
    >
      <HelpCircle aria-hidden className="h-3.5 w-3.5" />
      {repeated && (
        <BadgeAlert aria-hidden className="h-3.5 w-3.5 text-red-400/90" />
      )}
      <span className="sr-only">
        {repeated
          ? `ریتینگ ${ownRating ? "شما" : "این بازیکن"} بارها هشدار داده شده است`
          : `ریتینگ ${ownRating ? "شما" : "این بازیکن"} یک بار هشدار داده شده است`}
      </span>
    </span>
  );
}