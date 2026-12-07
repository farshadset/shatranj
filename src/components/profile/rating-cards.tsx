"use client";

import { useState, type MouseEvent as ReactMouseEvent } from "react";

/** The time-control categories a game is rated under in the database. */
export type RatingCategory = "bullet" | "blitz" | "rapid" | "daily";

export const RATING_CATEGORY_IDS: RatingCategory[] = ["bullet", "blitz", "rapid", "daily"];

/** One per-category Elo series for the profile's rating cards. */
export interface RatingCategoryStat {
  category: RatingCategory;
  rating: number;
  gamesPlayed: number;
  /** Current rating minus the rating where the recorded series began. */
  change: number;
  /** The rating after each rated game, oldest first. */
  history: number[];
  /** When each history point was recorded, ISO; parallel to history. */
  historyDates: string[];
}

/** The titles and pool icons the rating cards share with the lobby's pools. */
export const RATING_CATEGORY_META: Record<
  RatingCategory,
  { label: string; iconSrc?: string; iconPath?: string }
> = {
  bullet: { label: "Bullet", iconSrc: "/icons/time-controls/bullet.webp" },
  blitz: { label: "Blitz", iconSrc: "/icons/time-controls/blitz.webp" },
  rapid: { label: "Rapid", iconSrc: "/icons/time-controls/rapid.webp" },
  daily: {
    label: "Daily",
    iconPath: "m.93 11.63c3.3-1.33 3.77-2.83 1.77-5.77l-.93-1.33 1.63.5c3.4 1 4.6.1 4.63-3.43l.03-1.6 1 1.27c2.17 2.8 3.7 2.8 5.87 0l1-1.27.03 1.6c.03 3.53 1.23 4.43 4.63 3.43l1.63-.5-.93 1.33c-2 2.93-1.53 4.43 1.77 5.77l.93.37-.93.37c-3.3 1.33-3.77 2.83-1.77 5.77l.93 1.33-1.63-.5c-3.4-1-4.6-.1-4.63 3.43l-.03 1.6-1-1.27c-2.17-2.8-3.7-2.8-5.87 0l-1 1.27-.03-1.6c-.03-3.53-1.23-4.43-4.63-3.43l-1.63.5.93-1.33c2-2.93 1.53-4.43-1.77-5.77l-.93-.37zm5.07.37c0 3.19 2.86 6 6 6 3.18 0 6-2.82 6-6 0-3.14-2.81-6-6-6-3.15 0-6 2.85-6 6zm2 0c0-2.32 1.68-4 4-4 2.35 0 4 1.68 4 4 0 2.35-1.65 4-4 4-2.32 0-4-1.65-4-4zm0 0",
  },
};

/** The chart's chess.com palette — one blue whether the series won or lost. */
const RATING_CHART_COLORS = {
  line: "#749bbf",
  fill: "rgba(116, 155, 191, 0.22)",
};

/**
 * The rating wave under the number, chess.com's overview chart at card size: an
 * area-wave in chess.com's chart blue with the time axis as the hairline beneath
 * it. Points sit on the calendar, chess.com style — a quiet stretch rides as a
 * flat run at the last rating from that game to today instead of compressing
 * the zig-zag — and the vertical span rides a padded domain so the dip only
 * touches the floor when the rating truly collapsed there, never as a side
 * effect of a small drift. Hovering rides the wave: a guide line, a dot on the
 * curve and a small label naming the rating the account had at that moment. A
 * category without points keeps only the axis; one whose rating has not moved
 * draws a flat line through the middle.
 */
