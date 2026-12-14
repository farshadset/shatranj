"use client";

import { useEffect, useRef, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { Bot, User } from "lucide-react";

import { CapturedPieces } from "./captured-pieces";
import { ConnectionBars, type ConnectionState } from "./connection-bars";
import { LiveClock } from "./live-clock";
import { RatingSuspicionMark } from "./rating-suspicion-mark";
import { botFaceForRating } from "@/lib/chess/bot-ladder";
import type { PlayerColor } from "@/lib/chess/types";
import type { PromotionSource } from "@/lib/chess/captured";

/**
 * One seat's tag, above or below the board, drawn the way chess.com draws it:
 * the round avatar, then the username with its rating in parentheses, then the
 * material that seat has taken, and the clock pushed to the far end of the row.
 *
 * The page is RTL, so the order is mirrored from chess.com rather than copied: the
 * avatar sits at the start of the row (the right, where a Persian reader starts) and
 * the clock is pushed to the end. Everything inside the name block is left to right
 * on purpose, because a username, a rating and a rating change are Latin text and
 * digits, and "(1450) +12" reads wrongly the moment the row is flipped.
 *
 * The two seats share one background, `#1e1e1e`, so the row reads as a single dark
 * band framing the board rather than as two panels of different weights.
 *
 * That does give up the lifted tag that used to mark the seat to move, and it is worth
 * saying plainly that this is what the turn now rests on: the clock, which goes light
 * on the seat that is running and stays dim on the one that is not. Nothing else about
 * the row changes with the turn.
 *
 * The pieces a seat has taken stay in their own component rather than being redrawn
 * here, so both tags keep counting material the same way the board does.
 */

export type PlayerStripResult = {
  label: string;
  tone: "win" | "loss" | "draw";
  /**
   * What the result did to this seat's rating, when the strip is saying so.
   *
   * A win or a loss already prints the change as its label, so this is set for a draw:
   * a draw between unequal ratings is not a no-op — it moves a point from the
   * higher-rated seat to the lower one — and the word «مساوی» on its own hid that.
   */
  delta?: number | null;
};

export function PlayerStrip({
  color,
  name,
  playerId,
  rating,
  deviation,
  suspicion = null,
  isBot,
  fen,
  moves,
  lead,
  remainingMs,
  activeSince,
  running,
  result,
  botRating = null,
  testIdPrefix,
  profileHref = null,
  variationToggle = null,
  showClock = true,
  connection = null,
  statusNote = null,
  coachLine = null,
  searchProgress = null,
  identityAlign = "end",
}: {
  /** The seat this tag describes. */
  color: PlayerColor;
  name: string;
  /** Null while the seat is empty; also what keeps the generated avatar stable. */
  playerId: string | null;
  rating: number | null;
  /** Departure from this seat's own history in standard deviations, null when unjudged. */
  deviation: number | null;
  /** The stored, temporary review mark for this seat, when one is running. */
  suspicion?: { marks: number; until: string } | null;
  isBot: boolean;
  /** The current position, for the material this seat has taken. */
  fen: string;
  /**
   * The game's moves.
   *
   * The position alone cannot tell a captured pawn from a promoted one, and without this
   * a player who has crowned three pawns is credited with having captured three.
   */
  moves?: PromotionSource[];
  /**
   * How far this seat is ahead on material. Signed from this seat's point of view, so
   * the same number is negative on the other bar; the component draws nothing unless it
   * is positive, which is what keeps a single figure on the board.
   */
  lead?: number;
  remainingMs: number;
  activeSince: number | null;
  /** True while this seat is the side to move. */
  running: boolean;
  /** Rating change or result word once the game is over, null while it runs. */
  result: PlayerStripResult | null;
  /**
   * The strength a bot seat played at, which is which rung's photograph it wears.
   *
   * Separate from `rating` because the two come from different places and only one of
   * them exists on a bot game: `rating` is read off the ratings table, and a bot game is
   * unrated and has no row there at all. The room already puts the rung's own number in
   * `rating` for the bot seat; the analysis page cannot, which is what this is for.
   */
  botRating?: number | null;
  testIdPrefix: "own" | "opponent";
  /**
   * Where this seat's profile lives, when the page knows it.
   *
   * Optional because a seat is not always a site account: a bot has no profile, a
   * guest has no page, and a game imported from lichess or chess.com names somebody
   * who belongs to that site rather than to this one. The caller decides, because
   * only the caller knows which of those a name is.
   */
  profileHref?: string | null;
  /**
   * A key beside the name that swaps the board between the game that was played and the
   * line the engine would have played instead.
   *
   * Passed as state and a callback rather than drawn here, because the strip is a
   * renderer over a seat and this is a question about the game: the room has no such
   * question and passes nothing, and the review page passes the same two things the
   * board is already reading.
   */
  variationToggle?: {
    active: boolean;
    onToggle: () => void;
    /** The engine's moves from this one on, as notation, to be written beside the key. */
    line?: string[];
    /** True while the first of those moves is being searched for. */
    pending?: boolean;
    /** How many moves the answer runs to at most. */
    maxMoves?: number;
    /** The engine's other answers for the position being shown, best first. */
    topMoves?: Array<{ san: string; cp: number }>;
    /** The ply of the position the answer is about: the game's plies played before the
     *  answer's first move. Numbers the answer's plies with the game's own numbering. */
    startPly?: number;
  } | null;
  /**
   * False for a game that is played without a clock, which is every bot game.
   *
   * Not a matter of drawing the clock at zero: a row of zeroes reads as a clock
   * that has run out, so a game with no clock draws no clock at all and the seat
   * takes the room the clock would have occupied.
   */
  showClock?: boolean;
  /**
   * The seat's connection quality, when the page knows it.
   *
   * The room passes its own seat and the opponent's; a seat with nothing to
   * report — a bot, a queue with no opponent yet — passes null and draws nothing,
   * because bars that only ever mean "unknown" are not information.
   */
  connection?: ConnectionState | null;
  /**
   * A short line about why this seat is not answering, when the page knows.
   *
   * Used by the room while the bot's move is being retried: the player sees that
   * something is being attempted instead of a board that silently waits, and the
   * wording points at the connection rather than at the site being broken.
   */
  statusNote?: string | null;
  /**
   * What the coach says about the move this seat has just played.
   *
   * Drawn in the free space opposite the name rather than in a bubble over the
   * board, so a reader on a phone sees the sentence and the position together. It is
   * the seat's own line: the strip of the player the coach is talking about, which
   * is the opponent's strip when the opponent's move is the one being reviewed.
   */
  coachLine?: string | null;
  /**
   * How much of the matchmaking window is left, when the search is running but the
   * panel that normally carries the bar has been minimized.
   *
   * The same determinate bar, scaled down: the reader who closed the panel asked
   * for the board back, not for the search to become invisible.
   */
  searchProgress?: { secondsLeft: number; windowSeconds: number } | null;
  /**
   * Where the identity group (name, rating, avatar) sits in the row.
   *
   * `end` is the long-standing look: the clock at one edge and the player at the
   * other. `start` tucks the group against the clock without moving the clock -
   * used while a room is waiting, where the name is the whole message and the
   * far side of the strip is empty anyway.
   */
  identityAlign?: "start" | "end";
}) {
  /* The scroll box the history runs in, so the reader can be kept at the freshest
     move: the answer grows one ply at a time and the newest move is the one they are
     reading. Anchored left once per growth so a reader who has scrolled back to study
     an earlier move is not dragged forward every render. */
  const historyRef = useRef<HTMLSpanElement | null>(null);
  const lineLength = variationToggle?.line?.length ?? 0;
  useEffect(() => {
    const node = historyRef.current;
    if (!node) return;
    node.scrollLeft = node.scrollWidth;
  }, [lineLength]);
  return (
    <div
      className={[
        "relative flex items-center gap-3 bg-[#1e1e1e] px-3",
        // The coach's sentence wraps to two lines on a phone, so the row is a
        // minimum rather than a fixed height: it stays the old height when there is
        // nothing to say and grows a little when there is.
        coachLine ? "min-h-[80px] py-2 sm:min-h-[72px] sm:py-0" : "h-[72px]",
      ].join(" ")}
      data-testid={`player-strip-${testIdPrefix}`}
    >
      {/* The clock comes first in the source, which is what puts it on the right of a
          right-to-left row: a number that changes every second belongs where the eye
          lands first when reading, and the identity of the player reads after it. The
          row is a flex line, so this is decided by order alone, not by direction. */}
      {/* The better-moves key sits at the strip's right-hand end, on its own: inside
          the name's row it read as part of the name, so the eye took it for a rating or
          an avatar and walked on. At the edge it is a control again — the first thing
          the row meets in a right-to-left strip and far from any text it could be
          mistaken for. */}
      {variationToggle ? (
        <button
          type="button"
          onClick={variationToggle.onToggle}
          aria-pressed={variationToggle.active}
          title={
            variationToggle.active
              ? "بازگشت به بازی بازی‌شده"
              : "نمایش حرکت‌های بهتر"
          }
          aria-label={
            variationToggle.active
              ? "بازگشت به بازی بازی‌شده"
              : "نمایش حرکت‌های بهتر"
          }
          data-testid={`${testIdPrefix}-variation-toggle`}
          className={[
            "relative flex h-7 w-7 shrink-0 items-center justify-center rounded-[4px] transition-colors",
            variationToggle.pending
              ? "cursor-progress bg-[#4a4744] text-[#f0f0f0]"
              : variationToggle.active
                ? "bg-[#4a4744] text-[#f0f0f0]"
                : "text-[#7e766f] hover:bg-[#403d39] hover:text-[#f0f0f0]",
          ].join(" ")}
        >
          {/* The toggle's face is the artwork shipped in the project, not a drawn
            glyph: the picture is the fastest way for a returning player to spot the
            button, so it replaces the old stroke icon one-for-one. It fills the key
            and the crop is to the artwork's drawn content, so the picture's own edge
            is the glyph's edge at the right of the key. */}
          <img
            src="/icons/klid.png"
            alt=""
            width={28}
            height={28}
            className="pointer-events-none h-7 w-7 rotate-90 object-contain"
            aria-hidden="true"
            draggable={false}
          />
        </button>
      ) : null}
      {/* The answer stands at the key: the reader asked the question with the key and
        reads the answer where the key is, rather than across the strip under the name.
        It shrinks to the answer's own length — a capped share of the strip — and
        scrolls inside that when a longer answer outruns its share. */}
      {variationToggle?.pending ? (
        <span className="flex min-w-0 shrink items-center gap-2 whitespace-nowrap text-xs text-[#b9b5ae]">
          <span
            className="overflow-hidden"
            data-testid={`${testIdPrefix}-variation-line`}
            data-pending="true"
          >
            در حال محاسبه بهترین حرکات
          </span>
          <button
            type="button"
            onClick={variationToggle.onToggle}
            aria-label="لغو محاسبه حرکت‌های بهتر"
            data-testid={`${testIdPrefix}-variation-cancel`}
            className="shrink-0 rounded px-1.5 py-0.5 text-[#e6a89c] transition-colors hover:bg-[#403d39] hover:text-[#ffb9aa]"
          >
            لغو
          </button>
        </span>
      ) : variationToggle?.line?.length ? (
        <span
          ref={historyRef}
          className="flex min-w-0 shrink max-w-[45%] items-center gap-x-1.5 overflow-x-auto whitespace-nowrap font-mono text-xs text-[#b9b5ae] [scrollbar-width:thin] [&::-webkit-scrollbar]:h-1 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-[#4a4744] [&::-webkit-scrollbar-track]:bg-transparent"
          data-testid={`${testIdPrefix}-variation-line`}
          dir="ltr"
        >
          {(() => {
            const rows: Array<{
              no: number;
              white?: string;
              black?: string;
            }> = [];
            for (
              let index = 0;
              index < variationToggle.line.length;
              index += 1
            ) {
              const ply = (variationToggle.startPly ?? 0) + index;
              const no = Math.floor(ply / 2) + 1;
              const san = variationToggle.line[index];
              const row = rows.find((entry) => entry.no === no);
              if (row) {
                if (ply % 2 === 0) row.white = san;
                else row.black = san;
              } else {
                rows.push({
                  no,
                  ...(ply % 2 === 0 ? { white: san } : { black: san }),
                });
              }
            }
            /* No slot filler: a pair draws only the moves it has, so a complete
              answer ends on its last move and not on a placeholder. */
            return rows.map((row) =>
              row.white && row.black ? (
                <span key={row.no} className="contents">
                  <span className="shrink-0 text-[#7e766f]" dir="ltr">
                    {row.no + "."}
                  </span>
                  <span className="shrink-0">{row.white}</span>
                  <span className="shrink-0">{row.black}</span>
                </span>
              ) : (
                <span key={row.no} className="contents">
                  <span className="shrink-0 text-[#7e766f]" dir="ltr">
                    {row.no + "."}
                  </span>
                  <span className="shrink-0">{row.white ?? ""}</span>
                  <span className="shrink-0">{row.black ?? ""}</span>
                </span>
              ),
            );
          })()}
        </span>
      ) : null}
      {showClock ? (
        <LiveClock
          remainingMs={remainingMs}
          activeSince={activeSince}
          running={running}
          testId={`${testIdPrefix}-clock`}
        />
      ) : null}
      {/* `flex-1` takes the room left over from the clock, and a right-to-left row puts
          the first of its children against the right-hand end of that room, which left
          the avatar and the name pressed up against the clock with the far side of the
          strip empty. `justify-end` moves them to the other end, so the clock sits at one
          edge and the player at the other. */}
      {/* The coach speaks in the free space between the clock and the identity. Two
          lines at most, the rest on hover, because the strip is a summary and the full
          sentence has a panel of its own. */}
      {coachLine ? (
        <p
          dir="rtl"
          title={coachLine}
          data-testid={`${testIdPrefix}-coach-line`}
          className="line-clamp-2 min-w-0 flex-1 self-center text-xs leading-5 text-[#d8d4ce]"
        >
          {coachLine}
        </p>
      ) : null}
      <div
        className={[
          "flex min-w-0 flex-1 items-center gap-3",
          identityAlign === "start" ? "justify-start" : "justify-end",
        ].join(" ")}
      >
        {/* A column rather than a row, so the material a seat has taken sits under the
          name instead of trailing after it. Beside the name it was the longest thing in
          the bar: a late middlegame runs to eight pawns and a queen, and at that length
          it pushed the rating and the name along with it and shortened the name to
          whatever was left. Underneath, the name gets the width of the bar and the
          material gets a line of its own, and the two no longer compete for either. */}
        <div dir="ltr" className="flex min-w-0 flex-col items-start gap-0.5">
          <div className="flex min-w-0 items-center gap-2">
            {profileHref ? (
              // The name and the number beside it are one identity, so the whole pair
              // opens the profile. The result label stays outside: it is what happened
              // to this seat, not who the seat is.
              <Link
                href={profileHref}
                className="flex min-w-0 items-center gap-2 rounded-[2px] hover:underline"
                data-testid={`${testIdPrefix}-profile-link`}
                title={name}
              >
                <span
                  className="truncate text-base font-semibold leading-tight text-[#f0f0f0]"
                  data-testid={`${testIdPrefix}-name`}
                >
                  {name}
                </span>
                {rating === null ? null : (
                  <span className="shrink-0 text-sm text-[#b9b5ae]">
                    (<span data-testid={`${testIdPrefix}-rating`}>{rating}</span>)
                  </span>
                )}
              </Link>
            ) : (
              <>
                <span
                  className="truncate text-base font-semibold leading-tight text-[#f0f0f0]"
                  data-testid={`${testIdPrefix}-name`}
                >
                  {name}
                </span>
                {rating === null ? null : (
                  // The parentheses belong to the label, not to the number: the number is
                  // read on its own by the rating tests and by anything comparing numbers.
                  <span className="shrink-0 text-sm text-[#b9b5ae]">
                    (<span data-testid={`${testIdPrefix}-rating`}>{rating}</span>)
                  </span>
                )}
              </>
            )}
            <RatingSuspicionMark
              deviation={deviation}
              ownRating={testIdPrefix === "own"}
              suspicion={suspicion}
            />
            {connection ? (
              <ConnectionBars
                state={connection}
                isOwn={testIdPrefix === "own"}
                testId={`${testIdPrefix}-connection`}
              />
            ) : null}
            {statusNote ? (
              <span
                className="shrink-0 animate-pulse rounded-[3px] bg-[#3a3122] px-1.5 py-0.5 text-[10px] font-semibold leading-4 text-[#e8c98a]"
                role="status"
                data-testid={`${testIdPrefix}-status-note`}
              >
                {statusNote}
              </span>
            ) : null}
            {result ? (
              <ResultLabel result={result} testIdPrefix={testIdPrefix} />
            ) : null}
            {/* A keycap, because that is what it is: the same shape as the key that plays
              the line, pressed when the line is what the board is showing. Beside the
              name rather than after the material, so a late middlegame's row of captured
              pieces cannot push it out of the strip. */}
          </div>
          <CapturedPieces
            fen={fen}
            capturer={color}
            testId={`${testIdPrefix}-captured`}
            moves={moves}
            lead={lead}
          />
        </div>
        {/* After the name in the source, which is what puts it on the left of a
            right-to-left row: the picture then reads as the outermost thing at the left
            edge of the strip, with the name, the rating and the captured pieces running
            away from it towards the clock. */}
        {profileHref ? (
          <Link
            href={profileHref}
            aria-label={`پروفایل ${name}`}
            data-testid={`${testIdPrefix}-avatar-link`}
            className="shrink-0 rounded-[4px] transition-opacity hover:opacity-90"
          >
            <PlayerAvatar
              name={name}
              playerId={playerId}
              isBot={isBot}
              botRating={botRating ?? (isBot ? rating : null)}
              testId={`${testIdPrefix}-avatar`}
            />
          </Link>
        ) : (
          <PlayerAvatar
            name={name}
            playerId={playerId}
            isBot={isBot}
            botRating={botRating ?? (isBot ? rating : null)}
            testId={`${testIdPrefix}-avatar`}
          />
        )}
      </div>

      {/* The games-page divider rather than a pressed-in band: a hairline that fades
          out at both ends, so the strip separates from the row under it without
          reading as a shadow. */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-[#3A3A3A] to-transparent"
      />

      {/* The minimized search's countdown, edge to edge along the strip's foot
          rather than a short bar beside the name: it is the progress of the whole
          room waiting, and the name column's width was the name's, not the row's.
          No number is written: the panel that carries the clock is one tap away. */}
      {searchProgress ? (
        <span
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] overflow-hidden bg-[#E8E2D4]/15"
          data-testid={`${testIdPrefix}-search-progress`}
        >
          <span
            className="block h-full bg-[#3A7D78] transition-[width] duration-250 ease-linear"
            style={{
              width: `${Math.min(
                100,
                Math.max(
                  0,
                  ((searchProgress.windowSeconds - searchProgress.secondsLeft) /
                    Math.max(1, searchProgress.windowSeconds)) *
                    100,
                ),
              )}%`,
            }}
          />
        </span>
      ) : null}
    </div>
  );
}

/**
 * The identity half of a player row, with no clock.
 *
 * The same avatar, name and rating the room's own strip draws, minus the clock.
 * A clock is not something a page without a game shows as zero: it is something
 * that page does not have, and a row of zeroes reads as a game that is not
 * running rather than as no game at all.
 */
export function PlayerIdentityBar({
  name,
  playerId,
  rating,
  ratingTestId,
  provisional = false,
  provisionalTestId,
  start,
  surface = "#262421",
  testId = "player-identity-bar",
  edge = "bottom",
  className = "",
}: {
  name: string;
  /** Null while there is nobody to draw; also what keeps the generated avatar stable. */
  playerId: string | null;
  rating: number | null;
  /** Where the rating number goes for whoever is reading the page's markup. */
  ratingTestId?: string;
  /** True while the rating has too few results behind it to be trusted. */
  provisional?: boolean;
  provisionalTestId?: string;
  /**
   * Something to put at the reading end of the row, before the name — a control
   * belonging to the same subject as the identity rather than to the board.
   */
  start?: ReactNode;
  /** The bar's own colour, so two bars either side of one board can match. */
  surface?: string;
  testId?: string;
  /** Which end of a board this row sits against, or 'none' for a free-standing bar. */
  edge?: "top" | "bottom" | "none";
  className?: string;
}) {
  return (
    <div
      className={[
        "flex h-[58px] items-center gap-3 px-3",
        edge === "top"
          ? "rounded-t-[4px]"
          : edge === "bottom"
            ? "rounded-b-[4px]"
            : "rounded-[4px]",
        surface === "#262421" ? "bg-[#262421]" : `bg-[${surface}]`,
        className,
      ].join(" ")}
      data-testid={testId}
    >
      {start}
      {/* The row order is the room's, minus the clock: on a right-to-left row the
          name lands at the start the reader begins from and the portrait at the far
          end, which is where the clock used to be. */}
      <div dir="ltr" className="flex min-w-0 flex-1 items-center gap-2">
        <span
          className="truncate text-base font-semibold leading-tight text-[#f0f0f0]"
          data-testid={`${testId}-name`}
        >
          {name}
        </span>
        {rating === null ? null : (
          // The parentheses belong to the label, not to the number: the number is
          // read on its own by the rating tests and by anything comparing numbers.
          <span className="shrink-0 text-sm text-[#b9b5ae]">
            (<span data-testid={ratingTestId}>{rating}</span>
            {/* A provisional estimate (too few rated results behind it) wears a
                question mark — the 1500 is a default guess, not a standing. */}
            {provisional ? "?" : ""})
          </span>
        )}
        {/* Not shown: whether the rating has settled is a detail of how the number
            is worked out, and next to the number it reads as a warning about the
            number. Kept in the DOM for the tests that assert the rating is still
            provisional, and out of the way of anyone reading the row. */}
        <span
          data-testid={provisionalTestId ?? `${testId}-provisional`}
          className="sr-only"
        >
          {provisional ? "مقدم" : ""}
        </span>
      </div>
      <PlayerAvatar name={name} playerId={playerId} isBot={false} />
    </div>
  );
}

function ResultLabel({
  result,
  testIdPrefix,
}: {
  result: PlayerStripResult;
  testIdPrefix: "own" | "opponent";
}) {
  if (result.tone === "draw") {
    return (
      <span className="flex shrink-0 items-center gap-1 text-xs text-yellow-400">
        {result.label}
        {typeof result.delta === "number" && result.delta !== 0 ? (
          // The number keeps the sign of the change, not the colour of the result: a
          // drawn game is still yellow, while the point it moved is red for the seat
          // that lost it and green for the seat that gained it.
          <span
            dir="ltr"
            className={[
              "font-bold",
              result.delta > 0 ? "text-green-400" : "text-red-400",
            ].join(" ")}
            data-testid={`${testIdPrefix}-result-delta`}
          >
            {result.delta > 0 ? `+${result.delta}` : result.delta}
          </span>
        ) : null}
      </span>
    );
  }
  return (
    <span
      className={[
        "shrink-0 text-xs font-bold",
        result.tone === "win" ? "text-green-400" : "text-red-400",
      ].join(" ")}
      dir="ltr"
      data-testid={`${testIdPrefix}-result-delta`}
    >
      {result.label}
    </span>
  );
}

/**
 * The round portrait chess.com puts at the start of the player row.
 *
 * A room carries no avatar, no country and no profile of any kind — a seat is only
 * `{id, name}` — so the portrait is generated: the seat's initials on a colour derived
 * from its id, which is stable for the length of the game and differs between the two
 * seats. The alternative was an empty circle, which tells a player nothing about who
 * they are looking at.
 *
 * Exported because the analysis column has to name the same two players and draw them
 * the same way: a second portrait implementation would give the same person two
 * colours in two places on the same page.
 */
export function PlayerAvatar({
  name,
  playerId,
  isBot,
  botRating = null,
  testId,
  size = "md",
}: {
  name: string;
  playerId: string | null;
  isBot: boolean;
  /** The strength the bot plays at, which is which rung's photograph it wears. */
  botRating?: number | null;
  testId?: string;
  /**
   * `md` is the room's own size, for a row the avatar heads.
   *
   * `sm` and `lg` are the analysis column's: a portrait beside a number has to leave the
   * number room, and a portrait that heads a column of two players has to be big enough
   * to be recognised as a person rather than as a token.
   */
  size?: "sm" | "md" | "lg";
}) {
  const box =
    size === "lg"
      ? "h-16 w-16 text-lg"
      : size === "sm"
        ? "h-8 w-8 text-xs"
        : "h-10 w-10 text-sm";
  const glyph =
    size === "lg" ? "h-7 w-7" : size === "sm" ? "h-4 w-4" : "h-5 w-5";
  const base = `flex ${box} shrink-0 items-center justify-center overflow-hidden rounded-[4px] font-bold`;

  if (isBot) {
    // The rung's own photograph where the seat recorded the strength it played at, so
    // the same bot is the same face in the picker, in the room and on the analysis page.
    // The drawn robot stays as the fallback for a game stored before the strength was:
    // better a robot than a photograph of a bot nobody played.
    const face = botFaceForRating(botRating);
    if (face !== null) {
      return (
        <span
          className={`${base} relative`}
          data-testid={testId ? `${testId}-bot` : undefined}
          title="این حریف یک ربات است، نه یک بازیکن"
          aria-hidden
        >
          <Image src={face} alt="" fill sizes="64px" className="object-cover" />
        </span>
      );
    }

    // The picture, not a word, is what says this seat is a bot. The name beside it
    // is the rung the player chose, and a badge reading "ربات" on top of that said
    // the same thing a third time.
    return (
      <span
        className={`${base} bg-[#283233] text-[#bfe0dc]`}
        data-testid={testId ? `${testId}-bot` : undefined}
        title="این حریف یک ربات است، نه یک بازیکن"
        aria-hidden
      >
        <Bot className={glyph} />
      </span>
    );
  }
  if (playerId === null) {
    return (
      <span
        className={`${base} bg-[#3a3937] text-[#a9a49c]`}
        data-testid={testId}
        aria-hidden
      >
        <User className={glyph} />
      </span>
    );
  }

  const hue = hashHue(playerId);
  return (
    <span
      className={`${base} uppercase`}
      style={{
        backgroundColor: `hsl(${hue} 42% 30%)`,
        color: `hsl(${hue} 70% 88%)`,
      }}
      data-testid={testId}
      aria-hidden
    >
      {initialsOf(name)}
    </span>
  );
}

/** A stable hue per seat, so the same player keeps the same colour all game. */
function hashHue(seed: string): number {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  }
  return hash % 360;
}

function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2);
  return words[0][0] + words[1][0];
}
