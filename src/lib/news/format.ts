/**
 * Showing an article's age in Persian.
 *
 * The times in the news list are relative — "۳ ساعت پیش" rather than a date — because the
 * only question a reader has about a headline is whether it is worth opening, and an
 * absolute timestamp makes them work that out. The digits are Persian too, which is what
 * the rest of this interface does, so a list of headlines with Latin numerals in the
 * timestamps would read as coming from somewhere else.
 */

/** The digits a Persian reader reads, in order from zero. */
const PERSIAN_DIGITS = ["۰", "۱", "۲", "۳", "۴", "۵", "۶", "۷", "۸", "۹"];

/**
 * Replaces Latin digits with Persian ones.
 *
 * Applied to the whole formatted string rather than to each number, because the units
 * around them ("ساعت", "روز") carry the digits too and doing it in one pass cannot miss
 * one.
 */
export function toPersianDigits(value: string): string {
  return value.replace(/\d/g, (digit) => PERSIAN_DIGITS[Number(digit)]);
}

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;

/**
 * How long ago something was, in the largest unit that still reads as recent.
 *
 * Rounded down rather than to nearest, so "۲ ساعت پیش" does not become "۱ ساعت پیش" one
 * minute early and then jump to two. Past a week the day count stops being useful to
 * compare against, so the date is shown instead of a number that has quietly stopped
 * meaning anything.
 */
export function formatRelativeTime(
  isoDate: string | null,
  now: number = Date.now(),
): string {
  if (!isoDate) return "";

  const timestamp = Date.parse(isoDate);
  if (!Number.isFinite(timestamp)) return "";

  const elapsed = Math.max(0, now - timestamp);

  if (elapsed < MINUTE_MS) return "همین الان";
  if (elapsed < HOUR_MS)
    return `${toPersianDigits(String(Math.floor(elapsed / MINUTE_MS)))} دقیقه پیش`;
  if (elapsed < DAY_MS)
    return `${toPersianDigits(String(Math.floor(elapsed / HOUR_MS)))} ساعت پیش`;
  if (elapsed < WEEK_MS)
    return `${toPersianDigits(String(Math.floor(elapsed / DAY_MS)))} روز پیش`;

  const date = new Date(timestamp);
  const month = new Intl.DateTimeFormat("fa-IR", { month: "long" }).format(
    date,
  );
  const day = toPersianDigits(String(date.getDate()));
  return `${day} ${month}`;
}
/**
 * A date the way a Persian reader writes it: ۲۶ شهریور ۱۴۰۵.
 *
 * The calendar months are named rather than numbered, because a card is read at a
 * glance and "۵/۶/۱۴۰۵" is two reads, not one.
 */
const PERSIAN_MONTHS = [
  "فروردین",
  "اردیبهشت",
  "خرداد",
  "تیر",
  "مرداد",
  "شهریور",
  "مهر",
  "آبان",
  "آذر",
  "دی",
  "بهمن",
  "اسفند",
];

export function formatPersianDate(isoDate: string | null): string | null {
  if (!isoDate) return null;
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
    year: "numeric",
    month: "long",
    day: "numeric",
  }).formatToParts(date);
  const value = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";
  const month =
    PERSIAN_MONTHS.find((name) =>
      value("month").startsWith(name.slice(0, 4)),
    ) ?? value("month");
  const day = value("day");
  const year = value("year");
  if (!day || !year || !month) return null;
  return toPersianDigits(`${day} ${month} ${year}`);
}