function RatingSparkline({ points, dates }: { points: number[]; dates: string[] }) {
  const [hover, setHover] = useState<{
    index: number;
    leftPx: number;
    dotLeftPx: number;
    dotTopPx: number;
  } | null>(null);
  const width = 100;
  const height = 24;
  const n = points.length;
  // Latin digits with Persian month names, like chess.com's label; the year joins
  // once the wave reaches past the current one.
  const yearFormat = new Intl.DateTimeFormat("fa-u-nu-latn", { year: "numeric" });
  const dayFormat = new Intl.DateTimeFormat("fa-u-nu-latn", { day: "numeric", month: "short" });
  const dayYearFormat = new Intl.DateTimeFormat("fa-u-nu-latn", {
    day: "numeric",
    month: "short",
    year: "2-digit",
  });
  const currentYear = yearFormat.format(new Date());

  // Horizontal: the series spans everything recorded, from the first game's date to
  // today, so a quiet stretch rides flat at the last rating instead of squeezing the
  // older games against the recent edge.
  const timed =
    n > 1 &&
    dates.length === n &&
    dates.every((date) => Number.isFinite(new Date(date).getTime()));

  // Vertical: the wave rides a domain padded 30% of the observed range on both
  // sides, so contact with the axis means a genuine rating collapse rather than
  // the chart exaggerating a modest drift to fill the card.
  const lo = Math.min(...points);
  const hi = Math.max(...points);
  const span = hi - lo;
  const pad = span * 0.3;
  const y =
    n > 1
      ? (rating: number) =>
          span === 0
            ? height / 2
            : height - ((rating - (lo - pad)) / (span + pad * 2)) * height
      : () => height / 2;

  const coords: { x: number; y: number; rating: number; date: string }[] = [];
  if (timed) {
    const raw = points
      .map((rating, index) => ({
        rating,
        date: dates[index] ?? "",
        t: new Date(dates[index] ?? "").getTime(),
      }))
      .sort((a, b) => a.t - b.t);
    const first = raw[0];
    const last = raw[raw.length - 1];
    const start = Math.min(first.t, Date.now());
    const end = Math.max(Date.now(), last.t);
    const spanMs = Math.max(end - start, 1);
    const timeX = (t: number) => ((t - start) / spanMs) * width;
    if (timeX(first.t) > 0.5) {
      coords.push({ x: 0, y: y(first.rating), rating: first.rating, date: first.date });
    }
    for (const point of raw) {
      coords.push({ x: timeX(point.t), y: y(point.rating), rating: point.rating, date: point.date });
    }
    if (timeX(last.t) < width - 0.5) {
      coords.push({ x: width, y: y(last.rating), rating: last.rating, date: new Date().toISOString() });
    }
  } else if (n > 1) {
    points.forEach((rating, index) => {
      coords.push({
        x: (index / (n - 1)) * width,
        y: y(rating),
        rating,
        date: dates[index] ?? "",
      });
    });
  } else if (n === 1) {
    // One game recorded: the rating held from that session to today.
    coords.push({ x: 0, y: height / 2, rating: points[0] ?? 1200, date: dates[0] ?? "" });
    coords.push({ x: width, y: height / 2, rating: points[0] ?? 1200, date: new Date().toISOString() });
  }

  const linePath = coords
    .map((coord, index) => `${index === 0 ? "M" : "L"} ${coord.x.toFixed(2)} ${coord.y.toFixed(2)}`)
    .join(" ");
  const areaPath =
    coords.length > 0 ? `${linePath} L ${width} ${height} L 0 ${height} Z` : "";

  const handleMove = (event: ReactMouseEvent<SVGSVGElement>) => {
    if (coords.length === 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const fraction = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const target = fraction * width;
    let best = 0;
    for (let i = 1; i < coords.length; i++) {
      if (Math.abs(coords[i].x - target) < Math.abs(coords[best].x - target)) best = i;
    }
    // The label is clamped so it never hangs past the card on the edge points;
    // the dot and guide line inside the svg stay exactly on the curve.
    const halfLabel = 38;
    const rawLeft = coords[best].x * (rect.width / width);
    setHover({
      index: best,
      leftPx: Math.min(Math.max(rawLeft, halfLabel), Math.max(rect.width - halfLabel, halfLabel)),
      dotLeftPx: coords[best].x * (rect.width / width),
      dotTopPx: coords[best].y * (rect.height / height),
    });
  };

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        aria-hidden="true"
        className="mt-1.5 block h-8 w-full"
        onMouseMove={handleMove}
        onMouseLeave={() => setHover(null)}
      >
        {coords.length > 0 ? (
          <>
            <path d={areaPath} fill={RATING_CHART_COLORS.fill} />
            <path
              d={linePath}
              fill="none"
              stroke={RATING_CHART_COLORS.line}
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </>
        ) : null}
        {/* The time axis chess.com draws under its wave. */}
        <line
          x1="0"
          y1={height - 1}
          x2={width}
          y2={height - 1}
          stroke="#475569"
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
        />
        {hover !== null && coords.length > 0 ? (
          <line
            x1={coords[hover.index].x}
            y1={height - 1}
            x2={coords[hover.index].x}
            y2={0}
            stroke={RATING_CHART_COLORS.line}
            strokeWidth="1"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        ) : null}
      </svg>
      {hover !== null && coords.length > 0 ? (
        <>
          {/* The hovered point's mark is an HTML dot rather than an svg circle:
              the svg stretches to any width while the box stays 24 tall, so a
              circle in the drawing deforms into an oval blob. A fixed-size
              dot in page pixels keeps its round shape and sits on the wave. */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute z-10 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2"
            style={{
              left: hover.dotLeftPx,
              top: hover.dotTopPx,
              backgroundColor: RATING_CHART_COLORS.line,
              borderColor: "#2A2A2A",
            }}
          />
          <div
            className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md border border-[#3A3A3A] bg-[#1E1E1E] px-1.5 py-0.5 shadow-md"
            style={{ left: hover.leftPx, top: hover.dotTopPx - 12 }}
          >
            <span className="text-xs font-bold leading-none text-[#f0f0f0]">
              {coords[hover.index].rating}
            </span>
            <span className="ms-1 text-[9px] leading-none text-[#b3b3b3]" dir="rtl">
              {(yearFormat.format(new Date(coords[hover.index].date)) === currentYear
                ? dayFormat
                : dayYearFormat
              ).format(new Date(coords[hover.index].date))}
            </span>
          </div>
        </>
      ) : null}
    </div>
  );
}

/** The colors the change number and its arrow share. */
const RATING_TREND_COLORS = {
  up: "#34d399",
  down: "#fb7185",
};

/**
 * One card in the profile's Elo row, chess.com's overview cards: the pool icon
 * names the series, the account's Elo in that category sits beneath it, the
 * series' rise or fall rides beside the number, and the rating wave runs under
 * the card on the time axis. The games played count disambiguates a seeded 1200
 * from an earned one.
 */
export function RatingCard({
  label,
  iconSrc,
  iconPath,
  rating,
  gamesPlayed,
  change = 0,
  history = [],
  historyDates = [],
  flagged = false,
  testId,
  changeTestId,
}: {
  label: string;
  iconSrc?: string;
  iconPath?: string;
  rating: number;
  gamesPlayed: number;
  change?: number;
  history?: number[];
  historyDates?: string[];
  flagged?: boolean;
  testId: string;
  changeTestId?: string;
}) {
  const trendColor = change >= 0 ? RATING_TREND_COLORS.up : RATING_TREND_COLORS.down;
  const changeUp = change > 0;
  return (
    <div className="rounded-xl bg-[#2A2A2A] px-2 py-2.5">
      <div className="flex items-center gap-2" dir="ltr">
        {iconSrc ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={iconSrc}
            alt={label}
            width={34}
            height={34}
            className="h-[34px] w-[34px] shrink-0"
          />
        ) : (
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="h-[34px] w-[34px] shrink-0 text-amber-400"
          >
            {/* The sun's thin spikes hollow the glyph out, so visually it runs a
                touch larger than the webp pool icons' mass — full-scale keeps its
                tips on par with the rocket, bolt and stopwatch seen beside it. */}
            <path fill="currentColor" d={iconPath} />
          </svg>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-bold text-slate-400">{label}</p>
          {/* The number row wraps instead of overflowing: on a narrow phone with a
              four-digit rating and a three-digit change there is not room in one
              line, and a nowrap flex would push the chip past the card border. */}
          <div className="flex flex-wrap items-center justify-between gap-x-1.5 gap-y-0.5">
            <span className="flex items-center gap-1">
              <p
                className="text-base font-bold leading-tight text-slate-100 lg:text-lg"
                data-testid={testId}
              >
                {String(rating)}
              </p>
              {flagged ? (
                <span
                  title="در حال بررسی تقلب"
                  aria-label="در حال بررسی تقلب"
                  data-testid="profile-rating-flagged"
                  className="grid h-4 w-4 shrink-0 place-items-center rounded-full border border-amber-400/60 bg-amber-400/10 text-[10px] font-bold leading-none text-amber-300"
                >
                  ؟
                </span>
              ) : null}
            </span>
            {change !== 0 ? (
              <div
                className="flex items-center gap-0.5"
                dir="ltr"
                data-testid={changeTestId}
              >
                <svg aria-hidden="true" viewBox="0 0 24 24" className="h-3 w-3">
                  <path
                    fill={trendColor}
                    d={
                      changeUp
                        ? "m14 20.07c0 1.6-.33 1.93-1.93 1.93h-.13c-1.6 0-1.93-.33-1.93-1.93v-15.57h4zm-11.13-8.14-.07-.07c-1.13-1.13-1.13-1.6 0-2.73l6.37-6.4c1.77-1.73 3.9-1.73 5.67 0l6.37 6.4c1.13 1.13 1.13 1.6 0 2.73l-.07.07c-1.13 1.13-1.6 1.13-2.73 0l-6.4-6.37-6.4 6.37c-1.13 1.13-1.6 1.13-2.73 0zm0 0"
                        : "m10 3.93c0-1.6.33-1.93 1.93-1.93h.13c1.6 0 1.93.33 1.93 1.93v15.57h-4zm11.13 8.14.07.07c1.13 1.13 1.13 1.6 0 2.73l-6.37 6.4c-1.77 1.73-3.9 1.73-5.67 0l-6.37-6.4c-1.13-1.13-1.13-1.6 0-2.73l.07-.07c1.13-1.13 1.6-1.13 2.73 0l6.4 6.37 6.4-6.37c1.13-1.13 1.6-1.13 2.73 0zm0 0"
                    }
                  />
                </svg>
                <span
                  className="text-sm font-bold leading-none"
                  style={{ color: trendColor }}
                >
                  {String(Math.abs(change))}
                </span>
              </div>
            ) : null}
          </div>
        </div>
      </div>
      <RatingSparkline points={history} dates={historyDates} />
      <p className="mt-1 text-[10px] text-slate-500">
        {String(gamesPlayed)} بازی
      </p>
    </div>
  );
}

export function ProfileRatingCard({
  category,
  rating,
  gamesPlayed,
  change,
  history,
  historyDates,
  flagged,
}: {
  category: RatingCategory;
  rating: number;
  gamesPlayed: number;
  change: number;
  history: number[];
  historyDates: string[];
  flagged?: boolean;
}) {
  const meta = RATING_CATEGORY_META[category];
  return (
    <RatingCard
      label={meta.label}
      iconSrc={meta.iconSrc}
      iconPath={meta.iconPath}
      rating={rating}
      gamesPlayed={gamesPlayed}
      change={change}
      history={history}
      historyDates={historyDates}
      flagged={flagged}
      testId={`profile-rating-${category}`}
      changeTestId={`profile-rating-change-${category}`}
    />
  );
}
