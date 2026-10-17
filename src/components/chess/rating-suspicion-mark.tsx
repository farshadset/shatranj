"use client";

import { HelpCircle, BadgeAlert } from "lucide-react";

/**
 * The mark beside a rated player's number.
 *
 * Display only. It reports that a game was measurably out of line with that player's own
 * history and nothing more: it writes nothing, changes no rating, and issues no warning.
 * A player can carry this mark without ever having been warned, and while the detector
 * is disarmed they always will be, because disarming stops warnings rather than
 * measurement. The two are separate switches and only one of them gates this.
 *
 * The mark escalates by the size of the departure rather than by repetition, because
 * repetition cannot happen here: nothing is being issued. A player whose last game sat one
 * standard deviation from their own average gets the question mark, which is the same cut
 * the decision rule uses and which was measured to mark about six and a half percent of
 * honest games in this application's own three-minute format. Three deviations is rarer
 * in honest play by a wide margin, so the second mark is held back for it.
 *
 * Deliberately understated. One icon, no number, no deviation figure in the hover text:
 * beside a public rating the mark already reads as an accusation, and a figure next to it
 * would invite reading it as a measurement of guilt. It is not one, and the text says the
 * rating is under review rather than that cheating was found.
 *
 * Both seats are marked, including the viewer's own rating, because the rating is public
 * in the room. A mark only its owner could see would tell nobody anything.
 */
export function RatingSuspicionMark({
  deviation,
  ownRating,
}: {
  /** Departure from the player's own history in standard deviations; null when unjudged. */
  deviation: number | null
  /** True when this is the rating of the person looking at the screen. */
  ownRating?: boolean
}) {
  // An unjudged player is not a cleared player. Returning null here hides the absence of
  // a measurement rather than reporting it, which is right for the mark and wrong for the
  // data, so the absence is carried explicitly rather than implied by a zero.
  if (deviation === null || deviation < 1) return null;

  const repeated = deviation >= 3;
  const who = ownRating ? "شما" : "این بازیکن";

  const label = repeated
    ? `ریتینگ ${who} در آخرین بازی به‌طور محسوسی بالاتر از سطح معمول ${who} بود.`
    : `ریتینگ ${who} کمی بالاتر از سطح معمول ${who} در آخرین بازی بود.`;

  return (
    <span
      title={
        ownRating
          ? `${label} این نشانه یعنی بازی زیر بررسی است، نه اینکه تقلبی ثابت شده باشد. اگر فکر می‌کنید اشتباه شده، درخواست بررسی مجدد بدهید.`
          : `${label} این نشانه یعنی بازی زیر بررسی است، نه اینکه تقلبی ثابت شده باشد.`
      }
      data-testid="rating-suspicion-mark"
      data-deviation={deviation.toFixed(2)}
      data-severity={repeated ? "repeated" : "first"}
      className="inline-flex items-center align-middle text-amber-400/80 transition hover:text-amber-300"
      aria-hidden={false}
    >
      <HelpCircle aria-hidden className="h-3.5 w-3.5" />
      {repeated && <BadgeAlert aria-hidden className="h-3.5 w-3.5 text-red-400/80" />}
      <span className="sr-only">
        {repeated
          ? `ریتینگ ${who} به‌طور محسوسی بالاتر از حد معمول بود و زیر بررسی است`
          : `ریتینگ ${who} کمی بالاتر از حد معمول بود و زیر بررسی است`}
      </span>
    </span>
  );
}