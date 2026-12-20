"use client";

import { LineChart, Loader2, LogOut, MinusCircle, RefreshCw, Swords, Trophy, X } from "lucide-react";
import type { ReactNode } from "react";

import { toPersianDigits } from "@/lib/news/format";
import type { RoomSnapshot } from "@/lib/chess/types";
import {
  gameResultText,
  isNoContestTimeout,
  NO_CONTEST_REASON,
} from "@/lib/chess/game-result";

/**
 * How the finished game looks from this player's seat.
 *
 * Aborted games are their own outcome rather than a draw, because nobody
 * played them and the reward or the loss colour would be a verdict on a game
 * that never happened.
 */
export type GameOverOutcome =
  | "won"
  | "lost"
  | "drawn"
  | "whiteWon"
  | "blackWon"
  | "aborted"
  | "noResult";

export function gameOverOutcome(
  snapshot: RoomSnapshot,
  playerColor: "white" | "black" | null,
): GameOverOutcome {
  // One side never moved and the clock ran out on it: nothing was played, so
  // nothing was won - the same neutral card as an aborted opening, worded for
  // what happened.
  if (snapshot.drawReason === NO_CONTEST_REASON || isNoContestTimeout(snapshot)) {
    return "noResult";
  }
  if (snapshot.drawReason?.startsWith("aborted:")) return "aborted";
  // Fewer than two plies and no winner: both seats must have made a half-move
  // before there is a result to call a draw, so the unfinished game is a
  // cancellation rather than a مساوی.
  if (
    !snapshot.winner &&
    snapshot.moves.length < 2 &&
    snapshot.status !== "active" &&
    snapshot.status !== "waiting"
  ) {
    return "aborted";
  }
  // A timeout with no winner was not a flag fall — the room was closed without a
  // result. Calling that a draw put a «مساوی» title over a reason that named a
  // winner, which is the contradiction this guard removes.
  if (snapshot.status === "timeout" && !snapshot.winner) return "aborted";
  if (!snapshot.winner) return "drawn";
  if (!playerColor) {
    return snapshot.winner === "white" ? "whiteWon" : "blackWon";
  }
  return snapshot.winner === playerColor ? "won" : "lost";
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, "0");
  return `${toPersianDigits(String(minutes))}:${toPersianDigits(seconds)}`;
}

interface OutcomeStyle {
  icon: ReactNode;
  medallion: string;
  title: string;
}

const OUTCOME_STYLES: Record<GameOverOutcome, OutcomeStyle> = {
  won: {
    icon: <Trophy strokeWidth={2.2} />,
    medallion:
      "bg-gradient-to-b from-[#f7df8c] via-[#e8b74a] to-[#b87918] text-[#3b2a0b] shadow-[0_10px_30px_rgba(232,183,74,0.35)]",
    title: "برنده شدی!",
  },
  whiteWon: {
    icon: <Trophy strokeWidth={2.2} />,
    medallion:
      "bg-gradient-to-b from-[#f7df8c] via-[#e8b74a] to-[#b87918] text-[#3b2a0b] shadow-[0_10px_30px_rgba(232,183,74,0.35)]",
    title: "برد سفید",
  },
  blackWon: {
    icon: <Trophy strokeWidth={2.2} />,
    medallion:
      "bg-gradient-to-b from-[#f7df8c] via-[#e8b74a] to-[#b87918] text-[#3b2a0b] shadow-[0_10px_30px_rgba(232,183,74,0.35)]",
    title: "برد سیاه",
  },
  lost: {
    icon: <Swords strokeWidth={2.2} />,
    medallion:
      "bg-gradient-to-b from-[#8f8a84] via-[#57544f] to-[#37342f] text-[#f0f0f0] shadow-[0_10px_30px_rgba(0,0,0,0.45)]",
    title: "باختی",
  },
  drawn: {
    icon: <MinusCircle strokeWidth={2.2} />,
    medallion:
      "bg-gradient-to-b from-[#6fbdb4] via-[#3A7D78] to-[#24514e] text-[#0c1517] shadow-[0_10px_30px_rgba(58,125,120,0.35)]",
    title: "مساوی",
  },
  aborted: {
    icon: <MinusCircle strokeWidth={2.2} />,
    medallion:
      "bg-gradient-to-b from-[#6fbdb4] via-[#3A7D78] to-[#24514e] text-[#0c1517] shadow-[0_10px_30px_rgba(58,125,120,0.35)]",
    title: "بازی لغو شد",
  },
  noResult: {
    icon: <MinusCircle strokeWidth={2.2} />,
    medallion:
      "bg-gradient-to-b from-[#6fbdb4] via-[#3A7D78] to-[#24514e] text-[#0c1517] shadow-[0_10px_30px_rgba(58,125,120,0.35)]",
    title: "بازی بدون نتیجه ماند",
  },
};

export interface GameOverModalProps {
  snapshot: RoomSnapshot;
  /** The seat this browser holds, from which the result is named. */
  playerColor: "white" | "black" | null;
  /** True while this side's own rematch offer is standing and still answerable. */
  rematchPending?: boolean;
  /**
   * Seconds the standing offer has left. Locked to `rematchPending` being true;
   * the two arrive together so the countdown on the button is live rather than
   * frozen at whatever it read when the offer was made.
   */
  rematchPendingSecondsLeft?: number | null;
  /**
   * The other seat is known to be empty — the server said so the last time a
   * rematch was asked for. Asked again it would be refused the same way, so the
   * control is drawn off instead of armed for another no.
   */
  rematchLocked?: boolean;
  /**
   * What the result did to this seat's rating, when the game was rated.
   *
   * Null for a game that was never rated — a bot game, or one too short to be a
   * contest — and for a game whose rating write has not landed yet. The card says
   * nothing rather than claiming a change it cannot see, unless the caller knows
   * why there is no number and passes that in `ratingUnratedReason`.
   */
  ratingDelta?: number | null;
  /**
   * Why the game moved no rating, when it was never going to.
   *
   * A finished game that was too short to count, or one played against the bot,
   * earns nothing — and a card that simply leaves the number out reads as a bug to
   * a player who just watched the result land. The reason is kept as the tooltip,
   * so the card never invents an explanation.
   */
  ratingUnratedReason?: string | null;
  /**
   * True when the card should say «بدون امتیاز» even without an explanation.
   *
   * A short agreed draw is one the ladder ignores; the player needs the status but
   * not a paragraph explaining a decision they cannot act on.
   */
  ratingUnrated?: boolean;
  /** Arena cards show «بعدی» and «خروج» to players; spectators only get «آرنا» and «بستن». */
  arenaMode?: boolean;
  arenaNextPending?: boolean;
  onArenaNext?: () => void;
  onArenaExit?: () => void;
  onRematch: () => void;
  onNewGame: () => void;
  onClose: () => void;
}

const PRIMARY_BUTTON =
  "flex w-full items-center justify-center gap-2 rounded-[4px] bg-[#2F6A66] px-3 py-2.5 text-sm font-semibold text-[#E8E2D4] shadow-[inset_0_1px_0_rgba(232,226,212,0.18),inset_0_-2px_3px_-2px_rgba(0,0,0,0.45),0_1px_1px_rgba(20,44,42,0.75),0_8px_18px_-10px_rgba(0,0,0,0.6)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#3A7D78] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.12),inset_0_-1px_2px_-1px_rgba(0,0,0,0.4),0_1px_2px_rgba(20,44,42,0.5)]";
const SECONDARY_BUTTON =
  "flex w-full items-center justify-center gap-2 rounded-[4px] bg-[#403d39] px-3 py-2.5 text-sm font-semibold text-[#e6e2da] shadow-[inset_0_1px_0_rgba(232,226,212,0.12),inset_0_-2px_3px_-2px_rgba(0,0,0,0.5),0_1px_1px_rgba(0,0,0,0.6),0_8px_18px_-10px_rgba(0,0,0,0.55)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#4a4744] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.06),inset_0_-1px_2px_-1px_rgba(0,0,0,0.45),0_1px_2px_rgba(0,0,0,0.5)]";

/**
 * The game's result, as the covering card the waiting panel already set the
 * shape for: one medallion, one title, the numbers, and a column of actions.
 *
 * A finished game leaves the player four questions in one moment — who won, how
 * long it went, whether the opponent will play again, and where to look at the
 * moves — so all four are answered from the card instead of the board-seat bar,
 * where a rematch meant hunting for a small icon row.
 */
export function GameOverModal({
  snapshot,
  playerColor,
  rematchPending = false,
  rematchPendingSecondsLeft = null,
  rematchLocked = false,
  ratingDelta = null,
  ratingUnratedReason = null,
  ratingUnrated = false,
  arenaMode = false,
  arenaNextPending = false,
  onArenaNext,
  onArenaExit,
  onRematch,
  onNewGame,
  onClose,
}: GameOverModalProps) {
  if (snapshot.status === "active" || snapshot.status === "waiting") {
    return null;
  }

  const outcome = gameOverOutcome(snapshot, playerColor);
  const isSpectator = playerColor === null;
  const style = OUTCOME_STYLES[outcome];
  // Both are games nobody really played, so there is no mating line to
  // review. The rematch stays: the opponent is usually still in the room.
  const isAborted = outcome === "aborted" || outcome === "noResult";
  const moveCount = snapshot.moves.length;
  // No first move means no board time to measure: the numbers row would count
  // from the room being created and be a lie in both directions.
  const durationMs =
    moveCount > 0 && snapshot.activeSince
      ? Math.max(
          0,
          snapshot.moves[moveCount - 1]!.createdAt - snapshot.activeSince,
        )
      : null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      data-testid="game-over-modal"
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="game-over-title"
        className="relative z-10 max-h-[calc(100dvh-3rem)] w-full max-w-sm overflow-y-auto rounded-2xl bg-[#262421] text-center shadow-[0_24px_80px_rgba(0,0,0,0.7)]"
      >
        <div
          aria-hidden="true"
          className={
            outcome === "won" || outcome === "whiteWon" || outcome === "blackWon"
              ? "pointer-events-none absolute -top-24 left-1/2 h-52 w-52 -translate-x-1/2 rounded-full bg-amber-300/20 blur-3xl"
              : "pointer-events-none absolute -top-24 left-1/2 h-52 w-52 -translate-x-1/2 rounded-[3rem] bg-[#3A7D78]/25 blur-3xl"
          }
        />

        {!arenaMode || isSpectator ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            data-testid="game-over-close-btn"
            className="absolute left-3 top-3 z-10 rounded-full p-1.5 text-[#8f8a84] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0]"
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}

        <div className="relative px-6 pb-6 pt-8">
          <div
            aria-hidden="true"
            data-testid="game-over-panel-icon"
            className={[
              "mx-auto flex h-20 w-20 items-center justify-center rounded-[20px]",
              style.medallion,
            ].join(" ")}
          >
            <span className="h-10 w-10 [&>svg]:h-full [&>svg]:w-full">
              {style.icon}
            </span>
          </div>

          <h2
            id="game-over-title"
            className="mt-4 text-3xl font-black leading-tight text-[#f7f2e8]"
            data-testid={`game-over-title-${outcome}`}
          >
            {style.title}
          </h2>

          <p
            className="mt-3 text-sm leading-6 text-[#b9b5ae]"
            data-testid="game-abort-reason"
          >
            {gameResultText(snapshot)
              .split("\n")
              .map((line, index) => (
                <span
                  key={index}
                  className={index === 0 ? "block" : "mt-0.5 block text-xs leading-5"}
                >
                  {line}
                </span>
              ))}
          </p>

          <dl className="mt-5 flex items-center justify-center gap-6">
            <div>
              <dt className="text-xs text-[#8f8a84]">تعداد حرکات</dt>
              <dd
                className="mt-0.5 text-lg font-bold tabular-nums text-[#f0f0f0]"
                data-testid="game-over-move-count"
              >
                {toPersianDigits(String(moveCount))}
              </dd>
            </div>
            {durationMs !== null ? (
              <div>
                <dt className="text-xs text-[#8f8a84]">مدت بازی</dt>
                <dd
                  className="mt-0.5 text-lg font-bold tabular-nums text-[#f0f0f0]"
                  dir="ltr"
                  data-testid="game-over-duration"
                >
                  {formatDuration(durationMs)}
                </dd>
              </div>
            ) : null}
            {typeof ratingDelta === "number" ? (
              // The result was worth something, and the card is where the player finds
              // out what: green for a gain, red for a loss, and a plain zero when the
              // ratings were equal enough for the result to change nothing.
              <div>
                <dt className="text-xs text-[#8f8a84]">امتیاز</dt>
                <dd
                  className={[
                    "mt-0.5 text-lg font-bold tabular-nums",
                    ratingDelta > 0
                      ? "text-emerald-400"
                      : ratingDelta < 0
                        ? "text-rose-400"
                        : "text-[#f0f0f0]",
                  ].join(" ")}
                  dir="ltr"
                  data-testid="game-over-rating-delta"
                >
                  {ratingDelta > 0 ? `+${ratingDelta}` : ratingDelta}
                </dd>
              </div>
            ) : !isAborted && (ratingUnrated || ratingUnratedReason) ? (
              // Nothing was won or lost, and this is the card that has to say so:
              // a missing column reads as an unfinished screen, while «بدون امتیاز»
              // says the game itself was not one the ladder counts.
              <div>
                <dt className="text-xs text-[#8f8a84]">امتیاز</dt>
                <dd
                  className="mt-0.5 text-lg font-bold text-[#8f8a84]"
                  data-testid="game-over-rating-unrated"
                  title={ratingUnratedReason ?? undefined}
                >
                  بدون امتیاز
                </dd>
              </div>
            ) : null}
          </dl>

          <div className="mt-6 flex flex-col gap-2">
            {isSpectator ? (
              <>
                <button
                  type="button"
                  onClick={onArenaExit}
                  data-testid="game-over-spectator-arena-btn"
                  className={PRIMARY_BUTTON}
                >
                  <Trophy className="h-5 w-5 shrink-0" />
                  آرنا
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  data-testid="game-over-spectator-close-btn"
                  className={SECONDARY_BUTTON}
                >
                  <X className="h-5 w-5 shrink-0" />
                  بستن
                </button>
              </>
            ) : arenaMode ? (
              <>
                <button
                  type="button"
                  onClick={onArenaNext}
                  disabled={arenaNextPending}
                  data-testid="game-over-arena-next-btn"
                  className={`${PRIMARY_BUTTON} disabled:cursor-not-allowed disabled:opacity-60`}
                >
                  {arenaNextPending ? (
                    <Loader2 className="h-5 w-5 shrink-0 animate-spin" />
                  ) : (
                    <Swords className="h-5 w-5 shrink-0" />
                  )}
                  بعدی
                </button>
                <button
                  type="button"
                  onClick={onArenaExit}
                  data-testid="game-over-arena-exit-btn"
                  className={SECONDARY_BUTTON}
                >
                  <LogOut className="h-5 w-5 shrink-0" />
                  خروج
                </button>
              </>
            ) : (
              <>
                {/* An aborted game has no mating line to review, so the analysis
                    action is withheld — but the rematch is not: both seats are
                    usually still sitting in the room when a game that never
                    started is cancelled, and asking again is the same offer the
                    room's own rematch key sends. An opponent who is in fact gone
                    is refused by the server and the button locks. */}
                {!isAborted ? (
                  <a
                    href={`/analysis?room=${snapshot.roomId}`}
                    onClick={onClose}
                    data-testid="game-over-analysis-btn"
                    className={PRIMARY_BUTTON}
                  >
                    <LineChart className="h-5 w-5 shrink-0" />
                    تحلیل بازی
                  </a>
                ) : null}
                {rematchPending || rematchLocked ? (
                  <button
                    type="button"
                    disabled
                    data-testid="game-over-rematch-btn"
                    title={
                      rematchLocked
                        ? "حریف شما از اتاق بازی خارج شده است."
                        : undefined
                    }
                    className={`${SECONDARY_BUTTON} cursor-not-allowed opacity-60`}
                  >
                    <RefreshCw
                      className={`h-5 w-5 shrink-0 ${
                        rematchPending ? "animate-spin" : ""
                      }`}
                    />
                    {rematchLocked
                      ? "حریف خارج شده است"
                      : "در انتظار پاسخ حریف"}
                    {!rematchLocked &&
                    rematchPendingSecondsLeft !== null
                      ? ` (${toPersianDigits(String(rematchPendingSecondsLeft))} ثانیه)`
                      : ""}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onRematch}
                    data-testid="game-over-rematch-btn"
                    className={isAborted ? PRIMARY_BUTTON : SECONDARY_BUTTON}
                  >
                    <RefreshCw className="h-5 w-5 shrink-0" />
                    بازی مجدد
                  </button>
                )}
                <button
                  type="button"
                  onClick={onNewGame}
                  data-testid="game-over-new-game-btn"
                  className={SECONDARY_BUTTON}
                >
                  <Swords className="h-5 w-5 shrink-0" />
                  بازی جدید
                </button>
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
