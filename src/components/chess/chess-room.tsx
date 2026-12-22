"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import {
  PageRail,
  type NavigationGuardTarget,
} from "@/components/home/page-rail";
import {
  clearStoredSession,
  markRoomResultSeen,
  readStoredSession,
  writeStoredSession,
  type StoredSession,
} from "@/lib/chess/session-storage";
import { clearRoomLeave, markRoomLeave } from "@/lib/chess/room-exit";
import { BoardSkinPicker } from "@/components/chess/board-skin-picker";
import { GameSettingsPanel } from "@/components/chess/game-settings-panel";
import { ChatReportButton } from "@/components/chat/chat-report-button";
import { WaitingPanel } from "@/components/chess/waiting-panel";
import { isNoContestTimeout } from "@/lib/chess/game-result";
import { useBoardSkin } from "@/lib/chess/board-skin-preference";
import { usePieceSkin } from "@/lib/chess/piece-skin-preference";
import { usePlanEntitlements } from "@/hooks/use-plan-entitlements";
import { BOARD_SKINS, DEFAULT_BOARD_SKIN_ID } from "@/lib/chess/board-skins";
import { usePremovePreference } from "@/lib/chess/premove-preference";
import { premoveTargets } from "@/lib/chess/premove-targets";
import { useVoicePreference } from "@/lib/chess/voice-preference";
import { useAnnouncePreference } from "@/lib/chess/announce-preference";
import { showAppToast } from "@/components/ui/app-toast";
import {
  playHistoryMoveSound,
  playMoveSound,
  playResultSound,
  playSound,
} from "@/lib/sound/sound-effects";
import { reportClientEvent } from "@/lib/telemetry/client";
import { reportAutoRecovery } from "@/lib/telemetry/recovery";
import { markRoomHealthy, requestAutoReload } from "@/lib/chess/room-auto-heal";
import {
  ArenaClientError,
  claimArenaRoom,
  joinArenaQueue,
} from "@/lib/arena/client";
import {
  readArenaRoomContext,
  writeArenaRoomContext,
} from "@/lib/arena/room-context";
import { describeMove, describeOutcome } from "@/lib/chess/move-announcer";
import { speechTag, useSpeechLanguages } from "@/lib/chess/speech-language";
import {
  isSpeechSynthesisSupported,
  speak,
  stopSpeaking,
} from "@/lib/chess/speech-synthesis";
import { isSpeechRecognitionSupported } from "@/lib/chess/speech-recognition";
import type { VoiceIntent } from "@/lib/chess/voice-command";
import { rememberVoicePhrase } from "@/lib/chess/voice-style-memory";
import { VoiceControl } from "@/components/chess/voice-control";
import { toPersianDigits } from "@/lib/news/format";
import { Chess, SQUARES, Square, type Move, type PieceSymbol } from "chess.js";
import { ChessBoard } from "./chess-board";
import { BotWinModal, type BotWinStarStatus } from "./bot-win-modal";
import { GameOverModal } from "./game-over-modal";
import { effectiveReviewDepth } from "@/lib/chess/review-depth";
import { EvaluationBar } from "@/components/analysis/evaluation-bar";
import type { LiveEval } from "@/lib/chess/analysis/live-eval-core";
import {
  browserEngineUnavailable,
  markBrowserEngineUnavailable,
} from "@/lib/chess/engine-capability";
import { MoveList } from "./move-list";
import { RoomLikeShare } from "./room-like-share";
import { PlayerStrip, PlayerStripResult } from "./player-strip";
import { connectionLevel, type ConnectionState } from "./connection-bars";
import { unratedReason } from "@/lib/chess/rated-result";
import { materialByColour } from "@/lib/chess/captured";
import { suggestMaiaMove } from "@/lib/chess/maia/engine";
import { DEFAULT_MAIA_RATING } from "@/lib/chess/maia/levels";
import { readPreferredMaiaLevel } from "@/lib/chess/maia/preferences";
import {
  BOT_TIME_CONTROL_INCREMENT_SECONDS,
  BOT_TIME_CONTROL_MINUTES,
  DEFAULT_BOT_TIER,
  DEFAULT_BOT_TIER_ID,
  getBotTierByRating,
  type BotTier,
} from "@/lib/chess/bot-ladder";
import {
  chooseScriptedBotMove,
  scriptedProfileFor,
} from "@/lib/chess/scripted-bot";
import {
  bothKingSquares,
  kingSquareForColor,
  kingState,
  winningKingSquare,
} from "@/lib/chess/check-square";
import type { RatingSummary } from "@/lib/chess/client";
import {
  cancelLobbyRoom,
  createRoom,
  declineDraw,
  fetchRoom,
  fetchRoomInvite,
  fetchRoomRatings,
  getGuestName,
  joinRoom,
  makeBotMove,
  makeEngineBotMove,
  makeMove,
  offerDraw,
  offerRematch,
  acceptRematch,
  declineRematch,
  withdrawRematch,
  resolveRematchRoom,
  resolveSeatRoom,
  recordFeatureUsage,
  resign,
  abortFirstMove,
  buildPlayerIdentity,
  subscribeToRoom,
  sendChatMessage,
  watchRoomInvite,
  fetchMyWarning,
  acknowledgeMyWarning,
  type RoomSubscription,
} from "@/lib/chess/client";
import {
  PlayerColor,
  RoomSession,
  RoomSnapshot,
  RoomStatus,
  REMATCH_OFFER_TTL_MS,
  DRAW_OFFER_DECLINE_LIMIT,
  isRematchOfferExpired,
  rematchOfferExpiresAt,
} from "@/lib/chess/types";
import { ChessApiError } from "@/lib/chess/api-error";
import { adoptSnapshot } from "@/lib/chess/snapshot-clock";
import { formatClock } from "@/lib/chess/clock-format";
import {
  isCorrespondenceTimeControlMs,
  MAX_TIME_CONTROL_MINUTES,
} from "@/lib/chess/time-control";
import { applyOptimisticMove } from "@/lib/chess/optimistic-move";
import {
  PROFILE_USERNAME_STORAGE_KEY,
  profileHrefForName,
} from "@/lib/profile/constants";
import { fetchRatingKey } from "@/lib/profile/rating-key";
import { CheatingWarningBanner } from "./cheating-warning-banner";
import { ReportOpponentControl } from "./report-opponent-control";

/**
 * True when a request was refused because the room it offered to give up was no
 * longer a search.
 *
 * Both buttons on the exhausted-search panel name the room they are replacing, and
 * both are reachable from a snapshot the browser is still polling on its own
 * schedule. If an opponent was seated a moment before the player pressed one, that
 * snapshot is stale and the room is already a game. The server refuses rather than
 * quietly opening a second room, and this is how the page tells that refusal apart
 * from a genuine failure: it is not an error to show, it is the page arriving late,
 * and the answer is to re-read the room the player is already seated in.
 */
function isStaleWaitingRoom(cause: unknown): boolean {
  return (
    cause instanceof ChessApiError && cause.code === "ROOM_NO_LONGER_WAITING"
  );
}

function formatTimer(ms: number): string {
  return formatClock(ms);
}

/**
 * The clock a follow-up game is opened at: the finished game's own, in the units the
 * create endpoint takes.
 *
 * Clamped at both ends rather than only at the bottom, because the endpoint refuses
 * anything outside the range and a refusal here would leave the player on a game that
 * has ended with a button that does nothing. The top clamp is what a clock written
 * before the range was widened looks like, and the bottom is what a game with no clock
 * — a bot game, which is stored with a nominal control — looks like.
 */
function rematchClock(snapshot: RoomSnapshot): {
  timeControlMinutes: number;
  incrementSeconds: number;
} {
  return {
    timeControlMinutes: Math.min(
      MAX_TIME_CONTROL_MINUTES,
      Math.max(1, Math.round(snapshot.timeControlMs / 60_000)),
    ),
    incrementSeconds: Math.max(0, Math.round(snapshot.incrementMs / 1_000)),
  };
}

/**
 * Adopts a snapshot from the server and stamps when its clocks became truth.
 *
 * The server drains the side-to-move's remaining time to the moment it built the
 * snapshot, and this stamp is the moment that snapshot arrived here: the bar
 * counts down from the values as received and re-bases on every snapshot, so the
 * browser's clock is only ever compared against itself. Never against the
 * server's anchor — a device a few seconds off the server would otherwise show
 * time the server has already charged, which is the report that brought this in.
 *
 * Rolled-back and locally-edited snapshots keep the stamp they were adopted
 * with, because their clock values did not change.
 */

function isFinishedRoomStatus(status: RoomSnapshot["status"]): boolean {
  return status !== "active" && status !== "waiting";
}

/**
 * Whether an authoritative snapshot may replace the one already on screen.
 *
 * The game only ever moves forward, so a late answer carrying an older version or
 * an active position after the finish is not news. Applying one would put the board
 * back into play and unmount the result card that already arrived; the versions are
 * what separate a stale round trip from the one that ended the game.
 */
type MoveSubmitResult = "accepted" | "rejected" | "unreachable";

/**
 * Whether a failed move write is worth sending again. A refused move or a game
 * that moved on is the server's final answer; a dropped connection, a timeout
 * or a 5xx is not.
 */
function isRetryableMoveFailure(cause: unknown): boolean {
  if (!(cause instanceof ChessApiError)) return true;
  return cause.status >= 500 || cause.status === 408 || cause.status === 429;
}

function serverSnapshotSupersedes(
  current: RoomSnapshot | null,
  incoming: RoomSnapshot,
): boolean {
  if (!current) return true;
  if (current.roomId !== incoming.roomId) return false;
  if (isFinishedRoomStatus(current.status) && !isFinishedRoomStatus(incoming.status)) {
    return false;
  }
  if (typeof current.version === "number" && typeof incoming.version === "number") {
    return incoming.version >= current.version;
  }
  return true;
}

/**
 * Where a follow-up game is published.
 *
 * A quick match for everything short of a day, because that is the queue a player who
 * just finished one presses this for. A correspondence game is not that: it is a game
 * measured in days, so putting the follow-up in a queue that seats a stranger within
 * fifteen seconds would be answering it with a game that started immediately — which is
 * the opposite of what the player who played fourteen days asked for. Those go back out
 * to the correspondence lobby instead, where somebody chooses to take them the way they
 * did the first time.
 */
function rematchPlacement(snapshot: RoomSnapshot): {
  quickMatch?: boolean;
  lobbyOpen?: boolean;
  correspondence?: boolean;
} {
  return isCorrespondenceTimeControlMs(snapshot.timeControlMs)
    ? { lobbyOpen: true, correspondence: true }
    : { quickMatch: true };
}

/**
 * A waiting room that is a fast search: a queue ticket or a fast lobby
 * advertisement.
 *
 * These are the ones a player means to end when they walk away from the page.
 * A correspondence advertisement is meant to outlive the visit by days, and a
 * private invite is a link for a friend, so neither is withdrawn by leaving.
 */
function isFastWaitingRoomSnapshot(snapshot: RoomSnapshot): boolean {
  return (
    snapshot.status === "waiting" &&
    !isCorrespondenceTimeControlMs(snapshot.timeControlMs) &&
    ((snapshot.matchmakingExpiresInMs ?? null) !== null || snapshot.lobbyOpen === true)
  );
}

type PromotionPiece = "q" | "r" | "b" | "n";
type ChatComposerTab = "text" | "sticker";
type ChatStickerCategoryId = "general" | "reaction" | "chess";

interface PendingPromotion {
  from: Square;
  to: Square;
  options: PromotionPiece[];
}

/**
 * A move the player has lined up for after the opponent's reply.
 *
 * `promotion` is carried rather than guessed, because the queen is only the default
 * when the player has not been asked: a pre-move that promotes must promote to the
 * piece the player picked while queuing, not to whichever one seems tidier later.
 */
interface Premove {
  from: Square;
  to: Square;
  /**
   * The man the promise moves, stamped when it was queued.
   *
   * The board the promise is replayed onto has no list of promises to consult, so
   * telling a promise that has already been sent — the man stands on `to` and `from`
   * is empty — apart from one that has died on the way needs to know which man was
   * supposed to arrive.
   */
  piece: PieceSymbol;
  promotion?: PromotionPiece;
}

/**
 * Whether a queued move is still a move the player could make in `chess`.
 *
 * This is the whole reason a pre-move cannot simply be stored and posted later: the
 * position the player queued it against is not the position it will be played from.
 * The opponent's reply can take the square, can block the path, can pin the piece, and
 * anything else that removes the move. Checked against the real position at the moment
 * the turn arrives, so a pre-move is judged on the board it is actually played on.
 */
function isPremoveLegal(chess: Chess, premove: Premove): boolean {
  return chess
    .moves({ square: premove.from, verbose: true })
    .some(
      (move) =>
        move.to === premove.to &&
        (move.promotion ?? undefined) === premove.promotion,
    );
}

/**
 * The position as it would stand if the named side were on the move.
 *
 * `chess.js` answers "where can this piece go" for the side to move and for nobody
 * else, so during the opponent's turn every question a pre-move asks has to be asked
 * on a position with the player's own turn restored. Null when the restored position
 * is not a position at all; the caller falls back to the unrestored one, which can
 * still be drawn even though it cannot be asked about.
 */
function withOwnTurn(fen: string, ownTurn: "w" | "b"): Chess | null {
  const fields = fen.split(" ");
  if (fields.length < 4) return null;
  fields[1] = ownTurn;
  try {
    return new Chess(fields.join(" "));
  } catch {
    return null;
  }
}

/**
 * Whether a queued pre-move is still drawn as part of the chain.
 *
 * Two answers count as yes. The strict one: the move is legal on the board it is
 * being replayed onto. And the plan's own: the move is legal once the player's own
 * men are lifted off the board, because those are pieces the plan itself may yet
 * move out of the way — the same lift that offered the square when it was queued.
 *
 * Everything else is not drawn and the chain is shown stopping in front of it: a
 * pawn faced by a piece it may not take straight ahead, a capture promised against
 * a square nothing stands on, a move onto the enemy king. The opponent's men are
 * never lifted — they are the one thing the plan does not control, and a reply that
 * put one where the chain wants to go is what makes the chain stop.
 */
function premoveDrawable(
  board: Chess,
  premove: Premove,
  ownColour: "w" | "b",
): boolean {
  const reachable = (chess: Chess) =>
    chess
      .moves({ square: premove.from, verbose: true })
      .some(
        (move) =>
          move.to === premove.to &&
          (move.promotion ?? undefined) === (premove.promotion ?? undefined),
      );
  if (reachable(board)) return true;
  try {
    const lifted = new Chess(board.fen());
    for (const candidate of SQUARES) {
      if (candidate === premove.from) continue;
      const piece = lifted.get(candidate as Square);
      if (!piece || piece.color !== ownColour || piece.type === "k") continue;
      lifted.remove(candidate as Square);
    }
    return reachable(lifted);
  } catch {
    return false;
  }
}

const PROMOTION_PIECE_IMAGE: Record<
  PlayerColor,
  Record<PromotionPiece, string>
> = {
  white: {
    q: "/chess/pieces/cburnett/wQ.svg",
    r: "/chess/pieces/cburnett/wR.svg",
    b: "/chess/pieces/cburnett/wB.svg",
    n: "/chess/pieces/cburnett/wN.svg",
  },
  black: {
    q: "/chess/pieces/cburnett/bQ.svg",
    r: "/chess/pieces/cburnett/bR.svg",
    b: "/chess/pieces/cburnett/bB.svg",
    n: "/chess/pieces/cburnett/bN.svg",
  },
};

/**
 * One control in the move-navigation row under the chat.
 *
 * chess.com draws these as bare glyphs on the panel itself: no border, no fill
 * until hover. A filled button per control turns the row into the loudest thing
 * in the sidebar, which is the opposite of what a navigation row is for.
 */
/**
 * One of the move-navigation controls.
 *
 * Drawn rather than typed: the glyphs these were written in — `|<`, `<`, `>` — sit
 * in a monospace font and lean on the reader already knowing what a pipe means, and
 * they sit at 32px because a row of five of them fits beside the other controls in
 * the bar. They are icons on a tile instead, so the row reads as the five steps of a
 * walk rather than as punctuation, and a control that cannot be pressed is a tile in
 * the panel's own colour rather than a character that fades out.
 *
 * The tile is a rounded square rather than a flat one, 47px tall, shaded from the
 * panel's grey at the top down to its own darker colour at the foot with a shadow
 * under it. A flat `rounded-xl` rectangle of one colour sat on the `#262421` panel at
 * almost exactly the panel's own value, so
 * a row of five of them read as five holes rather than as five controls: the lighter
 * top, the gradient and the shadow are what lift a tile off a surface it is nearly the
 * same colour as. The gradient runs light-above-dark, so each tile is lit from the top
 * like the panel it sits in rather than glowing at the foot. The disabled tile keeps
 * the same shape and the same shadow — it is the same object with the light gone out
 * of it, not a different object — but it does not go dark. Shaded down to the panel's
 * own `#262421` its foot vanished into the panel behind it, and a glyph at `#4a4744`
 * was barely there, so three unreachable steps read as three gaps in the sidebar
 * rather than as three controls that are off. Both ends of its gradient now sit above
 * the panel and its glyph is the site's own secondary grey: a clear step below the lit
 * one, rather than off the page.
 *
 * 47px tall, whatever else happens, and as wide as the row can divide itself into.
 * Height is the one measurement that is not negotiable: it is what the glyph is drawn
 * to and what the row beside it was measured against, so a tile that changed height
 * with the panel changed the one thing every other row on the panel had agreed on. The
 * width is the row's to divide — five tiles share whatever the panel is — with 47px as
 * the floor, so the narrowest panel gives five 47px squares rather than five slivers.
 */
function NavButton({
  onClick,
  disabled,
  title,
  icon,
  active = false,
}: {
  onClick: () => void;
  disabled: boolean;
  title: string;
  icon: ReactNode;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
      className={[
        "flex h-[47px] min-w-[47px] flex-1 items-center justify-center rounded-xl transition-colors",
        disabled
          ? "cursor-not-allowed bg-gradient-to-b from-[#38352f] to-[#2c2a27] text-[#7e766f]"
          : active
            ? "bg-gradient-to-b from-[#57544f] to-[#403d39] text-[#f0f0f0] shadow-[0_2px_8px_-2px_rgba(0,0,0,0.7)]"
            : "bg-gradient-to-b from-[#403d39] to-[#2c2a27] text-[#c8c4bd] shadow-[0_2px_8px_-2px_rgba(0,0,0,0.7)] hover:from-[#4a4744] hover:to-[#403d39] hover:text-[#f0f0f0]",
      ].join(" ")}
    >
      {icon}
    </button>
  );
}

/**
 * The five steps of the walk, as one shape each.
 *
 * The same paths the puzzle tab uses, so the two lists of moves on this site are
 * walked with the same controls in the same order, and the bar on the phone has
 * room for them because they are no longer 32px characters.
 */
/** The game's own moves: a list, drawn in the same stroke as the cog beside it. */
/** The half-circle arrow: "again" — a retry while waiting, a rematch after. */
function RematchIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="h-5 w-5"
    >
      <polyline points="1 4 1 10 7 10" />
      <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
    </svg>
  );
}

function MoveHistoryIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="h-5 w-5"
    >
      <path d="M8 6h13M8 12h13M8 18h13" />
      <path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01" />
    </svg>
  );
}

function MoveNavIcon({
  name,
}: {
  name: "first" | "prev" | "play" | "pause" | "next" | "last";
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="h-7 w-7 fill-current"
    >
      {name === "first" ? (
        <path d="m6.07 22h-.13c-1.6 0-1.93-.33-1.93-1.93v-16.13c0-1.6.33-1.93 1.93-1.93h.13c1.6 0 1.93.33 1.93 1.93v16.13c0 1.6-.33 1.93-1.93 1.93zm13.86-.87-.07.07c-1.13 1.13-1.6 1.13-2.73 0l-6.4-6.37c-1.73-1.77-1.73-3.9 0-5.67l6.4-6.37c1.13 1.13 1.6 1.13 2.73 0l.07.07c1.13 1.13 1.13 1.6 0 2.73l-6.37 6.4 6.37 6.4c1.13 1.13 1.13 1.6 0 2.73zm0 0" />
      ) : null}
      {name === "prev" ? (
        <path d="m16.27 21.13-.07.07c-1.13 1.13-1.6 1.13-2.73 0l-6.4-6.37c-1.73-1.77-1.73-3.9 0-5.67l6.4-6.37c1.13 1.13 1.6 1.13 2.73 0l.07.07c1.13 1.13 1.13 1.6 0 2.73l-6.37 6.4 6.37 6.4c1.13 1.13 1.13 1.6 0 2.73zm0 0" />
      ) : null}
      {name === "play" ? (
        <path d="m20.5 12.8-12.73 8.73c-1.27.9-1.77.63-1.77-.93v-17.27c0-1.53.5-1.8 1.77-.9l12.73 8.77c.83.57.83 1.03 0 1.6zm0 0" />
      ) : null}
      {name === "pause" ? (
        <path d="m8 5.5v13c0 1.1-.9 2-2 2s-2-.9-2-2v-13c0-1.1.9-2 2-2s2 .9 2 2zm12 0v13c0 1.1-.9 2-2 2s-2-.9-2-2v-13c0-1.1.9-2 2-2s2 .9 2 2z" />
      ) : null}
      {name === "next" ? (
        <path d="m7.73 2.87.07-.07c1.13-1.13 1.6-1.13 2.73 0l6.4 6.37c1.73 1.77 1.73 3.9 0 5.67l-6.4 6.37c-1.13 1.13-1.6 1.13-2.73 0l-.07-.07c-1.13-1.13-1.13-1.6 0-2.73l6.37-6.4-6.37-6.4c-1.13-1.13-1.13-1.6 0-2.73zm0 0" />
      ) : null}
      {name === "last" ? (
        <path d="m17.93 2h.13c1.6 0 1.93.33 1.93 1.93v16.13c0 1.6-.33 1.93-1.93 1.93h-.13c-1.6 0-1.93-.33-1.93-1.93v-16.13c0-1.6.33-1.93 1.93-1.93zm-13.86.87.07-.07c1.13-1.13 1.6-1.13 2.73 0l6.4 6.37c1.73 1.77 1.73 3.9 0 5.67l-6.4 6.37c-1.13 1.13-1.6 1.13-2.73 0l-.07-.07c-1.13-1.13-1.13-1.6 0-2.73l6.37-6.4-6.37-6.4c-1.13-1.13-1.13-1.6 0-2.73zm0 0" />
      ) : null}
    </svg>
  );
}

/**
 * How many pre-moves can be lined up for one turn of the opponent.
 *
 * Twenty, so a whole attack can be planned. It is a hard stop, not a rolling
 * window: when the queue is full the next pre-move is refused with a toast, and
 * the seat opens up only when the chain plays out or is cancelled. Silently
 * dropping the oldest entry was rejected for exactly the reason the cap speaks —
 * a plan that rewrites itself without being asked is a wish list, not a plan.
 */
const PREMOVE_QUEUE_LIMIT = 20;

/**
 * How long a pre-move waits before retrying after a request failed outright.
 * Longer than a poll, short enough that a brief network blip does not cost the
 * player the plan they queued while the opponent was thinking.
 */
const PREMOVE_RETRY_DELAY_MS = 2_000;

/** How long the bot appears to think before it moves. */
const BOT_THINK_TIME_MS = 700;
/**
 * How long the bot waits before trying again after a request failed outright.
 *
 * The room polls about once a second, so this has to be more than a poll or a single
 * dropped connection turns into a request per second. It is short enough that a player
 * watching an unresponsive board sees it start answering again on their own, which is
 * the whole point: reloading used to be the only way out.
 */
const BOT_RETRY_DELAY_MS = 5_000;
const CHAT_QUICK_MESSAGES = [
  "ایول",
  "عجب حرکتی بود",
  "دمت گرم",
  "نوبت تو",
  "آفرین",
  "حرکت خوبی بود",
  "خوبه!",
];
const CHAT_STICKER_CATEGORIES: Array<{
  id: ChatStickerCategoryId;
  label: string;
  stickers: string[];
}> = [
  {
    id: "general",
    label: "عمومی",
    stickers: ["👍", "🔥", "👏", "😀", "😍", "😂", "✨", "🎯"],
  },
  {
    id: "reaction",
    label: "واکنش سریع",
    stickers: ["😮", "😅", "😎", "🤯", "🤝", "🙏", "🙌", "💪"],
  },
  {
    id: "chess",
    label: "شطرنجی",
    stickers: ["♔", "♕", "♖", "♗", "♘", "♙", "♚", "♛", "♜", "♝", "♞", "♟"],
  },
];

function statusLabel(status: RoomStatus): string {
  switch (status) {
    case "waiting":
      return "در انتظار حریف";
    case "active":
      return "در حال بازی";
    case "checkmate":
      return "مات";
    case "draw":
      return "مساوی";
    case "timeout":
      return "پایان زمان";
    default:
      return status;
  }
}


function normalizeRoomId(roomId: string): string {
  return roomId.trim().toLowerCase();
}

/**
 * Whether a failed room read means this browser's seat is gone for good, as opposed
 * to the read itself having failed.
 *
 * Only the server can answer that, and only with a definite answer: the room is
 * gone, or the token is no longer accepted. Everything else — no network, a 5xx, a
 * request that never completed — says nothing about the seat and must not be treated
 * as if it did, because the token is the only proof of it that exists and it cannot
 * be reissued.
 */
/**
 * The room this page is pointed at no longer exists.
 *
 * A waiting row is deleted the moment its search is handed back, and old rooms are
 * pruned after a day, so a 404 from the live channel is terminal: no poll will ever
 * bring it back. An English red line repeating forever was what the reader saw — this
 * says it in the page's language and offers the way back, once.
 */
const ROOM_GONE_MESSAGE =
  "این اتاق دیگر وجود ندارد. می‌توانی جستجوی تازه‌ای با همین زمان شروع کنی.";

/**
 * The shared room is somebody else's game by the time this browser arrived.
 *
 * A third seat cannot be retried into existence — the room stays full — so the red
 * banner the failed join left behind was a dead end. This says what happened and
 * points at the one action that works: a fresh game, started from the live page.
 */
const ROOM_FULL_MESSAGE =
  "این بازی پر شده و صندلی خالی ندارد. می‌توانی همین حالا بازی تازه‌ای شروع کنی.";

/**
 * Failures this page cannot get out of, and what to do about each.
 *
 * Most of them are worth a line on the page and a retry button: a dropped connection
 * says nothing about whether the game is still there. A few are different — the room
 * is gone, or the seat belongs to something this browser can no longer use, and there
 * is no way forward from here that does not start somewhere else. Those send the
 * reader to the home page instead, because a dead end with a retry button on it is a
 * page they have to keep pressing.
 */
/**
 * The pieces a move to `square` could promote to, for the chooser to offer.
 *
 * Normally the engine answers, because a pawn reaching the back rank on an empty
 * square is a promotion it will name. It says nothing when the square was occupied
 * when the reader asked — the pawn cannot reach it yet, and the plan is that the
 * piece in front will be gone by the time it is. So a pawn heading for the back rank
 * is asked for its four pieces itself, rather than sliding into the queue with none
 * and being dropped when the turn comes.
 */
function promotionChoicesFor(
  chess: Chess,
  from: Square,
  to: Square,
  ownColour: "w" | "b",
): PromotionPiece[] {
  const named = chess
    .moves({ square: from, verbose: true })
    .filter((move) => move.to === to)
    .map((move) => move.promotion as PromotionPiece | undefined)
    .filter((promotion): promotion is PromotionPiece => Boolean(promotion));
  const options = Array.from(new Set(named));
  if (options.length > 0) return options;

  const piece = chess.get(from);
  const onBackRank = ownColour === "w" ? to[1] === "8" : to[1] === "1";
  if (piece?.type === "p" && piece.color === ownColour && onBackRank) {
    return ["q", "r", "b", "n"];
  }
  return [];
}

function isBeyondRecovery(cause: unknown): boolean {
  if (!cause || typeof cause !== "object") return false;
  const { code } = cause as { code?: unknown };
  return (
    code === "SELF_JOIN_FORBIDDEN" ||
    code === "ROOM_NOT_FOUND" ||
    code === "ROOM_CLOSED" ||
    code === "INVALID_ROOM"
  );
}

/**
 * What the page says when a call fails.
 *
 * A dead seat is not a message: it is a seat this browser can take again, and the
 * page takes it again before it says anything. Everything else keeps the message it
 * came with, because a message the server wrote about something else is the best
 * description this page has of that something else.
 */
function describeError(cause: unknown, fallback: string): string {
  return cause instanceof Error ? cause.message : fallback;
}

function isSeatGone(cause: unknown): boolean {
  if (!cause || typeof cause !== "object") return false;
  const { status, code } = cause as { status?: unknown; code?: unknown };
  if (typeof status === "number")
    return status === 401 || status === 403 || status === 404;
  return (
    code === "UNAUTHORIZED" || code === "ROOM_NOT_FOUND" || code === "FORBIDDEN"
  );
}

/**
 * When a chat message was sent, in a form that is still true tomorrow.
 *
 * The clock alone answers "what time" and nothing else, which is enough for a game
 * that lasts ten minutes and useless for one that lasts a fortnight: every message in
 * a correspondence game would read `14:23`, and a reader turning back through the log
 * would have no way to tell Tuesday from this afternoon. So the date is carried
 * whenever it is not today's, and dropped when it is — a message sent a minute ago
 * needs an hour, and putting a date on it would be noise.
 *
 * Same shape as the relative times in the news list: the day count stops being
 * comparable a week out, so past that it is a date rather than a number that has
 * quietly stopped meaning anything.
 */
const CHAT_SAME_DAY_MS = 24 * 60 * 60 * 1000;
const CHAT_WEEK_MS = 7 * CHAT_SAME_DAY_MS;

function formatChatMessageTime(
  createdAt: number,
  now: number = Date.now(),
): string {
  try {
    const age = now - createdAt;
    if (age < 0 || age >= CHAT_WEEK_MS) {
      const day = new Date(createdAt).getDate();
      const month = new Intl.DateTimeFormat("fa-IR", { month: "long" }).format(
        createdAt,
      );
      return `${toPersianDigits(String(day))} ${month}`;
    }
    if (age >= CHAT_SAME_DAY_MS) {
      return toPersianDigits(
        String(Math.floor(age / (24 * 60 * 60 * 1000))) + " روز پیش",
      );
    }
    return new Intl.DateTimeFormat("fa-IR", {
      hour: "2-digit",
      minute: "2-digit",
    }).format(createdAt);
  } catch {
    return "";
  }
}

export function ChessRoom() {
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [session, setSession] = useState<RoomSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null);
  const [moveTargets, setMoveTargets] = useState<Square[]>([]);
  const [isMakingMove, setIsMakingMove] = useState(false);
  const [pendingPromotion, setPendingPromotion] =
    useState<PendingPromotion | null>(null);
  const { skinId: boardSkinId, setSkinId: setBoardSkinId } = useBoardSkin()
  // The piece set, chosen the same way and remembered the same way: the board skin is
  // about how this browser draws a game, and the pieces are part of that.
  const { skinId: pieceSkinId, setSkinId: setPieceSkinId } = usePieceSkin()
  // How deep the live review searches: the plan's own ceiling, from the server. The
  // free ceiling is used until that answer arrives so a slow lookup cannot spend a
  // deeper search than the reader bought. The finished-game review is chosen on the
  // server now, so there is no stored depth preference left to read here.
  const { entitlements: planEntitlements } = usePlanEntitlements()
  const isFreePlan = (planEntitlements?.plan ?? "free") === "free"
  const liveReviewDepth = planEntitlements?.maxLocalReviewDepth ?? 8
  // The same scheme the board is being drawn with, resolved here so the piece previews
  // can sit on its real squares. Falls back rather than throwing: an id nothing matches
  // should still produce a panel, and the board below already has its own fallback.
  const activeBoardSkin =
    BOARD_SKINS.find((skin) => skin.id === boardSkinId) ??
    BOARD_SKINS.find((skin) => skin.id === DEFAULT_BOARD_SKIN_ID) ??
    BOARD_SKINS[0]!;
  const { enabled: premoveEnabled, setEnabled: setPremoveEnabled } =
    usePremovePreference();
  const { enabled: voiceEnabled, setEnabled: setVoiceEnabled } =
    useVoicePreference();
  // Two languages rather than one, because they are two different things: what the
  // microphone listens for and what the speaker says. Somebody who says "pawn to e4"
  // and wants the moves read back in Persian is an ordinary person, not an edge case.
  const {
    input: voiceLanguage,
    setInput: setVoiceLanguage,
    output: announceLanguage,
    setOutput: setAnnounceLanguage,
  } = useSpeechLanguages();
  const { enabled: announceEnabled, setEnabled: setAnnounceEnabled } =
    useAnnouncePreference();
  /**
   * How many moves have already been read out loud.
   *
   * A count rather than the move itself, because the room polls about once a second
   * and re-renders on every snapshot: anything keyed on the last move would say the
   * same sentence about ten times. The count is what makes the announcement happen on
   * the poll that first sees the move and never again.
   *
   * A ref and not state on purpose. It is bookkeeping for an effect, and putting it in
   * state would re-render the whole room every time it changed — which is once per
   * move, but a re-render for something nobody is looking at is a re-render for
   * nothing.
   */
  const announcedMoveCountRef = useRef(0);
  /** The status already read out, so the ending is said once and not once a poll. */
  const announcedEndRef = useRef<RoomStatus | null>(null);
  /**
   * The sound effect's own bookkeeping, kept apart from the announcer's because the two
   * settings are independent: a player can want the board quiet and the moves read, or
   * the other way round.
   */
  const soundedRoomRef = useRef<string | null>(null);
  const soundedMoveCountRef = useRef(0);
  const soundedStatusRef = useRef<{
    roomId: string;
    status: RoomStatus;
  } | null>(null);
  const soundedChatRef = useRef<{ roomId: string; count: number } | null>(null);
  /** The incoming offer already sounded, so a re-render does not play it again. */
  const soundedDrawOfferRef = useRef<string | null>(null);
  const soundedRematchRef = useRef<number | null>(null);
  /** The one low-time warning a game gets, per room. */
  const lowTimeAlertedRoomRef = useRef<string | null>(null);
  // Read once rather than on every render: this asks the browser what it has, and a
  // component that asked on every render would be asking forty times a second about
  // something that cannot change while the page is open.
  const voiceSupported = useMemo(() => isSpeechRecognitionSupported(), []);
  const announceSupported = useMemo(() => isSpeechSynthesisSupported(), []);
  /**
   * Moves lined up for after the opponent replies, in the order they will be tried.
   *
   * A queue rather than a single move because the question a player is really asking
   * during a fast game is "and then what" — if only one can be held, the answer to that
   * question is never available at the moment it is needed.
   *
   * Capped at five, which is chess.com's cap and the most moves that are actually
   * useful: each entry is one opponent reply away from being played, and an opponent
   * who answers five times has usually decided the opening themselves. A player who
   * queues a sixth gets the oldest dropped rather than being refused, because refusing
   * would leave the board with a piece selected and nothing to do with it — the same
   * gesture has to keep meaning something.
   *
   * Cleared rather than kept when the setting is switched off, and when the game ends,
   * so a queue cannot survive into the next game and fire a move the player never meant
   * for the new position.
   */
  const [premoves, setPremoves] = useState<Premove[]>([]);
  /**
   * A queued pre-move that promotes and is waiting for the player to pick a piece.
   *
   * Kept beside `pendingPromotion` rather than folded into it, because the two ask the
   * same question at different moments and want opposite answers: a live move becomes
   * the move, a pre-move becomes an entry at the end of the queue. Merging them would
   * mean a flag, and a flag that decides whether a move is played now or later is one
   * branch too deep to follow in the click handler.
   */
  const [pendingPremove, setPendingPremove] = useState<PendingPromotion | null>(
    null,
  );
  const [isRetryingMatch, setIsRetryingMatch] = useState(false);
  /**
   * Set when the automatic renewal could not run — a network that would not carry
   * the requeue, a server that refused it. The panel then shows the failed-search
   * state with its working retry button, because a search that cannot renew itself
   * is exactly the situation that state exists to describe.
   */
  const [autoRetryFailed, setAutoRetryFailed] = useState(false);
  const autoRetryFailedRef = useRef(false);
  /**
   * Latest handles for the renewal timer, which is scheduled when the ticket lapses
   * and must act on the room as it stands then, not as it stood when the effect ran.
   * Mirror-written in render like the search state above, because the timer fires
   * between renders and a stale closure would requeue against an abandoned room.
   */
  const retryMatchRef = useRef<() => void>(() => {});
  const recoveringSeatRef = useRef(false);
  const leftQueueRef = useRef<string | null>(null);
  const startingFreshSearchRef = useRef(false);
  const startFreshSearchRef = useRef<() => Promise<void>>(async () => {});
  /**
   * The room on screen was proved gone and no seat was found behind it.
   *
   * A renewal must not run after that: it would clear the banner and retry a
   * room that cannot come back, leaving the reader with neither the message nor
   * a working search. Cleared whenever a game is entered.
   */
  const roomGoneRef = useRef(false);
  /**
   * Whether the player has sent the waiting panel away.
   *
   * It covers the whole board, so someone who wants to look at the position, or who is
   * waiting for a friend and has already sent them the link, cannot get the board back
   * at all. Reset only when the room stops being `waiting`, so dismissing it quiets the
   * panel for as long as it is waiting rather than only for a moment.
   */
  const [isWaitingPanelDismissed, setIsWaitingPanelDismissed] = useState(false);
  const [botLevelId, setBotLevelId] = useState(DEFAULT_BOT_TIER_ID);
  /**
   * The two connection marks beside the names.
   *
   * The room's own connection is what its polls measure; the opponent's is relayed
   * by the server from what their polls report. Both start unknown — no bars until
   * a poll has actually answered, because bars that mean "nothing measured yet"
   * would be a guess drawn as a fact.
   */
  const [ownConnection, setOwnConnection] = useState<ConnectionState | null>(null);
  const [opponentConnection, setOpponentConnection] = useState<ConnectionState | null>(null);
  // Mirrors of the two states above, read inside the subscription callback so the
  // "has anything changed" test can run without closing over stale state.
  const ownConnectionRef = useRef<ConnectionState | null>(null);
  const opponentConnectionRef = useRef<ConnectionState | null>(null);

  /**
   * Which of the two things the panel shows: the conversation, or the game's moves.
   *
   * One tab rather than two open/closed booleans, because the panel is one space —
   * two things open in it do not add up, and a reader who opened the chat over the
   * move list used to find the list still sitting under it.
   */
  const [sidebarTab, setSidebarTab] = useState<"chat" | "history" | "settings">(
    "history",
  );
  // The settings are a tab of the panel rather than a card over the board, so a
  // click on the board is not a click "away" from them: it is a click on the game,
  // which stays visible beside the panel. Only the other tab (and Escape) closes
  // them, which is the pair of controls a reader who opened them can see.
  useEffect(() => {
    if (sidebarTab !== "settings") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSidebarTab("history");
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [sidebarTab]);
  const [isSendingChat, setIsSendingChat] = useState(false);
  /**
   * A spoken move the board could not pin to one piece.
   *
   * The command named a piece and a destination, and more than one of that player's
   * pieces can legally get there. Each route gets a letter, drawn on the piece it
   * starts from; the player answers with the letter (or by clicking the piece), and
   * the move that was meant is played. Keeping the whole route, not just the origin,
   * is what lets a pawn's promotion choices still be asked on screen afterwards.
   */
  const [voiceChoice, setVoiceChoice] = useState<
    Array<{ label: string; move: Move; route: Move[]; phrase: string }> | null
  >(null);
  const voiceChoiceLabels = useMemo(
    () => voiceChoice?.map((choice) => choice.label) ?? [],
    [voiceChoice],
  );
  const voiceCandidateMarkers = useMemo(
    () =>
      voiceChoice?.map((choice) => ({
        square: choice.move.from,
        label: choice.label,
      })) ?? [],
    [voiceChoice],
  );
  const [reviewMoveIndex, setReviewMoveIndex] = useState<number | null>(null);
  const [isAutoPlaying, setIsAutoPlaying] = useState(false);
  const [liveEval, setLiveEval] = useState<LiveEval | null>(null);
  const [browserEngineReady, setBrowserEngineReady] = useState(false);
  const liveEvalRequestRef = useRef<string | null>(null);
  /**
   * The engine's evaluation of every position this game has shown, keyed by the
   * number of plies played to reach it.
   *
   * The bar beside a bot board has to answer for the position the pieces are in, not
   * for the newest one: stepping back through the moves leaves the analysis on the
   * middle until this map has the older reading. Each live answer carries the
   * position before its move as well as the one after, so one request fills two
   * entries and walking history backwards normally finds its number already here.
   */
  const [evalByPly, setEvalByPly] = useState<Record<number, number>>({});
  const reviewEvalRequestRef = useRef<string | null>(null);
  const [botWinOpen, setBotWinOpen] = useState(false);
  const [botWinStars, setBotWinStars] = useState<number | null>(null);
  const [botWinAccuracy, setBotWinAccuracy] = useState<number | null>(null);
  const [botWinStarStatus, setBotWinStarStatus] =
    useState<BotWinStarStatus>("pending");
  const botWinRoomRef = useRef<string | null>(null);
  const botStarsAwardedRef = useRef<string | null>(null);
  /**
   * This side's own standing draw offer (`drawOffer.fromPlayerId === this seat`)
   * is what the sender counts on between sending and hearing back.
   */
  const ownDrawOfferLiveRef = useRef(false);
  const ownDrawOfferRoomRef = useRef<string | null>(null);
  /**
   * Set when the offer is expected to die because of what this side did —
   * moving a piece clears the standing offer server-side — so the poll that
   * reports it gone is not mistaken for the opponent having said خیر.
   */
  const drawOfferSelfClearedRef = useRef(false);
  /* The resign button asks first: a single stray click on the icon arrow
     should not walk away from a game that could still be won. */
  const [resignConfirmOpen, setResignConfirmOpen] = useState(false);
  /* Leaving the room while a real-time game is running is the forfeit itself, so
     the navigation out of here is held until the player answers for the game. The
     question arrives from the rail and the tab bar, and the answer is handed back
     to them through the resolver: the navigation itself stays theirs, so a guard
     that says yes does not need a second copy of where the reader wanted to go. */
  const [leaveGuardAsk, setLeaveGuardAsk] =
    useState<NavigationGuardTarget | null>(null);
  const leaveGuardResolveRef = useRef<((allowed: boolean) => void) | null>(null);

  /**
   * A spent invite link the visitor opened: its host is in another game.
   *
   * The page offers to watch that game read-only instead of seating the opener
   * anywhere - the link is not a seat, and the host is already playing.
   */
  const [inviteNotice, setInviteNotice] = useState<{
    roomId: string;
    hostRoomId: string | null;
    dismissed: boolean;
  } | null>(null);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [gameOverModalOpen, setGameOverModalOpen] = useState(false);
  const [rematchOfferOpen, setRematchOfferOpen] = useState(false);
  const [rematchReceived, setRematchReceived] = useState<{
    timeControlMs: number;
    /** The server-stamped moment the prompt closes itself; after it the offer asks nothing. */
    expiresAtMs: number;
  } | null>(null);
  /**
   * The offer showing in the prompt, kept beside the state so "the offer I was
   * asked about is no longer in the room" can be told apart from "this poll
   * belongs to another room".
   */
  const receivedRematchOfferRef = useRef<{
    roomId: string;
    fromPlayerId: string;
    createdAtMs: number | null;
  } | null>(null);
  /** How much of the received prompt's 15 second window is left, for its countdown. */
  const [rematchMsLeft, setRematchMsLeft] = useState(REMATCH_OFFER_TTL_MS);
  /** Read at the render, so a standing offer past its window is noticed between polls. */
  const [rematchSelfTick, setRematchSelfTick] = useState(0);
  /**
   * The server refused a rematch because the other seat is no longer occupied —
   * its page left and never reported in again. Once known, the rematch button is
   * put out of the way instead of being asked again.
   */
  const [opponentLeftRoom, setOpponentLeftRoom] = useState(false);
  /**
   * Set the moment this side takes its own offer back — expiry, or the page
   * leaving — so the poll that later reports the offer gone does not read as a
   * خیر nobody clicked.
   */
  const selfWithdrewRematchRef = useRef(false);
  /** The room the standing offer lives in, so a snapshot from another room cannot be misread. */
  const ownOfferRoomRef = useRef<string | null>(null);
  /** The old room whose accepted rematch this page is already following. */
  const followingRematchRef = useRef<string | null>(null);
  const [rematchError, setRematchError] = useState<string | null>(null);
  /**
   * This player's own anti-cheat warning for this room.
   *
   * Null until it has been fetched, which is what keeps the banner from flashing
   * for a player who has never been warned. Only ever set from the caller's own
   * token, so it can never show another player's state.
   */
  const [cheatingWarning, setCheatingWarning] = useState<string | null>(null);
  const [activeComposerTab, setActiveComposerTab] =
    useState<ChatComposerTab>("text");
  const [activeStickerCategory, setActiveStickerCategory] =
    useState<ChatStickerCategoryId>("general");
  const unsubscribeRef = useRef<RoomSubscription | null>(null);
  const snapshotRef = useRef<RoomSnapshot | null>(null);
  /**
   * The position the board held before a move that is still being sent, or null
   * when nothing is in flight.
   *
   * Used to recognise a poll that was started before the move and is still
   * carrying the old position, so that it cannot undo what the player just saw
   * happen.
   */
  const pendingMoveFenRef = useRef<string | null>(null);
  const chatListRef = useRef<HTMLDivElement | null>(null);
  const autoBootstrapRef = useRef<Promise<{
    snapshot: RoomSnapshot;
    session: RoomSession;
  }> | null>(null);
  /**
   * Set once this mount has an arm on the board — entered a stored seat or held the
   * bootstrap promise. The key-resolution race re-runs this effect when the key
   * lands, and without the flag a player who reloaded a stored game would read the
   * room a second time for no change.
   */
  const bootstrapSettledRef = useRef(false);
  const autoPlayerNameRef = useRef<string>("");
  const sessionRef = useRef<RoomSession | null>(null);
  /**
   * The rating identity, mirrored for the callbacks the live channel keeps.
   *
   * The channel's error handler is created once, on the first render, and React
   * never rebuilds it; anything it reads from state is the value from that render
   * (usually none). Refs are read at call time instead, which is what the seat
   * recovery behind it needs to know who is playing.
   */
  const ratingKeyRef = useRef<string | null>(null);

  /**
   * Warms the finished game's review in this browser once the game is over.
   *
   * The analysis page builds the same review on demand; doing it here, in the
   * background, means the click that spends the analysis finds the answer already
   * computed. It costs no quota - only the click does - and it never touches the
   * game: it reads the finished snapshot and writes the browser-side review cache,
   * and it pauses while the tab is hidden.
   */
  const warmedReviewRef = useRef<string | null>(null);
  useEffect(() => {
    if (!snapshot || snapshot.status === "active" || snapshot.status === "waiting") {
      return;
    }
    if (!snapshot.moves?.length) return;
    const depth = effectiveReviewDepth(
      planEntitlements?.maxLocalReviewDepth ?? 8,
      snapshot.moves.length,
    );
    const key = `${snapshot.roomId}:${depth}`;
    if (warmedReviewRef.current === key) return;
    warmedReviewRef.current = key;
    const savePersonalPuzzles = async (
      analysis: import("@/lib/chess/analysis/types").GameAnalysis,
    ) => {
      const seat = sessionRef.current;
      if (!seat?.color) return;
      try {
        const { savePlayerPuzzlesFromSnapshot } = await import(
          "@/lib/chess/player-puzzles-browser"
        );
        await savePlayerPuzzlesFromSnapshot({
          snapshot,
          analysis,
          playerKey: buildPlayerIdentity(ratingKeyRef.current),
          playerColor: seat.color,
        });
      } catch (cause) {
        // A review is still a review without the puzzle rows behind it.
        console.info("[ChessRoom] personal puzzle save skipped", cause);
      }
    };
    void (async () => {
      try {
        const { readClientReview, writeClientReview } = await import(
          "@/lib/chess/analysis/client-review-store"
        );
        const held = await readClientReview(snapshot.roomId, depth);
        if (held) {
          await savePersonalPuzzles(held);
          return;
        }
        const { buildBrowserReview } = await import(
          "@/lib/chess/analysis/browser-review"
        );
        const analysis = await buildBrowserReview(snapshot, depth);
        await writeClientReview(snapshot.roomId, depth, analysis);
        await savePersonalPuzzles(analysis);
      } catch (cause) {
        console.info("[ChessRoom] background review skipped", cause);
      }
    })();
  }, [snapshot, planEntitlements]);
  /** Guards against playing the bot's move twice for one position. */
  const botTurnKeyRef = useRef<string | null>(null);
  /**
   * The move the bot has already chosen for the position it is currently on.
   *
   * Kept so a retry posts the same move instead of asking the model again. A bot that
   * recomputes after a failure can produce a different move for the same position, and
   * the second refusal would then look like the first one was fixed when it was only
   * a different question being asked. Cleared when the position changes, and when the
   * server refuses the move itself — a refusal is an answer, not a failure to ask.
   */
  const botChosenMoveRef = useRef<{
    key: string;
    from: string;
    to: string;
    promotion?: "q" | "r" | "b" | "n";
  } | null>(null);
  /**
   * Whether a bot move is being chosen or posted right now.
   *
   * The room polls about once a second and choosing a move takes longer than that, so
   * without this a poll arriving mid-attempt starts a second one. Two requests for one
   * turn means the second is refused for being out of turn, which is then mistaken for
   * the first having failed.
   */
  const botAttemptInFlightRef = useRef(false);
  /**
   * The pending retry, so a turn can only ever have one of them waiting.
   *
   * A timer rather than a poll counter, and the reason is what used to strand a game:
   * a poll that finds nothing changed returns the same snapshot, so an effect keyed on
   * the snapshot never runs again and a failed attempt had no way to be retried at all.
   * The player was left looking at a live board and a bot that never answered, and
   * reloading was the only thing that made it try again.
   */
  const botRetryTimerRef = useRef<number | null>(null);
  /** Bumped when a retry timer fires, because the snapshot it needs is unchanged. */
  const [botRetryTick, setBotRetryTick] = useState(0);
  /** True while a retry is waiting, so the bot's seat can say it is still trying. */
  const [botRetrying, setBotRetrying] = useState(false);
  /** Read at move time rather than captured, so a rating that arrives later is used. */
  const botRatingRef = useRef(1500);
  const playerRatingRef = useRef(1500);
  const botTierRef = useRef<BotTier>(DEFAULT_BOT_TIER);

  const playerColor = session?.color ?? "white";
  const isPlayerTurn = Boolean(
    snapshot &&
    session?.color &&
    snapshot.turn === session.color &&
    snapshot.status === "active",
  );

  const reconstructedChess = useMemo(() => {
    if (!snapshot) return null;
    return new Chess(snapshot.fen);
  }, [snapshot]);




  /**
   * The snapshot the room renders.
   *
   * This used to also subtract elapsed time from the two clocks on every 100ms tick,
   * which meant a fresh object ten times a second and a full re-render of the room.
   * The clocks now tick inside <LiveClock>, so here the snapshot is simply the one the
   * server last sent.
   */

  const hydratedSnapshot = snapshot;

  const arenaContext = useMemo(
    () =>
      hydratedSnapshot?.roomId
        ? readArenaRoomContext(hydratedSnapshot.roomId)
        : null,
    [hydratedSnapshot?.roomId],
  );
  const [arenaNextPending, setArenaNextPending] = useState(false);

  /**
   * The move list read from navigation callbacks.
   *
   * The callbacks are memoised on the index and the count rather than on the array, so
   * a poll that carries no new move does not rebuild them and re-register the keyboard
   * listener. The sound still needs the newest list the moment a step is taken, which
   * is what the ref is for.
   */
  const reviewMovesRef = useRef<readonly { san: string }[]>([]);
  reviewMovesRef.current = hydratedSnapshot?.moves ?? [];

  /**
   * The pre-move being sent right now, held until the server's position has it.
   */
  const [premoveInFlight, setPremoveInFlight] = useState<Premove | null>(null);
  const [premoveRetryTick, setPremoveRetryTick] = useState(0);
  const premoveRetryTimerRef = useRef<number | null>(null);

  /**
   * The queue as it stands, readable from a callback that is older than it.
   *
   * `queuePremove` is memoised on the snapshot, which does not change while the
   * opponent is thinking — so a callback built before the first pre-move was queued
   * kept reading the empty array it closed over, and the second move in a chain
   * replaced the first instead of following it.
   */
  const premovesRef = useRef<Premove[]>(premoves);
  premovesRef.current = premoves;

  /**
   * Appends to the queue, or answers null when the queue is full.
   *
   * Full means refused, not trimmed: the oldest pre-move belongs to the player,
   * and dropping it because a twenty-first was asked would rewrite their plan
   * without telling them. The callers turn null into the toast that explains why
   * the click did not land.
   */
  const enqueuePremove = useCallback((premove: Premove): Premove[] | null => {
    if (premovesRef.current.length >= PREMOVE_QUEUE_LIMIT) return null;
    return [...premovesRef.current, premove];
  }, []);

  const queuePremove = useCallback(
    (move: Omit<Premove, "promotion"> & { promotion?: string }) => {
      const next = enqueuePremove(move as Premove);
      if (next === null) {
        showAppToast("شما به سقف پری‌موو رسیدید.", "error");
        return;
      }
      setPremoves(next);
    },
    [enqueuePremove],
  );

  /**
   * The chain as the board has to draw it.
   *
   * A chain is played one move at a time and each move re-enters the queue as the next
   * one is sent, so the queue is briefly empty in the middle of a chain. Two things have
   * to be true across that gap or the piece the player placed flickers:
   *
   *  - the move just sent is still drawn, until the server's position has it; and
   *  - it is still drawn *before* the ones behind it, because the next promise starts
   *    from the square this one lands on. A knight promised to f3 and then to e5 is on
   *    e5 only because the f3 move is applied first. Take it out and e5 is played from
   *    an empty square, which leaves the piece nowhere at all for a frame.
   *
   * The in-flight entry is dropped as soon as the snapshot's own last move is that move,
   * because by then the real position already carries it and drawing it twice would be
   * the same mistake in the other direction.
   */
  const drawnPremoves = useMemo<Premove[]>(() => {
    const last = hydratedSnapshot?.lastMove ?? null;
    const flight =
      premoveInFlight !== null &&
      !(last !== null &&
        last.from === premoveInFlight.from &&
        last.to === premoveInFlight.to)
        ? [premoveInFlight]
        : [];
    return [...flight, ...premoves];
  }, [premoves, premoveInFlight, hydratedSnapshot?.lastMove]);

  /**
   * Whether the queued pre-moves are drawn on the board.
   *
   * True for as long as there is anything to show, which is deliberately not the same as
   * "it is the opponent's turn". A chain is played one move per pass, and between the
   * first promise being sent and the second being played the turn has already come back.
   * Whether a click may *add* to the queue is asked separately, in the click handler,
   * which still refuses everything but the opponent's turn.
   */
  const isPremoveQueueActive = Boolean(
    premoveEnabled &&
    drawnPremoves.length > 0 &&
    session?.color &&
    snapshot?.status === "active" &&
    reviewMoveIndex === null,
  );

  /**
   * How much of the queued plan the real position still allows, and the board it
   * leaves behind.
   *
   * The queue is a plan made in advance, and the opponent's reply decides how much
   * of it survives. The plan is replayed against the live snapshot one promise at a
   * time and the first promise the position refuses ends the replay: the promises
   * behind it were made *from* the square that one reaches, so a refusal there
   * leaves them nowhere to start from. The pawn a knight has cut off shows on the
   * square the knight allows, not on the one it forbids — and the knight stays
   * standing there, because a plan may not erase the reply that stopped it.
   *
   * A promise is refused here only in a case it could never be rescued from: the
   * same verdict the play-time check reaches, reached early enough to show. What
   * *is* still drawn is a promise blocked only by the player's own men — an
   * arrangement the plan itself may still change, and the same question
   * `premoveTargets` asked when the square was offered.
   *
   * A promise that has already been sent is skipped rather than replayed: the
   * optimistic snapshot carries it, so the square it starts from is empty and the
   * man stands on the square it reached. That skip is also what keeps the rest of
   * the chain drawn while the write is still in the air, which is why the replay
   * starts from the snapshot and not from where the chain began — the snapshot is
   * never behind a promise that has been sent, because `submitMove` applies it to
   * the snapshot before it waits for the server.
   */
  const simulatedChain = useMemo<{ board: Chess; chain: Premove[] } | null>(() => {
    if (!snapshot || !session?.color) return null;
    const ownColour: "w" | "b" = session.color === "white" ? "w" : "b";
    const base = withOwnTurn(snapshot.fen, ownColour) ?? new Chess(snapshot.fen);
    if (!isPremoveQueueActive) return { board: base, chain: [] };

    const chain: Premove[] = [];
    let board = base;
    for (const premove of drawnPremoves) {
      // Already on the snapshot (sent, optimistically applied, not yet sliced off
      // the queue): nothing to draw, and no reason for the chain to stop on it.
      const moved = board.get(premove.from);
      const standing = board.get(premove.to);
      if (
        !moved &&
        standing &&
        standing.color === ownColour &&
        standing.type === premove.piece
      ) {
        continue;
      }
      if (!premoveDrawable(board, premove, ownColour)) break;
      // Copied rather than applied in place, so a promise that will not apply
      // leaves nothing behind on the board the next promise is replayed from.
      const next = new Chess(board.fen());
      try {
        next.move({
          from: premove.from,
          to: premove.to,
          promotion: premove.promotion,
        });
      } catch {
        // Drawable but not legal yet — blocked by the player's own men. The board
        // being drawn is the plan, not a position, so the man is put where the plan
        // says, replacing whatever the plan clears. `premoveDrawable` has already
        // refused every square no plan may clear.
        const moving = next.get(premove.from);
        if (!moving) break;
        next.remove(premove.from);
        const promoted = moving.type === "p" && premove.to[1] === (ownColour === "w" ? "8" : "1");
        next.put(
          { type: promoted ? (premove.promotion ?? "q") : moving.type, color: moving.color },
          premove.to,
        );
      }
      chain.push(premove);
      board = withOwnTurn(next.fen(), ownColour) ?? next;
    }
    return { board, chain };
  }, [snapshot, session?.color, drawnPremoves, isPremoveQueueActive]);

  /**
   * The board the player is actually looking at while the queue is being built:
   * the live position with the surviving promises already played onto it, and the
   * player's own turn restored so the next promise of the chain can be chosen on it.
   */
  const premoveChess = useMemo(() => simulatedChain?.board ?? null, [simulatedChain]);

  /**
   * Which move in the list the board is currently showing, counted from zero.
   *
   * Null while live meant nothing was highlighted at all, which is the one case where the
   * board is definitely showing a move: the list sat there in the same grey as every other
   * cell while the position on the board was the one that cell produced. A reader looking
   * for which move they were on had to work it out from the clock.
   *
   * So while live it is the last move, and while reviewing it is the move the reader
   * stepped back to. Negative when a game has no moves, or when they have walked all the
   * way back to the starting position — both mean the board is showing no move at all, and
   * both match nothing.
   */
  const boardMoveIndex = hydratedSnapshot
    ? reviewMoveIndex === null
      ? hydratedSnapshot.moves.length - 1
      : reviewMoveIndex - 1
    : null;

  /**
   * The clocks as they stood at the move being reviewed.
   *
   * A finished game leaves its final clocks in the snapshot, so stepping through its
   * history would otherwise keep showing the time each seat had at the end. While the
   * game is still running this stays null: the live clock is the one the player is
   * playing against, and replacing it with a past reading would be a lie about the game
   * in front of them.
   */
  const reviewedClocks = useMemo(() => {
    if (!hydratedSnapshot || reviewMoveIndex === null) return null;
    if (
      hydratedSnapshot.status === "active" ||
      hydratedSnapshot.status === "waiting"
    ) {
      return null;
    }
    const move =
      boardMoveIndex !== null && boardMoveIndex >= 0
        ? hydratedSnapshot.moves[boardMoveIndex]
        : null;
    return move
      ? { whiteTimeMs: move.whiteTimeMs, blackTimeMs: move.blackTimeMs }
      : {
          whiteTimeMs: hydratedSnapshot.timeControlMs,
          blackTimeMs: hydratedSnapshot.timeControlMs,
        };
  }, [hydratedSnapshot, reviewMoveIndex, boardMoveIndex]);

  const chatMessages = useMemo(
    () => hydratedSnapshot?.chatMessages ?? [],
    [hydratedSnapshot?.chatMessages],
  );
  const selectedStickerCategory =
    CHAT_STICKER_CATEGORIES.find(
      (category) => category.id === activeStickerCategory,
    ) ?? CHAT_STICKER_CATEGORIES[0];

  const moveReviewCount = hydratedSnapshot?.moves.length ?? 0;
  const reviewBoardFen = useMemo(() => {
    if (!hydratedSnapshot) return "";
    if (reviewMoveIndex === null) return hydratedSnapshot.fen;
    const chess = new Chess();
    const movesToApply = hydratedSnapshot.moves.slice(0, reviewMoveIndex);
    movesToApply.forEach((move) => {
      chess.move(move.san);
    });
    return chess.fen();
  }, [hydratedSnapshot, reviewMoveIndex]);

  /**
   * Where the check is, on the position the board is showing.
   *
   * A check is a fact about a position, so a reviewed move leaves its king's square
   * red exactly as the live one does. The mate badge is a result and stays on the
   * live position, which is why it is gated on the review index rather than on the
   * position: walking back through a game that ended in mate must not crown a move
   * that was not its last.
   */
  const kingOnBoard = useMemo(
    () => (hydratedSnapshot ? kingState(reviewBoardFen) : null),
    [reviewBoardFen, hydratedSnapshot],
  );
  const checkSquare =
    kingOnBoard && !kingOnBoard.checkmate ? kingOnBoard.square : null;
  const checkmate =
    kingOnBoard?.checkmate && reviewMoveIndex === null
      ? kingOnBoard.square
      : null;
  const winningKing = checkmate
    ? winningKingSquare(reviewBoardFen)
    : null;
  // Only when the game is recorded as drawn — a position that happens to be drawn by
  // the fifty-move rule while the game is still being played is a position, not a result.
  const drawnKings =
    hydratedSnapshot?.status === "draw" ? bothKingSquares(reviewBoardFen) : null;
  /**
   * The two kings a flag fall marks.
   *
   * A timeout is decided by the clocks, not by the position, so the board cannot read
   * it from the FEN the way it reads a mate. The winner is the side that was not to
   * move when its opponent's clock reached zero; the winner's stored colour is the
   * record, and the kings are found by that colour. While a past move is being
   * reviewed the marks are withheld, for the same reason the mate's are: the board is
   * showing a position that had not lost on time yet.
   */
  const timeoutKings = useMemo(() => {
    if (!hydratedSnapshot || hydratedSnapshot.status !== "timeout") return null;
    if (!hydratedSnapshot.winner || reviewMoveIndex !== null) return null;
    // A row settled before the no-contest rule can still say timeout with a
    // winner while one side never moved. No result means no king badge.
    if (isNoContestTimeout(hydratedSnapshot)) return null;
    const winner = hydratedSnapshot.winner;
    const loser = winner === "white" ? "black" : "white";
    const winnerKing = kingSquareForColor(
      reviewBoardFen,
      winner === "white" ? "w" : "b",
    );
    const loserKing = kingSquareForColor(
      reviewBoardFen,
      loser === "white" ? "w" : "b",
    );
    return winnerKing && loserKing ? { loserKing, winnerKing } : null;
  }, [hydratedSnapshot, reviewMoveIndex, reviewBoardFen]);

  /**
   * The position the board draws.
   *
   * The queued pre-moves are already played onto it, so the pieces stand where the
   * player has promised to put them rather than where they still are. Everything else
   * on the page — whose turn it is, the clocks, the move list, the last-move wash —
   * keeps reading the real snapshot, because none of that has happened yet.
   */
  const displayedBoardFen = isPremoveQueueActive
    ? (premoveChess?.fen() ?? reviewBoardFen)
    : reviewBoardFen;

  /**
   * The pre-move most recently sent, kept until the opponent replies.
   *
   * A pre-move is drawn on the board before it is played: the knight promised to f3
   * stands on f3, because f3 is where the reader has to see it to plan what follows.
   * Nothing about the screen moves when it is played — measured frame by frame, the piece
   * sits on f3 before the release and after it. What the player does see is both squares
   * lit as the last move, which is how every other move on this board says "a piece went
   * from here to here" — so a move that was already on screen gets played a second time,
   * in wash rather than in piece.
   *
   * `lastMove` is the real position and belongs marked. Only the origin square is the
   * problem, so the origin is dropped from what the board is told, and only for as long
   * as this move is still the most recent one.
   */
  const playedPremoveRef = useRef<{ from: Square; to: Square } | null>(null);

  /**
   * The last move, with the origin of a just-played pre-move taken off it.
   *
   * Dropping the origin rather than the whole mark leaves the destination lit, so the
   * board still says where the play ended. It is only dropped while the move is still the
   * most recent one: the effect below forgets it as soon as the opponent answers, and
   * every move after that is marked whole.
   */
  useEffect(() => {
    const played = playedPremoveRef.current;
    const last = hydratedSnapshot?.lastMove ?? null;
    if (played && last && (last.from !== played.from || last.to !== played.to)) {
      playedPremoveRef.current = null;
    }
  }, [hydratedSnapshot?.lastMove]);

  const displayedLastMove = useMemo(() => {
    const last = hydratedSnapshot?.lastMove ?? null;
    const played = playedPremoveRef.current;
    if (!last || !played) return last;
    if (last.from !== played.from || last.to !== played.to) return last;
    return { ...last, from: last.to };
  }, [hydratedSnapshot?.lastMove]);

  /**
   * The squares the surviving chain covers, and the subset of them that are
   * destinations.
   *
   * Both ends of every promise the chain still carries, because a promise is drawn
   * as a journey: the square it stands on and the square it is headed for are both
   * red until the move is made, and when it is made its origin stops being part of
   * the plan — the mark there goes with it, which is how the chain is seen shortening
   * one move at a time as the turns spend it. The square a stopped chain stands on
   * stays red: it is the last place the plan still reaches.
   *
   * Empty while a past game is being reviewed, for the reason `checkSquare` is: the
   * board is showing a position that is not being played, and a pre-move marked on it
   * would claim the player has promised a move in a game they are only reading.
   */
  const premoveSquares = useMemo<Square[]>(() => {
    const chain = simulatedChain?.chain ?? [];
    return Array.from(new Set(chain.flatMap(({ from, to }) => [from, to])));
  }, [simulatedChain]);
  const premoveTargetSquares = useMemo<Square[]>(
    () =>
      Array.from(new Set((simulatedChain?.chain ?? []).map(({ to }) => to))),
    [simulatedChain],
  );
  /**
   * Whichever promotion is being asked about, if either kind is open.
   *
   * The two are separate states because they end differently — one becomes a move,
   * the other an entry in the queue — but the question is the same four pieces and
   * the same board, so the chooser reads this rather than checking both.
   */
  const activePromotion = pendingPromotion ?? pendingPremove;

  const canGoFirst =
    moveReviewCount > 0 && (reviewMoveIndex === null || reviewMoveIndex > 0);
  const canGoPrevious =
    moveReviewCount > 0 && (reviewMoveIndex === null || reviewMoveIndex > 0);
  const canGoNext =
    moveReviewCount > 0 &&
    reviewMoveIndex !== null &&
    reviewMoveIndex < moveReviewCount;
  const canGoLast = moveReviewCount > 0 && reviewMoveIndex !== null;

  const stopAutoPlay = useCallback(() => {
    setIsAutoPlaying(false);
  }, []);

  const goToFirstMove = useCallback(() => {
    stopAutoPlay();
    setReviewMoveIndex(0);
  }, [stopAutoPlay]);

  const goToPreviousMove = useCallback(() => {
    stopAutoPlay();
    const start = reviewMoveIndex === null ? moveReviewCount : reviewMoveIndex;
    const target = Math.max(0, start - 1);
    if (target !== start) playHistoryMoveSound(reviewMovesRef.current, target);
    setReviewMoveIndex(target);
  }, [moveReviewCount, reviewMoveIndex, stopAutoPlay]);

  const goToNextMove = useCallback(() => {
    stopAutoPlay();
    if (reviewMoveIndex === null) return;
    const next = reviewMoveIndex + 1;
    const target = next >= moveReviewCount ? null : next;
    playHistoryMoveSound(reviewMovesRef.current, target);
    setReviewMoveIndex(target);
  }, [moveReviewCount, reviewMoveIndex, stopAutoPlay]);

  const goToLastMove = useCallback(() => {
    stopAutoPlay();
    if (reviewMoveIndex === null) return;
    playHistoryMoveSound(reviewMovesRef.current, null);
    setReviewMoveIndex(null);
  }, [reviewMoveIndex, stopAutoPlay]);

  /**
   * Stepping back is a reading gesture, not a change of plan.
   *
   * The board shows a position that has already been played, so anything selected
   * on it — a piece, its legal targets, a promotion question — belongs to the live
   * game and would be acted on from there. Clearing them when the review starts
   * leaves the past position with nothing on it that can be moved.
   */
  useEffect(() => {
    if (reviewMoveIndex === null) return;
    setSelectedSquare(null);
    setMoveTargets([]);
    setPendingPromotion(null);
    setPendingPremove(null);
  }, [reviewMoveIndex]);

  /**
   * The arrow keys walk the line, the way they walk a game on every video player.
   *
   * Left goes back and right goes forward because that is where the two buttons
   * either side of ▶ are, and the keys follow the controls rather than the reading
   * direction. The browser's own back and forward chords are left alone — a
   * modifier means that key is not ours — and so is anything typed into a form,
   * where an arrow belongs to the field rather than to the board. In a live game
   * this is only a way of looking at what has been played: it never moves a piece.
   */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.metaKey || event.ctrlKey) return;
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        goToPreviousMove();
        return;
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        goToNextMove();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [goToNextMove, goToPreviousMove]);

  const canAutoPlay =
    moveReviewCount > 0 &&
    reviewMoveIndex !== null &&
    reviewMoveIndex < moveReviewCount;
  const handleToggleAutoPlay = useCallback(() => {
    if (isAutoPlaying) {
      setIsAutoPlaying(false);
      return;
    }
    if (!canAutoPlay) return;
    goToNextMove();
    setIsAutoPlaying(true);
  }, [canAutoPlay, goToNextMove, isAutoPlaying]);

  useEffect(() => {
    if (!isAutoPlaying || reviewMoveIndex === null) return;
    const timer = window.setTimeout(() => {
      const next = reviewMoveIndex + 1;
      const target = next >= moveReviewCount ? null : next;
      playHistoryMoveSound(reviewMovesRef.current, target);
      if (target === null) setIsAutoPlaying(false);
      setReviewMoveIndex(target);
    }, 2000);

    return () => window.clearTimeout(timer);
  }, [isAutoPlaying, moveReviewCount, reviewMoveIndex]);

  /**
   * Adopts a snapshot the server sent, guarding the screen against late answers.
   *
   * A pre-move makes more than one request live at once — the move itself, the
   * opponent's reply and the room poll can all be on the wire together — so their
   * answers can land out of order. A move that ends the game must win over every
   * older active snapshot, and the queue and promotion question belong to the game
   * that just ended, not the one behind the result card.
   */
  const commitServerSnapshot = useCallback((incoming: RoomSnapshot): boolean => {
    if (!serverSnapshotSupersedes(snapshotRef.current, incoming)) return false;
    const adopted = adoptSnapshot(incoming, snapshotRef.current);
    snapshotRef.current = adopted;
    setSnapshot(adopted);
    if (isFinishedRoomStatus(adopted.status)) {
      setPremoves([]);
      setPendingPremove(null);
      setPendingPromotion(null);
      setGameOverModalOpen(true);
    }
    return true;
  }, []);

  const clearSelection = useCallback(() => {
    console.info("[ChessRoom] clearSelection called", {
      stack: new Error().stack?.split("\n").slice(1, 4).join("\n"),
    });
    setSelectedSquare(null);
    setMoveTargets([]);
  }, []);

  const clearSelectionAndPromotion = useCallback(() => {
    setSelectedSquare(null);
    setMoveTargets([]);
    setPendingPromotion(null);
  }, []);

  const submitMove = useCallback(
    async (move: {
      from: Square;
      to: Square;
      promotion?: PromotionPiece;
    }): Promise<MoveSubmitResult> => {
      if (!snapshot || !session) return "rejected";
      // A move also declines this side's standing draw offer — the move write
      // clears it server-side. Marked before the round trip so the snapshot
      // that reports the offer gone reads as something this side did, not as
      // the opponent having said خیر.
      if (
        snapshot.status === "active" &&
        snapshot.drawOffer?.fromPlayerId === session.playerId
      ) {
        drawOfferSelfClearedRef.current = true;
      }
      console.info("[ChessRoom] submitMove", {
        roomId: snapshot.roomId,
        from: move.from,
        to: move.to,
        promotion: move.promotion,
        sessionColor: session.color,
        snapshotTurn: snapshot.turn,
      });
      setIsMakingMove(true);
      // The position as it stood before the move, so that a refusal can put the
      // board back rather than leaving a move on screen that never happened.
      const previousSnapshot = snapshot;
      // Applied before the round trip rather than after it: a Supabase write costs
      // most of a second, and sitting still for that reads as a dead page, not a
      // fast one. Success replaces this with the authoritative snapshot and
      // failure restores previousSnapshot.
      const optimistic = applyOptimisticMove(snapshot, move);
      if (optimistic) {
        // Armed before the snapshot is set, so that a poll cannot land in the gap
        // and be taken for a newer position.
        pendingMoveFenRef.current = snapshot.fen;
        setSnapshot(optimistic);
        snapshotRef.current = optimistic;
      }
      try {
        const response = await makeMove({
          roomId: snapshot.roomId,
          token: session.token,
          from: move.from,
          to: move.to,
          promotion: move.promotion,
        });
        console.info("[ChessRoom] move succeeded", {
          roomId: snapshot.roomId,
          move: `${move.from}-${move.to}`,
          promotion: move.promotion,
          nextTurn: response.snapshot.turn,
          nextStatus: response.snapshot.status,
        });
        // A move that ends the game carries the finished game in its own response,
        // and the result card opens from it rather than from the next poll: the poll
        // beat between the mate landing and the card appearing is a beat the player
        // spends staring at a finished board with nothing on it saying why.
        commitServerSnapshot(response.snapshot);
        setError(null);
        return "accepted";
        // Selection will be cleared by useEffect on FEN change
      } catch (cause) {
        console.error("[ChessRoom] move failed", cause);
        reportError(cause, "حرکت انجام نشد.");
        // A move can be rejected and still end the game, when the clock had already
        // expired. Adopt the finished board instead of leaving a stale position up.
        if (cause instanceof ChessApiError && cause.snapshot) {
          // A refused move can still be the game's last: the clock expiring between
          // the click and the write is the scoreboard's arrival, not an error to
          // keep quiet about.
          commitServerSnapshot(cause.snapshot);
        } else {
          // Nothing was written, so the guessed position has to go: leaving it up
          // would let the player play on from a board the server never accepted.
          // Only the optimistic position this call put up is ours to withdraw; if a
          // newer snapshot arrived while the write was in flight, that is the server
          // telling us what really happened and it stays.
          if (optimistic && snapshotRef.current === optimistic) {
            setSnapshot(previousSnapshot);
            snapshotRef.current = previousSnapshot;
          }
          if (
            cause instanceof ChessApiError &&
            (cause.code === "GAME_FINISHED" ||
              cause.code === "GAME_OVER" ||
              cause.code === "ROOM_NOT_ACTIVE" ||
              cause.code === "NOT_YOUR_TURN")
          ) {
            // The server says this board is no longer the live one. Ask for the
            // current position rather than playing on from a refused guess.
            const staleRoomId = snapshot.roomId;
            const staleToken = session.token;
            void fetchRoom(staleRoomId, staleToken)
              .then((latest) => {
                commitServerSnapshot(latest.snapshot);
              })
              .catch(() => undefined);
          }
        }
        return isRetryableMoveFailure(cause) ? "unreachable" : "rejected";
      } finally {
        setIsMakingMove(false);
        // Nothing further can be mistaken for a stale poll once the move has
        // resolved, whether it was accepted or refused.
        pendingMoveFenRef.current = null;
        // Note: no clearSelection here - let useEffect handle it
        setPendingPromotion(null);
      }
    },
    [commitServerSnapshot, session, snapshot],
  );

  /**
   * Plays queued pre-moves as soon as the turn is the player's.
   *
   * One entry per pass rather than a loop, so the queue is judged against a position
   * that is known to be real. A loop would have to keep a local board up to date by
   * hand across moves the server has not confirmed yet, and a pre-move played against
   * a board this component invented is exactly the move that gets refused for looking
   * illegal. The optimistic update inside `submitMove` already hands the turn over, so
   * the effect stands down until the opponent has actually replied.
   *
   * An entry that is no longer legal is dropped rather than blocking the ones behind
   * it. A queue that stopped at the first dead entry would be a queue that silently
   * gives up on everything the player planned after it, and the plan was to play the
   * ones that still work.
   */
  const isPlayingPremovesRef = useRef(false);

  useEffect(() => {
    if (
      !premoveEnabled ||
      !isPlayerTurn ||
      reviewMoveIndex !== null ||
      isPlayingPremovesRef.current
    )
      return;
    const head = premoves[0];
    if (!head || !reconstructedChess) return;
    if (!isPremoveLegal(reconstructedChess, head)) {
      // The chain dies whole. Each entry in it was chosen from the position the one
      // before it had already played, so the first refusal does not just delete a move
      // — it deletes the position the rest of the plan was built on, and the player
      // never asked for the remainder to be improvised from wherever the board ended
      // up. That is why the queue empties rather than only the head leaving it.
      console.info("[ChessRoom] cancelling the whole premove chain: head no longer legal", {
        head,
        cancelled: premoves.length,
      });
      setPremoves([]);
      setSelectedSquare(null);
      setMoveTargets([]);
      return;
    }
    console.info("[ChessRoom] playing premove", {
      head,
      remaining: premoves.length - 1,
    });
    isPlayingPremovesRef.current = true;
    setPremoveInFlight(head);
    playedPremoveRef.current = { from: head.from, to: head.to };
    const scheduleRetry = () => {
      if (premoveRetryTimerRef.current !== null) return;
      premoveRetryTimerRef.current = window.setTimeout(() => {
        premoveRetryTimerRef.current = null;
        isPlayingPremovesRef.current = false;
        setPremoveRetryTick((tick) => tick + 1);
      }, PREMOVE_RETRY_DELAY_MS);
    };
    void submitMove(head)
      .then((result) => {
        if (result === "unreachable") {
          // A dropped connection or a 5xx is not an answer about this move.
          // Keep the head in the queue and try the same move again shortly;
          // the rollback inside submitMove has already put the board back.
          scheduleRetry();
          return;
        }
        // Taken off the queue only once the server has answered. A refused move
        // (illegal, game finished, ...) is final and must not block the rest.
        setPremoves((current) => current.slice(1));
      })
      .catch((cause) => {
        console.error("[ChessRoom] premove failed", cause);
        scheduleRetry();
      })
      .finally(() => {
        if (premoveRetryTimerRef.current === null) {
          isPlayingPremovesRef.current = false;
          setPremoveInFlight(null);
        }
      });
  }, [
    premoveEnabled,
    isPlayerTurn,
    premoves,
    reconstructedChess,
    submitMove,
    reviewMoveIndex,
    premoveRetryTick,
  ]);

  useEffect(() => {
    if (premoves.length > 0 || premoveRetryTimerRef.current === null) return;
    window.clearTimeout(premoveRetryTimerRef.current);
    premoveRetryTimerRef.current = null;
    isPlayingPremovesRef.current = false;
    setPremoveInFlight(null);
  }, [premoves.length]);

  useEffect(() => {
    return () => {
      if (premoveRetryTimerRef.current !== null) {
        window.clearTimeout(premoveRetryTimerRef.current);
        premoveRetryTimerRef.current = null;
      }
    };
  }, []);

  /**
   * The queue belongs to the setting and to the game it was built for.
   *
   * Dropped when pre-moves are switched off, because the switch means "do not act on
   * my board for me", and a move still waiting behind it would be acted on. Dropped
   * when the game stops running, because those entries were chosen against a position
   * that no longer exists and the next game starts from somewhere else entirely.
   */
  useEffect(() => {
    if (!premoveEnabled) setPremoves([]);
  }, [premoveEnabled]);

  const persistSession = useCallback(
    (nextRoomId: string, nextSession: RoomSession) => {
      const payload: StoredSession = {
        roomId: nextRoomId,
        session: nextSession,
      };
      writeStoredSession(payload);
    },
    [],
  );

  const clearPersistedSession = useCallback((roomId: string) => {
    clearStoredSession(roomId);
  }, []);

  const resolveSessionColor = useCallback(
    (nextSnapshot: RoomSnapshot, nextSession: RoomSession) => {
      const playerColor =
        nextSnapshot.players.white?.id === nextSession.playerId
          ? "white"
          : nextSnapshot.players.black?.id === nextSession.playerId
            ? "black"
            : nextSession.color;

      console.debug("[ChessRoom] resolveSessionColor", {
        roomId: nextSnapshot.roomId,
        sessionPlayerId: nextSession.playerId,
        nextSessionColor: nextSession.color,
        resolvedColor: playerColor,
        players: nextSnapshot.players,
      });

      if (playerColor === nextSession.color) {
        return nextSession;
      }

      const updatedSession = { ...nextSession, color: playerColor };
      persistSession(nextSnapshot.roomId, updatedSession);
      return updatedSession;
    },
    [persistSession],
  );

  const resolveAutoPlayerName = useCallback((): string => {
    if (autoPlayerNameRef.current) {
      return autoPlayerNameRef.current;
    }
    const storedProfileName =
      localStorage.getItem(PROFILE_USERNAME_STORAGE_KEY)?.trim() ?? "";
    if (storedProfileName.length >= 2) {
      autoPlayerNameRef.current = storedProfileName.slice(0, 32);
      return autoPlayerNameRef.current;
    }
    autoPlayerNameRef.current = getGuestName();
    return autoPlayerNameRef.current;
  }, []);

  const disconnectEvents = useCallback(() => {
    if (unsubscribeRef.current) {
      unsubscribeRef.current();
      unsubscribeRef.current = null;
    }
  }, []);

  /**
   * The signed-in player's permanent Elo key, or null for a guest.
   *
   * Needed on every createRoom/joinRoom from this page, including "تلاش مجدد": if a
   * registered player retried without it, buildPlayerIdentity would fall back to a
   * guest key and their result would be recorded against their browser instead of
   * their account.
   */
  const [ratingKey, setRatingKey] = useState<string | null>(null);
  /**
   * Whether the lookup above has finished, whichever way it landed.
   *
   * The key arrives over a round trip, and the room's own bootstrap used to run the
   * moment the page mounted — so a signed-in player's auto-created seat was almost
   * always built before their key existed and was recorded under their browser's
   * guest id. Past games filed that way still show in this browser's history, but on
   * *their profile* as other readers see it (which cannot send that browser id) the
   * list would sit empty. The bootstrap therefore waits for this, and a game of a
   * signed-in player is filed under `u:<key>` from its first seat.
   */
  const [ratingKeyResolved, setRatingKeyResolved] = useState(false);

  useEffect(() => {
    const storedProfileName =
      localStorage.getItem(PROFILE_USERNAME_STORAGE_KEY)?.trim() ?? "";
    if (!storedProfileName) {
      setRatingKey(null);
      // No name means no account to look up: resolved by definition.
      setRatingKeyResolved(true);
      return;
    }
    let cancelled = false;
    void (async () => {
      const key = await fetchRatingKey(storedProfileName);
      if (cancelled) return;
      setRatingKey(key);
      // Settled either way: waiting longer would only keep the room blank. A null
      // here is the seat falling back to the browser's guest id, and the helper
      // above has already said so out loud.
      setRatingKeyResolved(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const connectEvents = useCallback(
    (roomId: string) => {
      disconnectEvents();
      const token = sessionRef.current?.token ?? "";

      const applySnapshot = (nextSnapshot: RoomSnapshot) => {
        // A late answer from a subscription this page has already left. The
        // channel for the old room can deliver one snapshot after the switch
        // (its request was on the wire when the switch happened), and applying
        // it put the waiting room back on screen over the game that had just
        // started. The room a subscription speaks for never changes, so this is
        // only ever a stale delivery.
        if (nextSnapshot.roomId !== roomId) return;
        // A poll that was already in flight when the optimistic move was applied
        // still carries the position from before it. Applying one would visibly put
        // the player's own move back on the board for a frame, so while a move is
        // in flight any snapshot still holding that position is dropped. The
        // confirmation the server sends does contain the move, and so does any
        // later poll, so the guard clears itself the moment the round trip ends.
        //
        // A snapshot that ends the game is never one of those stale polls: it has
        // to be applied whatever position it carries, because it is also what
        // opens the result modal. Dropping one leaves the player watching a game
        // the server has already finished.
        if (
          pendingMoveFenRef.current !== null &&
          nextSnapshot.status === "active" &&
          nextSnapshot.fen === pendingMoveFenRef.current
        ) {
          return;
        }

        // Every finish gets the result card, not only the ones nobody asked
        // for: the player bar says who won, but says nothing about how long
        // the game went or where the rematch controls live, and a loss that
        // arrives without ever being named on screen reads like the page
        // stopped caring. `commitServerSnapshot` opens it while refusing to let
        // an older active poll take a finished game back off the screen.
        if (!commitServerSnapshot(nextSnapshot)) return;

        const currentSession = sessionRef.current;
        if (!currentSession) return;

        // The colour is derived from the snapshot rather than assumed, because a
        // rematch swaps seats.
        const playerColor =
          nextSnapshot.players.white?.id === currentSession.playerId
            ? "white"
            : nextSnapshot.players.black?.id === currentSession.playerId
              ? "black"
              : currentSession.color;

        if (playerColor !== currentSession.color) {
          const updatedSession = { ...currentSession, color: playerColor };
          const payload: StoredSession = {
            roomId: nextSnapshot.roomId,
            session: updatedSession,
          };
          writeStoredSession(payload);
          sessionRef.current = updatedSession;
          setSession(updatedSession);
        }

        // A rematch offer from the opponent surfaces as a prompt, and only while
        // it is answerable: past its 15 second window it is not shown again, and
        // a reader who let the window lapse has said nothing that reaches the
        // offerer as a decline.
        if (
          nextSnapshot.rematchOffer &&
          nextSnapshot.rematchOffer.fromPlayerId !== currentSession.playerId
        ) {
          receivedRematchOfferRef.current = {
            roomId: nextSnapshot.roomId,
            fromPlayerId: nextSnapshot.rematchOffer.fromPlayerId,
            createdAtMs:
              typeof nextSnapshot.rematchOffer.createdAtMs === "number"
                ? nextSnapshot.rematchOffer.createdAtMs
                : null,
          };
          if (!isRematchOfferExpired(nextSnapshot.rematchOffer)) {
            setRematchReceived({
              timeControlMs: nextSnapshot.rematchOffer.timeControlMs,
              expiresAtMs: rematchOfferExpiresAt(nextSnapshot.rematchOffer),
            });
          } else {
            setRematchReceived(null);
          }
        }
      };

      unsubscribeRef.current = subscribeToRoom({
        roomId,
        token,
        version: snapshotRef.current?.version ?? 0,
        onSnapshot: applySnapshot,
        // Through the same door as every other call: a seat this channel can no
        // longer read is a seat to take back, not a line to show. The channel stops
        // itself on a 401 or a 404 anyway (client.ts) — a deleted room is terminal —
        // so this is about what is said while it winds down.
        onError: (message: string) => {
          // A room this browser left is not news: the leaving path flags it before
          // it cancels, and a poll in flight at that moment can still answer 404.
          if (leftQueueRef.current === roomId) return;
          const gone = message.toLowerCase().includes("session");
          if (gone) {
            void recoverSeat();
            return;
          }
          // A deleted room is not always a dead end: matchmaking deletes the
          // waiting room it moves a player out of, so this may be the moment the
          // match was made. The seat lookup inside gets a few attempts before the
          // page says the room is gone.
          const notFound = message.toLowerCase().includes("not found");
          if (notFound) {
            void recoverSeat("room-gone");
            return;
          }
          setError(message);
        },
        onConnection: (update) => {
          // Painted only when the marks would actually change, not on every poll:
          // the room re-renders often enough already, and a lag figure drifting a
          // few milliseconds inside one bar's bucket is not a new picture. Without
          // this, every poll — even the 304s between moves — forced one.
          const own: ConnectionState = { lagMs: update.ownLagMs, down: update.ownDown };
          const ownPrevious = ownConnectionRef.current;
          // The silence is stamped from the last poll that answered, not from the
          // moment the failure was noticed: that stamp is the wall the server's
          // thirty-second verdict is written on, and the countdown beside the bars
          // reads the same wall.
          own.downAt = own.down ? update.ownLastSuccessAt : null;
          if (
            ownPrevious === null ||
            connectionLevel(own) !== connectionLevel(ownPrevious) ||
            own.down !== ownPrevious.down
          ) {
            ownConnectionRef.current = own;
            setOwnConnection(own);
          }
          // The opponent is as gone as their reports are old: six seconds is about
          // two missed polls on the cadence an active game runs at, so a network
          // that blips for one poll does not flip their mark.
          if (update.opponent) {
            const opponent: ConnectionState = {
              lagMs: update.opponent.lagMs,
              down: update.opponent.ageMs > 6_000,
            };
            const opponentPrevious = opponentConnectionRef.current;
            // Stamped where the opponent's own mark is: from their last report,
            // which is where the server's grace is counting from for them.
            opponent.downAt = opponent.down ? Date.now() - update.opponent.ageMs : null;
            if (
              opponentPrevious === null ||
              connectionLevel(opponent) !== connectionLevel(opponentPrevious) ||
              opponent.down !== opponentPrevious.down
            ) {
              opponentConnectionRef.current = opponent;
              setOpponentConnection(opponent);
            }
          }
        },
      });
    },
    [commitServerSnapshot, disconnectEvents],
  );

  // Keep the refs in sync with state so callbacks never close over stale values.
  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    snapshotRef.current = snapshot;
  }, [snapshot]);

  const enterGame = useCallback(
    (nextSnapshot: RoomSnapshot, nextSession: RoomSession) => {
      const syncedSession = resolveSessionColor(nextSnapshot, nextSession);
      sessionRef.current = syncedSession; // update ref immediately
      const adoptedSnapshot = adoptSnapshot(nextSnapshot, snapshotRef.current);
      snapshotRef.current = adoptedSnapshot;
      setSnapshot(adoptedSnapshot);
      setSession(syncedSession);
      setError(null);
      setGameOverModalOpen(false);
      setRematchReceived(null);
      setRematchOfferOpen(false);
      setOpponentLeftRoom(false);
      setReviewMoveIndex(null);
      setIsAutoPlaying(false);
      setLiveEval(null);
      liveEvalRequestRef.current = null;
      setEvalByPly({});
      reviewEvalRequestRef.current = null;
      setBotWinOpen(false);
      setBotWinStars(null);
      setBotWinAccuracy(null);
      setBotWinStarStatus("pending");
      botWinRoomRef.current = null;
      botStarsAwardedRef.current = null;
      roomGoneRef.current = false;
      setAutoRetryFailed(false);
      markRoomHealthy(nextSnapshot.roomId);
      try {
        sessionStorage.removeItem(`realtime-chess-seat-reload:${nextSnapshot.roomId}`);
      } catch {
        // Storage can be unavailable; there is nothing to clean up then.
      }
      clearSelection();
      persistSession(nextSnapshot.roomId, syncedSession);
      connectEvents(nextSnapshot.roomId);
    },
    [clearSelection, connectEvents, persistSession, resolveSessionColor],
  );

  /**
   * Follows the seat this browser still holds a token for.
   *
   * Matchmaking can seat a player in another room and delete the waiting room
   * they were watching, and the reply that says so can be lost: a dropped
   * connection, a sleeping tab, or a poll for the old room landing after the
   * switch. The token outlives both rooms, so asking where it lives is the way
   * back into a game that is already running. Several attempts, because the
   * claim can land a moment after the room is first seen gone.
   */
  const followSeat = useCallback(
    async (
      attempts = 1,
      from?: { roomId: string; session: RoomSession },
    ): Promise<boolean> => {
      const current = from?.session ?? sessionRef.current;
      const roomId = from?.roomId ?? snapshotRef.current?.roomId;
      if (!current?.token || !roomId) return false;
      if (leftQueueRef.current === roomId) return false;
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        if (attempt > 0) {
          await new Promise((resolve) =>
            window.setTimeout(resolve, attempt === 1 ? 2_500 : 4_500),
          );
        }
        try {
          const where = await resolveSeatRoom(current.token);
          if (!where.roomId || where.roomId === roomId) continue;
          const response = await fetchRoom(where.roomId, current.token);
          window.history.replaceState(
            {},
            "",
            `/online?room=${response.snapshot.roomId}`,
          );
          // The stored session describes the seat that was left; the seat that
          // was found may be the other colour, and keeping the old one shows the
          // player the wrong side of the board.
          enterGame(response.snapshot, {
            ...current,
            playerId: where.playerId ?? current.playerId,
            color: where.color ?? current.color,
            name: where.name || current.name,
          });
          return true;
        } catch {
          // The lookup or the read failed; a later attempt may still land.
        }
      }
      return false;
    },
    [enterGame],
  );

  /**
   * Follows an accepted rematch out of the room that points at it.
   *
   * The accepting side gets the new room back from the accept call. The offering
   * side does not: its next poll of the old room is refused because the session
   * row has moved, and a reload of the old URL has the same problem. This is the
   * one path that turns that refusal back into the game, using the token both
   * seats kept across the move.
   */
  const followRematch = useCallback(
    async (oldRoomId: string, nextSession: RoomSession): Promise<boolean> => {
      if (!oldRoomId || !nextSession.token) return false;
      if (followingRematchRef.current === oldRoomId) return false;
      followingRematchRef.current = oldRoomId;
      try {
        const result = await resolveRematchRoom({
          roomId: oldRoomId,
          token: nextSession.token,
        });
        if (!result.roomId) return false;
        const response = await fetchRoom(result.roomId, nextSession.token);
        window.history.replaceState(
          {},
          "",
          `/online?room=${response.snapshot.roomId}`,
        );
        enterGame(response.snapshot, nextSession);
        return true;
      } catch (error) {
        console.warn("[rematch] could not follow the accepted rematch", error);
        return false;
      } finally {
        followingRematchRef.current = null;
      }
    },
    [enterGame],
  );

  useEffect(() => {
    const oldRoomId = hydratedSnapshot?.roomId;
    const nextRoomId = hydratedSnapshot?.rematchRoomId;
    const currentSession = sessionRef.current;
    if (!oldRoomId || !nextRoomId || !currentSession) return;
    void followRematch(oldRoomId, currentSession);
  }, [followRematch, hydratedSnapshot?.rematchRoomId, hydratedSnapshot?.roomId]);

  useEffect(() => {
    let cancelled = false;

    const bootstrapGame = async () => {
      // The board is already held by an earlier run of this effect: the seat it
      // entered is the seat there is. A rerun here would only refetch a stored room.
      if (bootstrapSettledRef.current) return;
      const roomIdFromQuery = normalizeRoomId(
        new URLSearchParams(window.location.search).get("room") ?? "",
      );
      // The seat for this room and no other: a tab left open on an older game keeps
      // its own, and a room opened in two tabs cannot take each other's seat away.
      const parsed = roomIdFromQuery
        ? readStoredSession(roomIdFromQuery)
        : null;
      // A room link is not an invitation. Only a browser that already holds this
      // room's seat may open it; anyone else - the friend a copied link was sent
      // to, a second account, another device - goes home. Letting them in would
      // seat them against the link's owner, which is how a game gets handed to
      // another account and rating is farmed outside matchmaking.
      //
      // One exception: when the host has moved to another game, the friend is
      // told so and offered to watch it read-only instead of being dropped on
      // the home page with no explanation.
      if (roomIdFromQuery && !parsed?.session?.token) {
        const invite = await fetchRoomInvite(roomIdFromQuery).catch(() => null);
        if (invite?.state === "host-elsewhere") {
          bootstrapSettledRef.current = true;
          if (!cancelled) {
            setInviteNotice({
              roomId: roomIdFromQuery,
              hostRoomId: invite.hostRoomId,
              dismissed: false,
            });
          }
          return;
        }
        window.location.assign("/");
        return;
      }
      if (parsed) {
        if (parsed.roomId && parsed.session?.token) {
          try {
            const response = await fetchRoom(
              parsed.roomId,
              parsed.session.token,
            );
            if (cancelled) return;
            if (response.snapshot.rematchRoomId) {
              const followed = await followRematch(
                parsed.roomId,
                parsed.session,
              );
              if (followed) {
                bootstrapSettledRef.current = true;
                return;
              }
            }
            bootstrapSettledRef.current = true;
            enterGame(response.snapshot, parsed.session);
            return;
          } catch (cause) {
            // The seat is only really gone when the server says so. A dropped
            // connection or a 5xx must not throw the token away: doing so used to
            // strand the player on a full room that can no longer be joined, which
            // is exactly how a refresh lost the game. A transient failure instead
            // keeps the session and rebuilds the page from it, without a button:
            // the stored token is the only proof of this seat and the next boot is
            // the retry that reads the room again.
            if (!isSeatGone(cause)) {
              if (!cancelled) {
                setError(
                  describeError(cause, "اتصال به بازی برقرار نشد."),
                );
                requestAutoReload(
                  roomIdFromQuery || "online",
                  "boot-reconnect",
                );
              }
              bootstrapSettledRef.current = true;
              return;
            }
            // The room can be gone while the seat is not: a match deletes the
            // waiting room it seats the player out of, and this reload may be
            // carrying the token that now opens the game. Asked before the
            // session is cleared, because clearing it throws away the only way
            // back.
            if (
              await followSeat(1, {
                roomId: parsed.roomId,
                session: parsed.session,
              })
            ) {
              bootstrapSettledRef.current = true;
              return;
            }
            const followed = await followRematch(
              parsed.roomId,
              parsed.session,
            );
            if (followed) {
              bootstrapSettledRef.current = true;
              return;
            }
            clearPersistedSession(roomIdFromQuery);
          }
        }
      }

      // The identity the seat will be recorded under is not known until the account
      // lookup above has finished. Joining before that files a signed-in player's
      // game under their browser id, which is a history only this browser can see —
      // the profile page other people open would show nothing. One round trip is the
      // price of filing the game under the right name.
      if (!ratingKeyResolved) return;

      setIsSubmitting(true);
      setError(null);

      // React StrictMode mounts effects twice, so the first invocation gets
      // cleaned up while its request is still in flight. A boolean guard made the
      // second invocation bail out and the first one discard its result, which
      // left the page stuck on "preparing" forever (a reload repeats it). Sharing
      // one in-flight promise keeps a single room per mount instead.
      if (!autoBootstrapRef.current) {
        const autoName = resolveAutoPlayerName();
        autoBootstrapRef.current = roomIdFromQuery
          ? joinRoom({ roomId: roomIdFromQuery, name: autoName, ratingKey })
          : createRoom({
              name: autoName,
              timeControlMinutes: 10,
              incrementSeconds: 2,
              quickMatch: true,
              ratingKey,
            });
      }

      try {
        const response = await autoBootstrapRef.current;
        window.history.replaceState(
          {},
          "",
          `/online?room=${response.snapshot.roomId}`,
        );
        enterGame(response.snapshot, response.session);
        bootstrapSettledRef.current = true;
      } catch (cause) {
        autoBootstrapRef.current = null;
        if (!cancelled) {
          // A room this browser cannot open, whatever the reason, is not something a
          // retry button can fix. The stale seat goes with it, or the next visit to
          // the same link fails the same way.
          if (isBeyondRecovery(cause)) {
            if (roomIdFromQuery) clearPersistedSession(roomIdFromQuery);
            window.location.assign("/");
            return;
          }
          // A full room is a race this link lost, not a failure to report: retrying
          // would find the same two players. The stale seat goes so a reload reads
          // the live page instead of asking for the third chair again.
          if ((cause as { code?: unknown } | null)?.code === "ROOM_FULL") {
            if (roomIdFromQuery) clearPersistedSession(roomIdFromQuery);
            bootstrapSettledRef.current = true;
            setError(ROOM_FULL_MESSAGE);
            return;
          }
          reportError(cause, "شروع بازی آنلاین ممکن نشد.");
        }
      } finally {
        if (!cancelled) {
          setIsSubmitting(false);
        }
      }
    };

    void bootstrapGame();
    return () => {
      cancelled = true;
    };
  }, [
    clearPersistedSession,
    enterGame,
    followRematch,
    followSeat,
    ratingKey,
    ratingKeyResolved,
    resolveAutoPlayerName,
  ]);

  useEffect(() => {
    return () => disconnectEvents();
  }, [disconnectEvents]);

  /**
   * The boot screen has no room to poll, so it gets its own quiet watchdog.
   *
   * A transient first read keeps the seat token and shows one calm line; this
   * re-asks for a page rebuild every few seconds. The rebuild guard inside
   * `requestAutoReload` means a network that stays down costs one reload per guard
   * window rather than a loop, and a network that comes back heals on its own.
   * A full room is excluded: retrying it would only race the other two seats again.
   */
  useEffect(() => {
    if (hydratedSnapshot || !error || error === ROOM_FULL_MESSAGE) return;
    let cancelled = false;
    const check = () => {
      if (cancelled) return;
      const roomId =
        new URLSearchParams(window.location.search).get("room") || "online";
      requestAutoReload(roomId, "boot-watchdog");
    };
    const first = window.setTimeout(check, 3_000);
    const interval = window.setInterval(check, 5_000);
    return () => {
      cancelled = true;
      window.clearTimeout(first);
      window.clearInterval(interval);
    };
  }, [error, hydratedSnapshot]);

  useEffect(() => {
    console.debug("[ChessRoom] useEffect triggered", {
      fen: snapshot?.fen,
      reason: "fen change",
    });
    // Only clear selection when FEN actually changes (move was made)
    setSelectedSquare(null);
    setMoveTargets([]);
    setPendingPromotion(null);
  }, [snapshot?.fen]);

  useEffect(() => {
    if (sidebarTab !== "chat") return;
    const chatContainer = chatListRef.current;
    if (!chatContainer) return;
    chatContainer.scrollTo({
      top: chatContainer.scrollHeight,
      behavior: "smooth",
    });
  }, [chatMessages, sidebarTab]);

  /**
   * The room and token to check for a warning, or null while the game is live.
   *
   * Extracted so the effect depends on exactly these values rather than on the
   * whole snapshot and session objects, which are replaced on every poll and would
   * restart the check each time.
   */
  const warningRoomId =
    hydratedSnapshot &&
    session &&
    hydratedSnapshot.status !== "active" &&
    hydratedSnapshot.status !== "waiting"
      ? hydratedSnapshot.roomId
      : null;
  const warningToken = warningRoomId && session ? session.token : null;

  /**
   * Checks for a warning once the game is over.
   *
   * Analysis runs after the result is committed, so a warning cannot exist while
   * the game is still being played. It also may not exist immediately after the
   * game ends, because the background worker has not run yet, so the check is
   * repeated on a slow interval rather than trusted to a single attempt.
   *
   * A failure is ignored on purpose. The warning is an aside to the game, and a
   * failed lookup must not surface as an error in a room the player is trying to
   * leave.
   */
  useEffect(() => {
    if (!warningRoomId || !warningToken) return;

    const roomId = warningRoomId;
    const token = warningToken;
    let cancelled = false;

    const check = async () => {
      try {
        const state = await fetchMyWarning({ roomId, token });
        if (cancelled || !state.warned || state.acknowledged) return;
        setCheatingWarning(state.message);
      } catch {
        // Nothing to do: the banner is optional and a miss simply means it is not
        // shown, which is the safe direction.
      }
    };

    void check();
    // Repeated a few times over the following minutes. The worker is on a 15 second
    // timer and the engine adds a second or so per game, so a single check on
    // mount would usually arrive before the analysis does.
    const timer = window.setInterval(() => {
      void check();
    }, 20_000);
    const giveUp = window.setTimeout(
      () => window.clearInterval(timer),
      180_000,
    );

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.clearTimeout(giveUp);
    };
  }, [warningRoomId, warningToken]);

  /**
   * Dismisses the warning banner and records that it was seen.
   *
   * The banner hides itself either way, but the acknowledgement is what stops it
   * coming back on the next visit, so it is sent even though the banner is already
   * gone. A failed acknowledgement is ignored: the player has still seen the
   * warning, which is what mattered, and refusing to hide it because the server
   * was briefly unreachable would be worse.
   */
  const handleDismissWarning = useCallback(() => {
    if (!hydratedSnapshot || !session) return;
    setCheatingWarning(null);
    void acknowledgeMyWarning({
      roomId: hydratedSnapshot.roomId,
      token: session.token,
    }).catch(() => undefined);
  }, [hydratedSnapshot, session]);

  const handleSquareClick = async (square: Square) => {
    console.info("[ChessRoom] handleSquareClick", {
      square,
      selectedSquare,
      pendingPromotion,
      snapshotStatus: snapshot?.status,
      snapshotTurn: snapshot?.turn,
      sessionColor: session?.color,
      sessionId: session?.playerId,
    });
    if (reviewMoveIndex !== null) {
      console.info("[ChessRoom] click ignored: reviewing a past position", {
        square,
        reviewMoveIndex,
      });
      return;
    }
    if (!snapshot || !session || !reconstructedChess) {
      console.warn("[ChessRoom] click ignored: missing state", {
        square,
        snapshot,
        session,
      });
      return;
    }
    if (!session.color || snapshot.status !== "active") {
      console.warn("[ChessRoom] click ignored: game not active or no color", {
        square,
        snapshotStatus: snapshot.status,
        sessionTurn: session.color,
      });
      return;
    }
    // The two ways a click can be meant. Normally only the player's own turn is, and
    // that stays the default: with pre-moves off, a click on a board you do not
    // control is a click that does nothing, which is what every player expects.
    const isOwnTurn = snapshot.turn === session.color;
    const isPremoveTurn = premoveEnabled && !isOwnTurn;
    // Which board the click is judged against. A pre-move is judged against the
    // position with the player's own turn hypothetically restored, because that is
    // the only version of it that can answer "where can this piece go".
    const targetChess = isPremoveTurn ? premoveChess : reconstructedChess;
    if (!targetChess) return;
    if (!isOwnTurn && !isPremoveTurn) {
      console.warn("[ChessRoom] click ignored: not this player's turn", {
        square,
        snapshotStatus: snapshot.status,
        snapshotTurn: snapshot.turn,
        sessionColor: session.color,
      });
      return;
    }
    // Mid-promotion is a question the player is already answering; a second click
    // underneath it should not queue a move behind an unanswered one.
    if (pendingPromotion || pendingPremove) {
      console.warn("[ChessRoom] click ignored: waiting for promotion", {
        square,
        pendingPromotion,
        pendingPremove,
      });
      return;
    }

    if (!selectedSquare) {
      // A piece is looked for on the board the player is looking at, which during a
      // pre-move is the board their queued moves have already been played onto. The
      // knight that has been promised to f3 is drawn on f3, so that is where it has to
      // be found — and that is what makes the second move in a chain possible at all.
      const piece = targetChess.get(square);
      if (!piece) {
        // A first click on empty ground reads one way only: an empty square cannot
        // be selected and cannot be a destination, so with queued pre-moves it is
        // the click that takes the whole plan back.
        if (premoves.length > 0) {
          console.info("[ChessRoom] empty-square click cancels queued premoves", {
            square,
            cancelled: premoves.length,
          });
          setPremoves([]);
        }
        return;
      }
      if (piece.color !== (session.color === "white" ? "w" : "b")) {
        console.warn("[ChessRoom] piece selection blocked", {
          square,
          piece,
          expectedColor: session.color === "white" ? "w" : "b",
        });
        return;
      }
      const ownColour = session.color === "white" ? "w" : "b";
      const legalTargets = isPremoveTurn
        ? premoveTargets(targetChess, square, ownColour)
        : targetChess
            .moves({ square, verbose: true })
            .map((move) => move.to as Square);
      console.info("[ChessRoom] piece selected", {
        square,
        piece,
        legalTargets,
        forPremove: isPremoveTurn,
      });
      setSelectedSquare(square);
      setMoveTargets(legalTargets);
      return;
    }

    if (square === selectedSquare) {
      console.info("[ChessRoom] same square clicked, deselecting", { square });
      setSelectedSquare(null);
      setMoveTargets([]);
      return;
    }

    if (!moveTargets.includes(square)) {
      const piece = targetChess.get(square);
      console.warn("[ChessRoom] destination not in legal moves", {
        square,
        selectedSquare,
        moveTargets,
        piece: piece ? `${piece.color}${piece.type}` : null,
      });
      if (piece && piece.color === (session.color === "white" ? "w" : "b")) {
        console.info("[ChessRoom] selecting different piece", { square });
        setSelectedSquare(square);
        setMoveTargets(
          isPremoveTurn
            ? premoveTargets(
                targetChess,
                square,
                session.color === "white" ? "w" : "b",
              )
            : targetChess
                .moves({ square, verbose: true })
                .map((move) => move.to as Square),
        );
      } else {
        // The same rule as a first click on empty ground: a click on a square nothing
        // stands on is neither a destination nor another piece, and with a plan queued
        // it means take that plan back. A square the opponent's piece still holds is
        // not empty ground, and does not read as a take-back.
        if (premoves.length > 0 && !piece) {
          console.info("[ChessRoom] empty-square click cancels queued premoves", {
            square,
            cancelled: premoves.length,
          });
          setPremoves([]);
        }
        console.info("[ChessRoom] clearing selection - invalid target", {
          square,
          piece,
        });
        setSelectedSquare(null);
        setMoveTargets([]);
      }
      return;
    }

    console.info("[ChessRoom] valid move destination", {
      square,
      selectedSquare,
      moveTargets,
    });
    const uniquePromotionOptions = promotionChoicesFor(
      targetChess,
      selectedSquare,
      square,
      session.color === "white" ? "w" : "b",
    );
    if (uniquePromotionOptions.length > 0) {
      const pending = {
        from: selectedSquare,
        to: square,
        options: uniquePromotionOptions,
      };
      if (isPremoveTurn) setPendingPremove(pending);
      else setPendingPromotion(pending);
      return;
    }
    if (isPremoveTurn) {
      const mover = targetChess.get(selectedSquare);
      if (!mover) {
        // The man that was selected is not on the board the queue is built on any
        // more, so there is nothing to promise a move for.
        console.info("[ChessRoom] premove piece no longer on the board", {
          selectedSquare,
          square,
        });
        setSelectedSquare(null);
        setMoveTargets([]);
        return;
      }
      console.info("[ChessRoom] queueing premove", {
        from: selectedSquare,
        to: square,
        piece: mover.type,
        queued: premoves.length,
      });
      queuePremove({ from: selectedSquare, to: square, piece: mover.type });
      setSelectedSquare(null);
      setMoveTargets([]);
      return;
    }
    console.info("[ChessRoom] executing move", {
      from: selectedSquare,
      to: square,
      needsPromotion: uniquePromotionOptions.length === 0,
    });
    await submitMove({
      from: selectedSquare,
      to: square,
      promotion: uniquePromotionOptions[0],
    });
  };

  /**
   * Carries out one spoken move once the piece it belongs to is settled.
   *
   * Split from the reading above because an ambiguous command is answered later:
   * the letter may come a sentence after the move was first said, and the checks
   * on the room's state have to be made again at that moment, not trusted from
   * when the question was asked.
   */
  const playVoiceMove = useCallback(
    async (chosen: Move, route: Move[]) => {
      if (!snapshot || !session?.color) return;
      if (snapshot.status !== "active") return;
      if (reviewMoveIndex !== null) return;
      if (pendingPromotion || pendingPremove) return;

      if (snapshot.turn !== session.color && premoveEnabled) {
        // Only this route's own promotion choices: a different candidate square
        // must not put its pieces into this pawn's question.
        const promotions = Array.from(
          new Set(
            route
              .map((move) => move.promotion as PromotionPiece | undefined)
              .filter((piece): piece is PromotionPiece => Boolean(piece)),
          ),
        );
        if (promotions.length > 0) {
          // Asking which piece a pawn becomes is a question with no spoken answer, so
          // it is asked on screen like every other promotion.
          setPendingPremove({
            from: chosen.from,
            to: chosen.to,
            options: promotions,
          });
          return;
        }
        queuePremove({ from: chosen.from, to: chosen.to, piece: chosen.piece });
        return;
      }

      const promotion =
        (chosen.promotion as PromotionPiece | undefined) ?? undefined;
      if (snapshot.turn !== session.color) {
        setError("برای گفتن حرکت، پری‌موو باید روشن باشد.");
        return;
      }
      // A pawn reaching the last rank has four moves that sound the same. The
      // spoken command cannot carry the answer, so the same on-screen question the
      // clicks raise is raised here instead of silently taking the first piece.
      const promotionOptions = Array.from(
        new Set(
          route
            .map((move) => move.promotion as PromotionPiece | undefined)
            .filter((piece): piece is PromotionPiece => Boolean(piece)),
        ),
      );
      if (promotionOptions.length > 1) {
        setPendingPromotion({
          from: chosen.from,
          to: chosen.to,
          options: promotionOptions,
        });
        return;
      }
      await submitMove({ from: chosen.from, to: chosen.to, promotion });
    },
    [
      snapshot,
      session,
      premoveEnabled,
      pendingPromotion,
      pendingPremove,
      reviewMoveIndex,
      queuePremove,
      submitMove,
    ],
  );

  /**
   * Plays a move that was spoken rather than clicked.
   *
   * "The king goes to b4" names a piece and a square but never says which king or from
   * where, so the origin is found by asking the board for the piece that can legally
   * get there. That is the same question the mouse answers by making the player click
   * twice, and the same board answers it; it is only the asking that differs.
   *
   * On the opponent's turn the move joins the pre-move queue rather than being sent,
   * because it is exactly the thing a pre-move is. On the player's own turn it is
   * played, and it goes through `submitMove` like any other so the optimistic update,
   * the server's refusal and the put-back all behave as they always do.
   */
  const handleVoiceMove = useCallback(
    async (intent: VoiceIntent, phrase: string) => {
      if (!snapshot || !session?.color) return;
      if (snapshot.status !== "active") return;
      if (reviewMoveIndex !== null) return;
      if (pendingPromotion || pendingPremove) return;

      const board =
        snapshot.turn === session.color ? reconstructedChess : premoveChess;
      if (!board) return;

      // A castling command names a side, not a square, so the board is asked which
      // castling move is legal. "auto" is a player who said only "castle": the side
      // that can be played is the side they meant.
      const legal = board.moves({ verbose: true });
      let candidates: Move[];
      if ("castle" in intent) {
        const castles = legal.filter(
          (move) => move.san === "O-O" || move.san === "O-O-O",
        );
        if (intent.castle === "auto") {
          const preferred =
            castles.find((move) => move.san === "O-O") ?? castles[0];
          candidates = preferred ? [preferred] : [];
        } else {
          const san = intent.castle === "queenside" ? "O-O-O" : "O-O";
          candidates = castles.filter((move) => move.san === san);
        }
      } else {
        // The origin, if the piece can legally get to the square that was named. Only
        // a legal route counts, so a spoken square that is now blocked is refused here
        // rather than being sent to the server to refuse on our behalf.
        candidates = legal
          .filter((move) => move.to === intent.to && move.piece === intent.piece)
          .filter((move) => intent.from === null || move.from === intent.from);
      }

      console.info("[ChessRoom] voice move", {
        intent,
        candidates: candidates.map((move) => `${move.from}-${move.to}`),
      });

      if (candidates.length === 0) {
        setError("حرکت گفته‌شده در این وضعیت ممکن نیست.");
        return;
      }

      // One route per origin-destination pair: a promotion is four moves on the
      // board and one question on screen, so it must not read as four pieces.
      const routes = new Map<string, Move[]>();
      for (const move of candidates) {
        const key = `${move.from}${move.to}`;
        routes.set(key, [...(routes.get(key) ?? []), move]);
      }

      // More than one piece can make this move. Rather than silently taking the
      // first, ask on the board: the pieces are lettered and the letter is what the
      // answer is said back as. The phrase is kept with the question so the answer
      // can be learned from: comparing the squares it said with the piece that was
      // finally meant is what teaches the style memory the player's order.
      if (routes.size > 1 && !("castle" in intent)) {
        setVoiceChoice(
          [...routes.values()].map((route, index) => ({
            label: String.fromCharCode(97 + index),
            move: route[0],
            route,
            phrase,
          })),
        );
        return;
      }

      setVoiceChoice(null);
      const chosen = candidates[0];
      const route = routes.get(`${chosen.from}${chosen.to}`) ?? [chosen];
      rememberVoicePhrase(phrase, { from: chosen.from, to: chosen.to });
      await playVoiceMove(chosen, route);
    },
    [
      snapshot,
      session,
      reconstructedChess,
      premoveChess,
      pendingPromotion,
      pendingPremove,
      reviewMoveIndex,
      playVoiceMove,
    ],
  );

  /** The player answered the board's question with one of its letters. */
  const handleVoiceChoice = useCallback(
    (label: string) => {
      const choice = voiceChoice?.find((entry) => entry.label === label);
      if (!choice) return;
      setVoiceChoice(null);
      rememberVoicePhrase(choice.phrase, {
        from: choice.move.from,
        to: choice.move.to,
      });
      void playVoiceMove(choice.move, choice.route);
    },
    [voiceChoice, playVoiceMove],
  );

  /**
   * The board's click, with the spoken question in front of it.
   *
   * While the letters are up, clicking one of the lettered pieces is an answer,
   * exactly like saying the letter. Any other click puts the question away and does
   * what it would have done anyway, so the player is never trapped in it.
   */
  const handleBoardSquareClick = (square: Square) => {
    if (voiceChoice) {
      const picked = voiceChoice.find((choice) => choice.move.from === square);
      if (picked) {
        handleVoiceChoice(picked.label);
        return;
      }
      setVoiceChoice(null);
    }
    void handleSquareClick(square);
  };

  // A new position makes the old question stale: the pieces it lettered may no
  // longer be there, or may no longer be able to reach the square.
  const voicePositionKey = hydratedSnapshot
    ? `${hydratedSnapshot.roomId}:${hydratedSnapshot.moves.length}`
    : "";
  useEffect(() => {
    setVoiceChoice(null);
  }, [voicePositionKey]);

  const handlePromotionChoice = async (promotion: PromotionPiece) => {
    if (pendingPremove) {
      console.info("[ChessRoom] queueing premoving premove", {
        ...pendingPremove,
        promotion,
      });
      const next = enqueuePremove({
        from: pendingPremove.from,
        to: pendingPremove.to,
        piece: "p",
        promotion,
      });
      if (next === null) {
        showAppToast("شما به سقف پری‌موو رسیدید.", "error");
      } else {
        setPremoves(next);
      }
      setPendingPremove(null);
      return;
    }
    if (!pendingPromotion) return;
    await submitMove({
      from: pendingPromotion.from,
      to: pendingPromotion.to,
      promotion,
    });
  };

  const handlePremoveContextMenu = useCallback(
    (square: Square) => {
      if (reviewMoveIndex !== null) return;
      // Only a square that the chain actually passes through cancels anything. A
      // right click on empty board is left to do nothing at all rather than being
      // turned into a way to dismiss the browser's own menu: the gesture is a
      // shortcut, not a mode.
      //
      // Truncates rather than removing one entry, because the moves are a plan in
      // order and a square halfway along it cannot be lifted out without also lifting
      // everything queued behind it — those were chosen from the position this square
      // was part of.
      let cut = -1;
      for (let index = premoves.length - 1; index >= 0; index -= 1) {
        const premove = premoves[index];
        if (premove.from === square || premove.to === square) {
          cut = index;
          break;
        }
      }
      if (cut === -1) return;
      console.info("[ChessRoom] cancelling the queued plan from a square", {
        square,
        cancelled: premoves.slice(cut),
      });
      setPremoves((current) => current.slice(0, cut));
    },
    [premoves, reviewMoveIndex],
  );

  /** Empties the whole queue, for a player who would rather start again than trim it. */
  const clearPremoves = useCallback(() => setPremoves([]), []);

  /** Resigns. Answers true when the game was actually given up, so the leave
   *  guard below can withhold the navigation it promised when the resign itself
   *  failed — leaving then would be a walk-out rather than the forfeit it claims. */
  const handleResign = async (): Promise<boolean> => {
    if (!snapshot || !session) return false;
    if (!session.color) return false;
    setIsSubmitting(true);
    setError(null);
    try {
      const response = await resign({
        roomId: snapshot.roomId,
        token: session.token,
      });
      commitServerSnapshot(response.snapshot);
      // The player made this ending on purpose; returning them to it later
      // would only show them what they just did.
      markRoomResultSeen(snapshot.roomId);
      return true;
    } catch (cause) {
      reportError(cause, "تسلیم ثبت نشد.");
      return false;
    } finally {
      setIsSubmitting(false);
    }
  };

  /**
   * Leaves the queue when the reader closes the panel.
   *
   * Dismissing the dialog used to only hide it: the room went on waiting and the
   * player stayed in it, so the search would later seat them in a game whose panel
   * had been closed a minute earlier. Closing is a decision about the wait, so it
   * ends the wait the same way the retry restarts it.
   */
  /**
   * Takes the seat back when the server says this browser no longer holds it.
   *
   * The seat is released for reasons that have nothing to do with the account: the
   * queue gave up, a room was handed back, another tab opened the same room, or the
   * token this browser was holding was for a room that has since been replaced. None
   * of those is a reason to sign anybody out, and none of them is fixed by signing
   * back in — they are all fixed by taking the seat again, which is the same call
   * the page already makes when it arrives at a room with no stored session.
   *
   * One attempt in flight at a time, because a dead seat fails every action the
   * reader can take at once and a page that fires five joins for one seat makes
   * the queue work harder for no reason.
   */
  const recoverSeat = useCallback(
    async (reason: "session" | "room-gone" = "session") => {
      // Refs, not the captured render values: this runs from the live channel's
      // error handler, which was created on the first render and never rebuilt.
      const currentSnapshot = snapshotRef.current;
      const roomId = currentSnapshot?.roomId;
      if (!roomId || recoveringSeatRef.current) return;
      if (leftQueueRef.current === roomId) return;
      recoveringSeatRef.current = true;
      try {
        // The seat may have moved to a room this page was never told about, so
        // the token is asked where it lives before the room is given up on.
        const currentSession = sessionRef.current;
        if (currentSession) {
          if (await followSeat(reason === "room-gone" ? 3 : 1)) return;
          // A rematch moves the session row, so the old room answers 401.
          // Follow the pointer too; a finished room with no pointer still owes
          // nobody a seat.
          if (await followRematch(roomId, currentSession)) return;
        }
        // A finished game owes nobody a seat, so there is nothing to take back:
        // the room on screen is a record now, and a reader reviewing it — or
        // starting their next game of their own accord some minutes later —
        // must not be pushed out of it by a banner. joinRoom on a finished room
        // is refused regardless, so attempting it can only end in that banner.
        if (
          currentSnapshot?.status === "checkmate" ||
          currentSnapshot?.status === "draw" ||
          currentSnapshot?.status === "timeout"
        ) {
          return;
        }
        // A seat that is merely invalid is cleared; a room that is gone keeps
        // the token, because a match can still land the seat there a moment
        // later and this token would be the only way back to it.
        if (reason === "session") {
          reportAutoRecovery("lost-seat", {
            roomId,
            detail: { status: currentSnapshot?.status },
          });
          clearStoredSession(roomId);
        }
        const response = await joinRoom({
          roomId,
          name: resolveAutoPlayerName(),
          ratingKey: ratingKeyRef.current,
        });
        persistSession(roomId, response.session);
        enterGame(response.snapshot, response.session);
        setError(null);
      } catch {
        // Could not take it either: the room is full, closed, or gone.
        if (reason === "room-gone" && currentSnapshot?.status === "waiting") {
          // A dead waiting room is not a dead end: the search can be rebuilt on
          // the same clock without showing a banner or asking for a press.
          reportAutoRecovery("stale-waiting-search", {
            roomId,
            detail: { source: "room-gone" },
          });
          setError(null);
          void startFreshSearchRef.current();
          return;
        }
        if (reason === "room-gone") {
          // An active game cannot be recreated: show the calm line while the
          // background check re-reads the room and rebuilds the page.
          setError(ROOM_GONE_MESSAGE);
          roomGoneRef.current = true;
          setIsWaitingPanelDismissed(true);
          return;
        }
        // The seat cannot be taken back, and a banner about it only asks the reader
        // to leave the page. A waiting search can start again right here on the same
        // clock instead.
        setError(null);
        if (currentSnapshot?.status === "waiting") {
          void startFreshSearchRef.current();
          return;
        }
        // A live game has no fresh search to fall back to without abandoning the
        // room it was in. Rebuild the page from its stored seat instead; the
        // background check keeps trying if the guard is still cooling down.
        requestAutoReload(roomId, "lost-seat");
      } finally {
        recoveringSeatRef.current = false;
      }
    },
    [
      enterGame,
      followRematch,
      followSeat,
      persistSession,
      resolveAutoPlayerName,
    ],
  );

  /**
   * A quiet second opinion on a room the page has already stopped trusting.
   *
   * The live subscription is the first reader. This runs only after the page has
   * flagged a state it cannot draw honestly — a search renewal that failed, or a
   * room proved gone. It re-reads the room itself, returns to the game if the room
   * came back, and otherwise asks for one guarded page rebuild. No button is ever
   * offered: the interval keeps running while the guard cools down, so a network
   * that returns a few seconds later still heals without a press.
   */
  useEffect(() => {
    const roomId = hydratedSnapshot?.roomId;
    const token = session?.token;
    if (!roomId || !token) return;
    if (error !== ROOM_GONE_MESSAGE && !autoRetryFailed) return;

    let cancelled = false;
    const check = async () => {
      try {
        const response = await fetchRoom(roomId, token);
        if (cancelled) return;
        if (
          response.snapshot.status !== "waiting" ||
          error === ROOM_GONE_MESSAGE
        ) {
          enterGame(response.snapshot, session);
          return;
        }
        requestAutoReload(roomId, "search-renewal-failed");
      } catch {
        if (cancelled) return;
        requestAutoReload(
          roomId,
          error === ROOM_GONE_MESSAGE
            ? "room-gone"
            : "search-renewal-failed",
        );
      }
    };

    const first = window.setTimeout(check, 1_200);
    const interval = window.setInterval(check, 5_000);
    return () => {
      cancelled = true;
      window.clearTimeout(first);
      window.clearInterval(interval);
    };
  }, [autoRetryFailed, enterGame, error, hydratedSnapshot?.roomId, session]);

  /**
   * The single door every failure comes through.
   *
   * A lost seat is repaired here rather than announced, so the reader sees one
   * short pause instead of a red line they can do nothing about. Anything else is
   * shown as it was.
   */
  const reportError = useCallback(
    (cause: unknown, fallback: string) => {
      if (isSeatGone(cause)) {
        void recoverSeat();
        return;
      }
      const api = cause as { code?: unknown; status?: unknown };
      reportClientEvent({
        kind: "frustration",
        name: "room-action-failed",
        message: fallback,
        roomId: snapshotRef.current?.roomId,
        detail: {
          action: fallback,
          code: typeof api?.code === "string" ? api.code : undefined,
          status: typeof api?.status === "number" ? api.status : undefined,
        },
      });
      setError(describeError(cause, fallback));
    },
    [recoverSeat],
  );

  /**
   * Opens a fresh room on the clock and placement of the one on screen.
   *
   * Used when the current room or seat cannot be recovered: the old id is dead or
   * refused, so offering it back is refused too. The page stays where it is and
   * the new search takes over the same tab.
   */
  const startFreshSearch = useCallback(async () => {
    if (startingFreshSearchRef.current) return;
    startingFreshSearchRef.current = true;
    const currentSnapshot = snapshotRef.current ?? snapshot;
    const currentSession = sessionRef.current ?? session;
    const deadRoomId = currentSnapshot?.roomId;
    const clock = currentSnapshot
      ? rematchClock(currentSnapshot)
      : { timeControlMinutes: 10, incrementSeconds: 2 };
    const placement = currentSnapshot
      ? rematchPlacement(currentSnapshot)
      : { quickMatch: true };
    setError(null);
    setAutoRetryFailed(false);
    setIsWaitingPanelDismissed(false);
    try {
      if (deadRoomId) clearPersistedSession(deadRoomId);
      disconnectEvents();
      const response = await createRoom({
        name: currentSession?.name ?? resolveAutoPlayerName(),
        ...clock,
        ...placement,
        ratingKey: ratingKeyRef.current,
        excludeRoomId: deadRoomId,
      });
      window.history.replaceState(
        {},
        "",
        `/online?room=${response.snapshot.roomId}`,
      );
      enterGame(response.snapshot, response.session);
    } catch (cause) {
      reportError(cause, "جستجوی تازه شروع نشد.");
    } finally {
      startingFreshSearchRef.current = false;
    }
  }, [
    clearPersistedSession,
    disconnectEvents,
    enterGame,
    reportError,
    resolveAutoPlayerName,
    snapshot,
    session,
  ]);

  startFreshSearchRef.current = startFreshSearch;

  /**
   * Withdraws this browser's waiting room, whatever kind it is.
   *
   * Used by the panel's own cancel (a queue ticket only) and by the leave guard,
   * which also covers a lobby advertisement. A private room shared with a friend
   * is never withdrawn here: its link is the invitation, and deleting the room
   * would make the link dead while the friend is still expected to follow it.
   *
   * Flagged before the cancel, not after: a poll that was already in flight when
   * the row was deleted comes back 404 at the same moment the cancel resolves,
   * and without the flag it would paint the room-gone banner over a queue this
   * browser just left on purpose. Cleared again on failure, because a failed
   * cancel usually means the room was matched in that instant — a game
   * recoverSeat has to stay able to take back.
   */
  const cancelWaitingRoom = useCallback(async () => {
    const current = snapshotRef.current;
    if (!current || current.status !== "waiting") return;
    leftQueueRef.current = current.roomId;
    try {
      await cancelLobbyRoom({
        roomId: current.roomId,
        ratingKey: ratingKeyRef.current,
      });
      // The seat is gone server-side; keeping it here would have the next refresh
      // read a token that can only ever come back 401, which is the error this
      // whole path exists to stop.
      clearPersistedSession(current.roomId);
      // The channel itself has to go too: cancelling deleted the row, so the first
      // thing the channel would otherwise do is start polling a room that no longer
      // exists — a 404 every three seconds and the red line above it.
      disconnectEvents();
    } catch (cause) {
      leftQueueRef.current = null;
      // The room may have been matched in the moment between the click and the
      // request. That is a game the reader is in, not an error to shout about.
      if (!isStaleWaitingRoom(cause)) {
        reportError(cause, "خروج از صف انجام نشد.");
      }
    }
  }, [disconnectEvents, reportError]);

  /**
   * Takes the read-only seat behind a spent invite link.
   *
   * Stored like any other seat and followed with a full load, so the room page
   * boots it through the same path: the session has no colour, the room shows
   * the board, and every action and the chat are refused for it.
   */
  const handleWatchInvite = async () => {
    if (!inviteNotice?.hostRoomId || inviteBusy) return;
    setInviteBusy(true);
    try {
      const result = await watchRoomInvite(inviteNotice.roomId);
      writeStoredSession({ roomId: result.roomId, session: result.session });
      window.location.assign(`/online?room=${result.roomId}`);
    } catch (cause) {
      reportError(cause, "تماشای بازی ممکن نشد.");
      setInviteBusy(false);
    }
  };

  const handleRetryMatch = async () => {
    if (
      !snapshot ||
      !session ||
      session.color !== "white" ||
      snapshot.status !== "waiting" ||
      // Once the room is known to be gone, retrying it is refused by the
      // server every time; the background check rebuilds the page instead.
      roomGoneRef.current ||
      // The automatic renewal and a manual press can both arrive; the second one
      // would abandon the first caller's brand-new room, so one request at a time.
      isRetryingMatch
    ) {
      return;
    }
    setIsRetryingMatch(true);
    setError(null);
    setAutoRetryFailed(false);
    // The panel is offered again for the new search. It is reset on the room
    // turning "waiting" from something else, but a retry goes from one waiting room
    // to another — so without this the reader who closed the panel gets nothing on
    // screen at all and no way to tell the search even restarted.
    setIsWaitingPanelDismissed(false);
    const roomAlreadyLeft = leftQueueRef.current === snapshot.roomId;
    leftQueueRef.current = null;
    try {
      const response = await createRoom({
        name: session.name,
        ...rematchClock(snapshot),
        ...rematchPlacement(snapshot),
        ratingKey,
        excludeRoomId: snapshot.roomId,
        // Hand this room back instead of leaving it in the queue: without this,
        // each retry used to leave another room of ours behind for us to be
        // matched into later, which is how a guest ended up playing itself.
        // Unless this reader already handed it back by closing the panel.
        abandonRoomId: roomAlreadyLeft ? undefined : snapshot.roomId,
      });
      window.history.replaceState(
        {},
        "",
        `/online?room=${response.snapshot.roomId}`,
      );
      enterGame(response.snapshot, response.session);
    } catch (cause) {
      // The room the caller offered to give up was no longer waiting, which means an
      // opponent had already been seated in it and this snapshot was out of date.
      // Re-reading is the whole recovery: the room it became is the one the player
      // is already entitled to see, and it needs no session of its own.
      if (isStaleWaitingRoom(cause)) {
        // The room is no longer waiting, which is either "an opponent took the
        // seat and this page is out of date" or "the room is gone and the seat
        // moved". The token answers which; when it holds no seat the old room
        // cannot be handed back or read again, so start a fresh search here.
        if (await followSeat()) return;
        reportAutoRecovery("stale-waiting-search", {
          roomId: snapshot.roomId,
          detail: { source: "retry-match" },
        });
        await startFreshSearch();
        return;
      }
      // The renewal could not run. There is no button to offer: the background
      // check re-reads the room, and if the server still has nothing better to say
      // it rebuilds the page from the same stored seat. The panel stays on its
      // calm "repairing" line in the meantime.
      setAutoRetryFailed(true);
      const api = cause as { code?: unknown; status?: unknown };
      reportClientEvent({
        kind: "frustration",
        name: "room-action-failed",
        message: "Could not retry matchmaking.",
        roomId: snapshot.roomId,
        detail: {
          action: "retry-match",
          code: typeof api?.code === "string" ? api.code : undefined,
          status: typeof api?.status === "number" ? api.status : undefined,
        },
      });
    } finally {
      setIsRetryingMatch(false);
    }
  };

  /**
   * Seats the Maia bot instead of waiting any longer for a stranger.
   *
   * Offered to somebody whose search has run out, so the bot is the way out of a queue
   * that is not going to resolve. The room it replaces is handed back rather than
   * dropped, for the same reason as a retry: leaving it queued would let this same
   * player be matched into their own abandoned room later.
   *
   * The clock settings of the room already being searched are kept, so switching to
   * the bot does not also silently change the time control they chose.
   */
  /**
   * The remembered strength, read after mount rather than during render: localStorage
   * does not exist while this component is server rendered, and reading it there would
   * make the first paint disagree with the next one.
   */
  useEffect(() => {
    setBotLevelId(readPreferredMaiaLevel());
  }, []);

  const handleSendChat = async (kind: "text" | "sticker", value: string) => {
    if (!snapshot || !session || !session.color || !value.trim()) {
      return;
    }
    setIsSendingChat(true);
    try {
      const response = await sendChatMessage({
        roomId: snapshot.roomId,
        token: session.token,
        kind,
        value: value.trim(),
      });
      commitServerSnapshot(response.snapshot);
    } catch (cause) {
      reportError(cause, "پیام ارسال نشد.");
    } finally {
      setIsSendingChat(false);
    }
  };

  const handleDrawOffer = async () => {
    if (!snapshot || !session) return;
    try {
      const response = await offerDraw({
        roomId: snapshot.roomId,
        token: session.token,
      });
      commitServerSnapshot(response.snapshot);
      // The offer lives in the room now, its prompt on the opponent's screen.
      // What happens next reaches this side through the room's own turns.
      showAppToast("درخواست برای حریف فرستاده شد.");
    } catch (cause) {
      if (cause instanceof ChessApiError && cause.code === "DRAW_OFFER_LIMIT") {
        // The server's count is the truth even if this browser's snapshot is a
        // breath behind it; the answer is said in the button's own words.
        showAppToast("نمیتوان بیشتر از سه درخواست فرستاد.");
        return;
      }
      reportError(cause, "درخواست مساوی ارسال نشد.");
    }
  };

  /**
   * The button is spent by refusals, not by sends: three خیر from the opponent
   * and the asking stops. After that the control answers clicks in place —
   * silently faded, but never mute — so a player who taps a spent button is told
   * why rather than shown a takeover that looks broken.
   */
  const drawOfferLocked =
    !!session?.color &&
    (snapshot?.drawDeclines?.[session.color] ?? 0) >= DRAW_OFFER_DECLINE_LIMIT;

  const handleAcceptDraw = async () => {
    if (!snapshot || !session) return;
    try {
      const response = await offerDraw({
        roomId: snapshot.roomId,
        token: session.token,
        accept: true,
      });
      commitServerSnapshot(response.snapshot);
    } catch (cause) {
      reportError(cause, "پذیرش مساوی ثبت نشد.");
    }
  };

  const handleDeclineDraw = async () => {
    const room = snapshotRef.current ?? snapshot;
    const token = session?.token;
    if (!room?.drawOffer || !token) return;
    // Taken off the screen before the round trip, so a خیر feels like an answer
    // rather than a wait. The copy is kept: if the write does not reach the
    // server, the offer is still standing there and this side has to say so
    // instead of leaving the opponent holding a prompt nobody answered.
    const optimisticallyDeclined: RoomSnapshot = {
      ...room,
      drawOffer: undefined,
    };
    snapshotRef.current = optimisticallyDeclined;
    setSnapshot(optimisticallyDeclined);
    try {
      // The خیر is sent to the server so the offer dies everywhere — the sender's
      // poll hears it as the offer going out, and any reload between agrees.
      const response = await declineDraw({ roomId: room.roomId, token });
      commitServerSnapshot(response.snapshot);
    } catch (cause) {
      // A newer snapshot arriving while the request was in flight is the server
      // talking, not a stale local guess: only the copy this call put up is ours
      // to put back.
      if (snapshotRef.current === optimisticallyDeclined) {
        snapshotRef.current = room;
        setSnapshot(room);
      }
      if (isSeatGone(cause)) {
        reportError(cause, "رد درخواست مساوی ثبت نشد.");
        return;
      }
      console.warn("[draw] decline did not reach the server", cause);
      showAppToast("رد درخواست مساوی به سرور نرسید. دوباره تلاش کنید.", "error");
    }
  };

  const handleArenaExit = () => {
    const context =
      arenaContext ??
      (snapshotRef.current?.roomId
        ? readArenaRoomContext(snapshotRef.current.roomId)
        : null);
    const target = context?.arenaId
      ? `/arena?arenaId=${encodeURIComponent(context.arenaId)}`
      : "/arena";
    window.location.assign(target);
  };

  const handleArenaNext = async () => {
    if (!session?.color || arenaNextPending) return;
    const context =
      arenaContext ??
      (snapshotRef.current?.roomId
        ? readArenaRoomContext(snapshotRef.current.roomId)
        : null);
    if (!context) return;
    setArenaNextPending(true);
    setError(null);
    try {
      const response = await joinArenaQueue(context.arenaId);
      const handoff = response.room;
      if (handoff) {
        writeStoredSession({ roomId: handoff.roomId, session: handoff.session });
        writeArenaRoomContext({
          arenaId: handoff.arenaId,
          matchId: handoff.matchId,
          arenaTitle: handoff.arenaTitle,
          roomId: handoff.roomId,
        });
        window.location.assign(
          `/online?room=${encodeURIComponent(handoff.roomId)}`,
        );
        return;
      }
      const match = response.state.myMatch;
      if (match?.roomId && match.color === "black") {
        try {
          const claimed = await claimArenaRoom(match.matchId);
          writeStoredSession({
            roomId: claimed.roomId,
            session: claimed.session,
          });
          writeArenaRoomContext({
            arenaId: claimed.arenaId,
            matchId: match.matchId,
            arenaTitle: claimed.arenaTitle,
            roomId: claimed.roomId,
          });
          window.location.assign(
            `/online?room=${encodeURIComponent(claimed.roomId)}`,
          );
          return;
        } catch {
          // The arena page shows the waiting state and retries the claim.
        }
      }
      window.location.assign(
        `/arena?arenaId=${encodeURIComponent(context.arenaId)}`,
      );
    } catch (cause: unknown) {
      setArenaNextPending(false);
      showAppToast(
        cause instanceof ArenaClientError
          ? cause.message
          : 'ورود به صف بازی بعدی ممکن نشد.',
        "error",
      );
    }
  };

  const handleNewGame = async () => {
    if (!session || !snapshot || !session.color) return;
    setGameOverModalOpen(false);
    setError(null);
    try {
      const response = await createRoom({
        name: session.name,
        ...rematchClock(snapshot),
        ...rematchPlacement(snapshot),
        // The result of this game is filed under whatever identity the seat carried,
        // and a fresh room without the key would put a signed-in player's game back
        // under their browser's guest id — invisible on their public profile.
        ratingKey,
      });
      window.history.replaceState(
        {},
        "",
        `/online?room=${response.snapshot.roomId}`,
      );
      enterGame(response.snapshot, response.session);
    } catch (cause) {
      reportError(cause, "بازی تازه شروع نشد.");
    }
  };

  const handleRematchOffer = async () => {
    if (!snapshot || !session || !session.color) return;
    // One offer at a time: a standing, still answerable offer is already in the
    // room, and offering again here would re-stamp it and restart the opponent's
    // 15 second window — the prompt would never run out.
    if (ownRematchOffer) return;
    // A bot cannot answer a rematch offer, so the button starts a fresh game against
    // the same rung instead of leaving an offer nobody will accept. The strength is
    // read from the seat, which is how a reload keeps the opponent it was played.
    if (isBotGame) {
      const botSeat = snapshot.players.white?.isBot
        ? snapshot.players.white
        : snapshot.players.black?.isBot
          ? snapshot.players.black
          : null;
      const tier = getBotTierByRating(
        botSeat?.botRating ?? DEFAULT_MAIA_RATING,
      );
      setGameOverModalOpen(false);
      setError(null);
      try {
        const response = await createRoom({
          name: session.name,
          timeControlMinutes: BOT_TIME_CONTROL_MINUTES,
          incrementSeconds: BOT_TIME_CONTROL_INCREMENT_SECONDS,
          botLevelId: tier.id,
          ratingKey: null,
        });
        window.history.replaceState(
          {},
          "",
          `/online?room=${response.snapshot.roomId}`,
        );
        enterGame(response.snapshot, response.session);
      } catch (cause) {
        reportError(cause, "بازی تازه با ربات شروع نشد.");
      }
      return;
    }
    setRematchError(null);
    try {
      const response = await offerRematch({
        roomId: snapshot.roomId,
        token: session.token,
      });
      commitServerSnapshot(response.snapshot);
      setRematchOfferOpen(true);
    } catch (cause) {
      if (cause instanceof ChessApiError && cause.code === "OPPONENT_LEFT") {
        // The other seat is empty: the offer cannot be asked twice, so the
        // button goes out of the way and what happened is said once, plainly.
        setOpponentLeftRoom(true);
        setRematchError(null);
        showAppToast("حریف شما از اتاق بازی خارج شده است.", "error");
        return;
      }
      const msg = describeError(cause, "درخواست بازی مجدد ارسال نشد.");
      setRematchError(msg);
      // The room state refuses in words the button's look cannot, so the
      // player knows exactly which part of the offer is not theirs.
      showAppToast(msg);
    }
  };

  const handleAcceptRematch = async () => {
    if (!snapshot || !session) return;
    try {
      const response = await acceptRematch({
        roomId: snapshot.roomId,
        token: session.token,
      });
      window.history.replaceState(
        {},
        "",
        `/online?room=${response.snapshot.roomId}`,
      );
      enterGame(response.snapshot, response.session);
      setRematchReceived(null);
    } catch (cause) {
      reportError(cause, "پذیرش بازی مجدد ثبت نشد.");
    }
  };

  const handleDeclineRematch = async () => {
    const room = snapshotRef.current ?? snapshot;
    const token = session?.token;
    if (!room || !token) return;
    const previousReceived = rematchReceived;
    setRematchReceived(null);
    try {
      // The decline is sent to the server so the offer dies everywhere — the
      // offered side, the offerer's poll, and any reload between.
      const response = await declineRematch({ roomId: room.roomId, token });
      commitServerSnapshot(response.snapshot);
    } catch (cause) {
      // The same rule as a declined draw: restore only while the screen still
      // holds the copy this call removed. A newer snapshot has already said what
      // the room thinks.
      if (snapshotRef.current === room) {
        setRematchReceived(previousReceived);
      }
      if (isSeatGone(cause)) {
        reportError(cause, "رد درخواست بازی مجدد ثبت نشد.");
        return;
      }
      console.warn("[rematch] decline did not reach the server", cause);
      showAppToast("رد درخواست بازی مجدد به سرور نرسید. دوباره تلاش کنید.", "error");
    }
  };

  /**
   * This side's own standing offer, felt only while it is answerable.
   *
   * An offer past its window is the same as no offer: it asks nothing of the
   * opponent, and it must not keep this side's button locked either.
   */
  const ownRematchOffer =
    snapshot?.rematchOffer &&
    session &&
    snapshot.rematchOffer.fromPlayerId === session.playerId &&
    !isRematchOfferExpired(snapshot.rematchOffer)
      ? snapshot.rematchOffer
      : null;

  /**
   * Time between the offer's window quietly ending and the next poll noticing it.
   * The tick makes that transition happen at the window's edge, which is also
   * when the offer is withdrawn server-side and the button comes back.
   */
  useEffect(() => {
    if (!ownRematchOffer) return;
    const timer = window.setInterval(
      () => setRematchSelfTick((previous) => previous + 1),
      250,
    );
    return () => window.clearInterval(timer);
  }, [ownRematchOffer]);

  const ownRematchOfferLiveRef = useRef(false);
  useEffect(() => {
    if (ownRematchOffer) {
      if (!ownRematchOfferLiveRef.current) {
        selfWithdrewRematchRef.current = false;
        ownOfferRoomRef.current = snapshot?.roomId ?? null;
      }
      ownRematchOfferLiveRef.current = true;
      return;
    }
    if (!ownRematchOfferLiveRef.current) return;
    ownRematchOfferLiveRef.current = false;
    setRematchOfferOpen(false);

    // The offer is still IN the room but no longer answerable: it expired. That
    // is nobody's خیر — it is taken back without a word, and the toast that
    // follows a real decline must not sound here.
    if (
      snapshot?.rematchOffer &&
      snapshot.roomId === ownOfferRoomRef.current &&
      snapshot.rematchOffer.fromPlayerId === session?.playerId
    ) {
      selfWithdrewRematchRef.current = true;
      if (session) {
        void withdrawRematch({ roomId: snapshot.roomId, token: session.token }).catch(() => {
          console.warn("[rematch] expired offer could not be withdrawn");
        });
      }
      return;
    }

    // We took it back ourselves (left the room, or the page closed): the room
    // reporting the offer gone says nothing about anyone else's answer.
    if (selfWithdrewRematchRef.current) return;
    if (
      snapshot?.status &&
      ["checkmate", "draw", "timeout"].includes(snapshot.status) &&
      snapshot.roomId === ownOfferRoomRef.current
    ) {
      showAppToast(
        "حریف درخواست بازی مجدد شما را رد کرد.",
        "error"
      );
    }
  }, [ownRematchOffer, snapshot?.status]);

  /**
   * The receiver's side of the offer going away without a خیر.
   *
   * The prompt is open, this player has not answered, and the room no longer
   * carries the offer: whoever it belonged to took it back — almost always
   * because they left the game. A prompt that had already gone stale when it
   * vanished was the expiry crossing instead, and it closes silently.
   */
  useEffect(() => {
    if (!rematchReceived) return;
    const shown = receivedRematchOfferRef.current;
    if (!shown || !snapshot || snapshot.roomId !== shown.roomId) return;
    const standing =
      snapshot.rematchOffer?.fromPlayerId === shown.fromPlayerId;
    if (standing) return;
    const expiredOnRecord =
      shown.createdAtMs !== null &&
      shown.createdAtMs + REMATCH_OFFER_TTL_MS <= Date.now();
    setRematchReceived(null);
    if (!expiredOnRecord) {
      showAppToast("حریف از اتاق بازی خارج شد.", "error");
    }
  }, [rematchReceived, snapshot]);

  /**
   * The prompt closes itself at the edge of its window. Nothing is sent to the
   * room on the way out and nothing is said: a reader who did not touch the
   * prompt has not answered it, and silence must never be recorded as خیر.
   */
  useEffect(() => {
    const expiresAtMs = rematchReceived?.expiresAtMs;
    if (!expiresAtMs) return;
    const tick = () =>
      setRematchMsLeft(Math.max(0, expiresAtMs - Date.now()));
    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [rematchReceived?.expiresAtMs]);

  useEffect(() => {
    if (rematchReceived && rematchMsLeft <= 0) {
      setRematchReceived(null);
    }
  }, [rematchReceived, rematchMsLeft]);

  /**
   * Leaving the room with an offer standing takes the offer with it.
   *
   * Whether the page is closed outright (pagehide) or navigated away from
   * within the app (unmount), the opponent must not be left facing a prompt
   * whose only honest answer would be silence. The withdraw is best effort: the
   * token may already have moved to a rematch room, in which case the old room
   * is not this player's to sweep and the refusal is ignored.
   */
  useEffect(() => {
    const takeOfferBack = (keepalive: boolean) => {
      const snap = snapshotRef.current;
      const currentSession = sessionRef.current;
      if (!snap || !currentSession) return;
      const offer = snap.rematchOffer;
      if (!offer || offer.fromPlayerId !== currentSession.playerId) return;
      if (isRematchOfferExpired(offer)) return;
      void withdrawRematch({ roomId: snap.roomId, token: currentSession.token }, keepalive).catch(() => {
        console.warn("[rematch] standing offer could not be withdrawn");
      });
    };
    const onPageHide = () => takeOfferBack(true);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      takeOfferBack(false);
    };
  }, []);

  /**
   * Walking away from a fast search, without guessing whether it was a reload.
   *
   * `pagehide` fires for a reload and for a navigation away alike, and the two
   * need opposite answers: a reload keeps the search, leaving ends it. So the
   * page only writes a note in sessionStorage (per tab, survives a reload),
   * and `RoomLeaveWatcher` decides on the next page: landing back on this room
   * clears it, any other page withdraws the room. A history back or forward is
   * a client-side navigation with no `pagehide` at all, so the same note is
   * written from `popstate`.
   *
   * Only a fast ticket or a fast lobby advertisement is noted. A correspondence
   * advertisement is meant to outlive the visit by days, and a private invite
   * is a link for a friend, so neither is withdrawn.
   */
  useEffect(() => {
    const noteLeaving = () => {
      const snap = snapshotRef.current;
      if (!snap || !isFastWaitingRoomSnapshot(snap)) return;
      markRoomLeave(snap.roomId, buildPlayerIdentity(ratingKeyRef.current));
    };
    const onPopState = () => {
      noteLeaving();
      // The watcher acts on a path change. A history step that stays on this
      // room (a hash, a trapped entry) is not a leave, so the note is dropped.
      const snap = snapshotRef.current;
      if (!snap) return;
      const here = window.location.pathname.startsWith("/online")
        ? new URLSearchParams(window.location.search).get("room")
        : null;
      if (here === snap.roomId) clearRoomLeave(snap.roomId);
    };
    window.addEventListener("pagehide", noteLeaving);
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("pagehide", noteLeaving);
      window.removeEventListener("popstate", onPopState);
    };
  }, []);

  /**
   * This side's own standing draw offer, felt only while the room is asking.
   */
  const ownDrawOfferStanding =
    snapshot?.status === "active" &&
    !!session &&
    snapshot.drawOffer?.fromPlayerId === session.playerId;

  /**
   * The sender's side of the draw offer dying.
   *
   * An offer of mine standing, reported gone from the same active room, is the
   * opponent's خیر — said with the button and delivered from the server, not
   * inferred from anything local. Two other ways the offer can vanish are not refusals:
   * this side moved a piece (which clears a standing offer with the move itself), and
   * the room finishing (where the result card is the answer, not a refusal).
   */
  useEffect(() => {
    if (ownDrawOfferStanding) {
      if (!ownDrawOfferLiveRef.current) {
        ownDrawOfferRoomRef.current = snapshot?.roomId ?? null;
        drawOfferSelfClearedRef.current = false;
      }
      ownDrawOfferLiveRef.current = true;
      return;
    }
    if (!ownDrawOfferLiveRef.current) return;
    ownDrawOfferLiveRef.current = false;
    if (!snapshot || snapshot.status !== "active") return;
    if (snapshot.roomId !== ownDrawOfferRoomRef.current) return;
    if (drawOfferSelfClearedRef.current) return;
    showAppToast("درخواست شما رد شد.", "error");
  }, [ownDrawOfferStanding, snapshot?.status]);

  const isWaitingForOpponent =
    hydratedSnapshot?.status === "waiting" && session?.color === "white";

  /**
   * The panel is offered again the next time the room is waiting.
   *
   * Without this it would stay dismissed for the rest of the session, which is right
   * while the same search runs and wrong once a game has been played and another one is
   * being set up: the person waiting then has not seen it yet.
   */
  useEffect(() => {
    if (!isWaitingForOpponent) {
      setIsWaitingPanelDismissed(false);
    }
  }, [isWaitingForOpponent]);

  /**
   * Escape closes it.
   *
   * Expected of anything drawn over the board, and the only way out for anyone on a
   * keyboard: the panel takes the pointer, so without this the board stays unreachable.
   */
  useEffect(() => {
    if (!isWaitingForOpponent || isWaitingPanelDismissed) return;
    const onKeyDown = (event: KeyboardEvent) => {
      // Escape minimizes like the panel's own close: the search keeps running
      // and the compact timeline beside the opponent's name shows it.
      if (event.key === "Escape") setIsWaitingPanelDismissed(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isWaitingForOpponent, isWaitingPanelDismissed]);

  /**
   * The bot opponent, when this game has one.
   *
   * Returned as the colour it plays rather than the player object, because the stored
   * seat is only `{id, name}` and carries no colour of its own.
   *
   * Declared here rather than beside the bot's turn effect, because a game against
   * the bot is played without a clock and without an opening countdown, and both of
   * those are decided further up this page.
   */
  const botColor = useMemo<PlayerColor | null>(() => {
    if (!hydratedSnapshot) return null;
    const { white, black } = hydratedSnapshot.players;
    if (white?.isBot) return "white";
    if (black?.isBot) return "black";
    return null;
  }, [hydratedSnapshot]);

  /**
   * A bot game is played with no time at all: no clocks on the seats and no opening
   * countdown that could end it. Both exist to stop a person stalling, and there is
   * nobody here to stall — the only way a bot game ends is on the board.
   *
   * Decided from the seats rather than from how the room was created, so it survives
   * a reload or a shared link into a bot game.
   */
  const isBotGame = botColor !== null;
  // A short agreed draw still says «بدون امتیاز», but the card keeps the reason
  // to itself: the player cannot act on it.
  const shortAgreedDrawUnrated =
    Boolean(session?.color) &&
    !isBotGame &&
    hydratedSnapshot !== null &&
    unratedReason({
      plies: hydratedSnapshot.moves.length,
      drawReason: hydratedSnapshot.drawReason,
      fen: hydratedSnapshot.fen,
    }) !== null;
  // The bot bar stays at the depth that keeps a phone responsive; a deeper review
  // searches whatever the bar did not cache. A human game has no visible bar, so its
  // hidden cache uses the plan depth the review will actually ask for.
  const liveEvalDepth = isBotGame ? Math.min(liveReviewDepth, 12) : liveReviewDepth;

  /**
   * Whether the bar has a right to exist for this reader.
   *
   * Only when this browser can run the engine, paid plan or not. The bar is the
   * browser engine's: a device that already told us it cannot help gets no bar
   * rather than a server-backed one, because a live bar asks the server after
   * every move and a bot game has no clock or rating that would justify that
   * load. The post-game review and the star check are the server's answers, and
   * each is a single pass.
   */
  const showLiveEval = isBotGame && browserEngineReady;

  /**
   * The reading the bar shows: the evaluation of the position the pieces are in.
   *
   * The index is the number of plies applied to the board — the reviewed move count
   * while stepping through history, the whole game while live. A live answer is used
   * only when its ply is exactly that index, so a request still answering for an older
   * position cannot leave its number over a newer one.
   */
  const displayedEvaluationCp = useMemo(() => {
    if (!showLiveEval || !hydratedSnapshot) return null;
    const index =
      reviewMoveIndex === null ? hydratedSnapshot.moves.length : reviewMoveIndex;
    if (
      reviewMoveIndex === null &&
      liveEval &&
      liveEval.roomId === hydratedSnapshot.roomId &&
      liveEval.ply === index
    ) {
      return liveEval.evaluationCp;
    }
    if (evalByPly[index] !== undefined) return evalByPly[index];
    // The engine answers one ply at a time, so the moment after a move is played
    // there is no reading for the position on the board yet. Returning null there
    // puts the bar back at its neutral midpoint, which is a verdict the engine never
    // gave and which then animates to the real one. Hold the last position's answer
    // instead: the bar moves once, from where it stood to what the new position is
    // worth, and a game whose analysis is a beat behind never looks like a draw.
    for (let ply = index - 1; ply >= 0; ply -= 1) {
      if (evalByPly[ply] !== undefined) return evalByPly[ply];
    }
    if (liveEval && liveEval.roomId === hydratedSnapshot.roomId && liveEval.ply < index) {
      return liveEval.evaluationCp;
    }
    return null;
  }, [showLiveEval, hydratedSnapshot, reviewMoveIndex, liveEval, evalByPly]);

  /** Plays out over days, so it is treated differently from a fast room. */
  const isCorrespondenceRoom = Boolean(
    hydratedSnapshot && isCorrespondenceTimeControlMs(hydratedSnapshot.timeControlMs),
  );

  /**
   * Who the leave guard is for: a seated player inside a real-time game that is
   * past its opening, where walking out is the forfeit itself.
   *
   * A bot game is left freely — it has no clock, it waits where it stands and the
   * ladder offers it back on return. A correspondence game goes on without the
   * reader for days by design; leaving it is not a decision about the game at
   * all. And inside the opening there is no game to forfeit yet: leaving aborts
   * it instead of asking (see guardLeaveDestination).
   */
  const leaveNeedsAnAnswer = Boolean(
    session?.color &&
      hydratedSnapshot &&
      hydratedSnapshot.status === "active" &&
      !isBotGame &&
      !isCorrespondenceRoom &&
      (hydratedSnapshot.moves?.length ?? 0) >= 2,
  );

  /**
   * Settles the open ask. The navigation itself is the rail's or the bar's to
   * make: the resolver is their promise, so "yes" sends them on their way to
   * wherever they had tapped for and "no" leaves the room exactly as it was.
   */
  const answerLeaveGuard = useCallback((allowed: boolean) => {
    const resolve = leaveGuardResolveRef.current;
    leaveGuardResolveRef.current = null;
    setLeaveGuardAsk(null);
    resolve?.(allowed);
  }, []);

  /**
   * The browser's own "leave this page?" prompt while a real game is running.
   *
   * It cannot say more than the browser allows, and it does not resign:
   * a refresh is not a forfeit, and an unload handler that did one would turn a
   * mis-aimed reload into a loss. What it does is make closing the tab a decision
   * rather than an accident; the clock settles what happens next. A waiting room
   * gets no prompt: a reload continues the search and leaving it is handled by
   * the note the watcher reads.
   */
  useEffect(() => {
    if (!leaveNeedsAnAnswer) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [leaveNeedsAnAnswer]);

  /**
   * A result that has been on screen counts as seen.
   *
   * The seat outlives the game, so `SeatReturn` would otherwise reopen a
   * finished room on every visit. Marked the moment the finished board is
   * shown, so only a result the player never saw pulls them back.
   */
  useEffect(() => {
    const snap = hydratedSnapshot;
    if (!snap) return;
    if (snap.status === "waiting" || snap.status === "active") return;
    markRoomResultSeen(snap.roomId);
  }, [hydratedSnapshot?.roomId, hydratedSnapshot?.status]);

  /**
   * The opening countdown, as chess.com shows it: once both players are seated
   * each side gets its own short window for its first move. White's window
   * closes when white moves and opens black's; black's closes when black
   * replies. A side that lets its window run out abandons the game rather than
   * losing it. It is not on the game clocks, because the game has not properly
   * begun until both sides have moved.
   *
   * Counted locally between polls and re-based on every snapshot, so the number
   * the player reads comes from the server's deadline rather than drifting with
   * however long the last request took.
   */
  const firstMoveState = hydratedSnapshot?.firstMove;
  const firstMoveSide =
    hydratedSnapshot?.turn === "black"
      ? firstMoveState?.black
      : firstMoveState?.white;
  const firstMoveFromServer =
    firstMoveSide?.msLeft ?? firstMoveState?.msLeft ?? null;
  const [firstMoveMsLeft, setFirstMoveMsLeft] = useState<number | null>(null);

  const firstMoveDeadline = useRef<number | null>(null);

  useEffect(() => {
    if (firstMoveFromServer === null) {
      firstMoveDeadline.current = null;
      setFirstMoveMsLeft(null);
      return;
    }
    firstMoveDeadline.current = Date.now() + firstMoveFromServer;
    setFirstMoveMsLeft(firstMoveFromServer);
  }, [
    firstMoveFromServer,
    hydratedSnapshot?.roomId,
    hydratedSnapshot?.turn,
    snapshot?.version,
  ]);

  useEffect(() => {
    if (firstMoveDeadline.current === null) return;
    const tick = () => {
      const deadline = firstMoveDeadline.current;
      if (deadline === null) return;
      setFirstMoveMsLeft(Math.max(0, deadline - Date.now()));
    };
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [firstMoveDeadline.current]);

  const firstMoveSecondsTotal =
    firstMoveSide?.seconds ?? hydratedSnapshot?.firstMove?.seconds ?? null;
  const showFirstMoveTimer =
    !isBotGame &&
    firstMoveMsLeft !== null &&
    firstMoveMsLeft > 0 &&
    firstMoveSecondsTotal !== null &&
    hydratedSnapshot?.status === "active" &&
    (firstMoveSide?.aborted ?? hydratedSnapshot?.firstMove?.aborted) !== true;

  /**
   * True while the opening is still under way.
   *
   * The banner follows the side to move, and the game has not really begun
   * until both sides have played: ply 1 is white and ply 2 is black. So either
   * player can still abandon the opening after white moves, before black replies.
   *
   * False in a bot game, which has no opening window to abandon — the resign
   * control in the side panel is how a player leaves one.
   */
  const canAbandonOpening =
    !isBotGame &&
    hydratedSnapshot?.status === "active" &&
    hydratedSnapshot.moves.length < 2;

  /**
   * Ends the game early instead of waiting out the opening countdown.
   *
   * Either player may do this, and only while the window is still running: once
   * somebody has moved, giving up is a resignation and goes through handleResign.
   */
  const handleAbortFirstMove = async () => {
    if (!snapshot || !session || !canAbandonOpening) return;
    setIsSubmitting(true);
    setError(null);
    try {
      const response = await abortFirstMove({
        roomId: snapshot.roomId,
        token: session.token,
      });
      commitServerSnapshot(response.snapshot);
      markRoomResultSeen(snapshot.roomId);
    } catch (cause) {
      reportError(cause, "لغو بازی انجام نشد.");
    } finally {
      setIsSubmitting(false);
    }
  };

  /** A fast search that leaving hands back (see isFastWaitingRoomSnapshot). */
  const leavingEndsFastSearch = Boolean(
    hydratedSnapshot && isFastWaitingRoomSnapshot(hydratedSnapshot),
  );

  /**
   * Asked before the rail or the tab bar navigates away.
   *
   * Inside a real game past its opening it opens the question below. The other
   * two cases need no question: leaving a fast search hands it back (the ticket
   * or advertisement is what is being left), and leaving a game still in its
   * opening aborts it - neither side has really played, so there is nothing to
   * forfeit and no winner to hand the clock to.
   */
  const guardLeaveDestination = useCallback(
    (target: NavigationGuardTarget): Promise<boolean> | boolean => {
      if (leaveNeedsAnAnswer) {
        // A second tap while one ask is still open replaces it — the latest tap
        // is the one the reader is looking at, and the first resolver is
        // answered no so its navigation never half-fires later.
        leaveGuardResolveRef.current?.(false);
        return new Promise<boolean>((resolve) => {
          leaveGuardResolveRef.current = resolve;
          setLeaveGuardAsk(target);
        });
      }
      if (leavingEndsFastSearch) {
        // Awaited so the room is gone before the next page can list it.
        return cancelWaitingRoom().then(() => true);
      }
      if (canAbandonOpening && !isCorrespondenceRoom && session?.color) {
        return handleAbortFirstMove().then(() => true);
      }
      return true;
    },
    [
      leaveNeedsAnAnswer,
      leavingEndsFastSearch,
      canAbandonOpening,
      isCorrespondenceRoom,
      session?.color,
      cancelWaitingRoom,
      handleAbortFirstMove,
    ],
  );

  /**
   * Browser Back is the one exit the rail does not see.
   *
   * A history entry of our own is kept on top of the room while the question
   * applies, so Back pops that entry instead of leaving: the router never
   * navigates until the question is answered. The popped entry is put back
   * before the ask, "ماندن" keeps the room where it is, and "خروج" resigns
   * first (the guard only resolves true once that landed) and then steps over
   * both entries.
   */
  const backSentinelRoomRef = useRef<string | null>(null);
  useEffect(() => {
    if (!leaveNeedsAnAnswer) return;
    const roomId = snapshotRef.current?.roomId ?? "";
    const arm = () => {
      window.history.pushState({ leaveGuard: true }, "", window.location.href);
    };
    // One entry per room, not one per effect run: StrictMode mounts effects
    // twice in development and a second entry would make the confirmed exit
    // land back in this room.
    if (backSentinelRoomRef.current !== roomId) {
      backSentinelRoomRef.current = roomId;
      arm();
    }
    const onPopState = () => {
      arm();
      void (async () => {
        const allowed = await guardLeaveDestination({
          id: "history-back",
          href: "/",
        });
        if (allowed) window.history.go(-2);
      })();
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [guardLeaveDestination, leaveNeedsAnAnswer]);

  /**
   * Bumped four times a second purely to re-render the seconds left on the ticket.
   *
   * The value itself is read from a ref during render rather than held here,
   * because it is a function of `Date.now()` and storing a derived number in state
   * is what let a stale copy outlive the room it belonged to.
   */
  const [, setSearchTick] = useState(0);
  /**
   * Which room the running countdown belongs to, when its ticket lapses, and how
   * long the window was to begin with.
   *
   * Set during render rather than in an effect below. The snapshot arrives
   * together with the session, so the panel's very first paint already has to know
   * whether this room is on a countdown or was never queued at all; an effect would
   * put one frame of the wrong panel on screen first.
   */
  const searchStateRef = useRef<{
    roomId: string | null;
    expiresAt: number | null;
    windowMs: number;
  }>({ roomId: null, expiresAt: null, windowMs: 0 });

  if (
    hydratedSnapshot &&
    searchStateRef.current.roomId !== hydratedSnapshot.roomId
  ) {
    // Only read once per room. Every later snapshot reports a smaller remainder of
    // the same absolute deadline, so re-basing on each of them would only add
    // drift; the countdown is set from the first one and left to run down.
    //
    // The window is whatever the server's ticket is: five minutes in production,
    // sixty seconds when the tests set MATCHMAKING_TICKET_SECONDS (see
    // playwright.config.ts). Never assume a minute here - the page renews the
    // ticket when this countdown ends, so a hardcoded window would renew against
    // a ticket that has not lapsed, or keep waiting past one that has.
    const remaining = hydratedSnapshot.matchmakingExpiresInMs ?? null;
    searchStateRef.current = {
      roomId: hydratedSnapshot.roomId,
      // Translated into a local instant exactly once. The server reported a
      // duration rather than a deadline, so nothing here compares two clocks, and
      // the countdown cannot reach zero before the queue stops honouring the
      // ticket — a fast browser clock would need to be wrong by the whole network
      // round trip, and the round trip is added to the window rather than removed.
      expiresAt: remaining === null ? null : Date.now() + remaining,
      // The full window as the server first reported it, kept so the progress bar
      // has a denominator that does not shrink along with the countdown.
      windowMs: remaining ?? 0,
    };
  }

  const searchSecondsLeft = !isWaitingForOpponent
    ? null
    : searchStateRef.current.expiresAt === null
      ? null
      : Math.max(
          0,
          Math.ceil((searchStateRef.current.expiresAt - Date.now()) / 1000),
        );

  // The mirrors the renewal timer reads, kept current the way the search state is:
  // written in render, read between renders.
  retryMatchRef.current = () => void handleRetryMatch();
  autoRetryFailedRef.current = autoRetryFailed;
  ratingKeyRef.current = ratingKey;

  useEffect(() => {
    if (!isWaitingForOpponent || searchStateRef.current.expiresAt === null)
      return;
    const interval = window.setInterval(() => {
      setSearchTick((previous) => previous + 1);
    }, 250);
    return () => window.clearInterval(interval);
  }, [isWaitingForOpponent, hydratedSnapshot?.roomId]);

  /**
   * The ticket has lapsed: this room is out of the queue until the player does
   * something about it.
   *
   * Distinct from having no ticket at all, which is a room that was never queued —
   * a challenge sent to a named friend — and has nothing to run down.
   */
  const isOpponentSearchOver = searchSecondsLeft === 0;
  /**
   * True for both of those, i.e. whenever there is no countdown left to watch.
   *
   * The panel offers the same three ways out either way, and only the wording
   * differs, so the branch is about which message to lead with rather than about
   * which controls to draw.
   */
  const isWaitingOnOpponentTimeout =
    searchSecondsLeft === null || isOpponentSearchOver;

  /**
   * Asks the server whether an opponent really is still missing before saying so.
   *
   * The countdown above is a timer, not a query. When it reaches zero the panel
   * switches to "no opponent found" and offers retry, share and play-with-bot, and
   * that switch is the first moment the client makes a claim it has not verified:
   * until then a stale snapshot is harmless, because a searching player has no
   * reason to look closely at the wording.
   *
   * So the one thing the panel must never be is a live game wearing a search
   * message. An opponent who claimed the seat a moment before the timer ran out
   * would otherwise find their game hidden behind this panel, with the countdown
   * sitting at zero and nothing on screen moving it. Asking the server here closes
   * that window on the last moment it matters: if the room has already gone active
   * the poll replaces the snapshot, the panel unmounts, and the false claim is never
   * rendered.
   */
  useEffect(() => {
    if (!isOpponentSearchOver) return;
    unsubscribeRef.current?.refresh();
    // The lapse does not end the search; it ends one ticket. The refresh above gets
    // a moment to hand back a match the countdown just missed, and then the page
    // requeues on the player's behalf — the same call the retry button makes, so
    // the old room is handed back rather than left behind in the queue. Without
    // this, two people who opened the page minutes apart were both shown "no
    // opponent found" forever, each waiting for the other to press the button
    // during the same minute. The search stops when the reader closes the
    // panel — that is what closing means — and a renewal that failed leaves the
    // panel in its failed state rather than spinning on.
    const timer = window.setTimeout(() => {
      // A minimized panel is still a running search, so it is renewed too.
      if (autoRetryFailedRef.current || roomGoneRef.current) return;
      retryMatchRef.current();
    }, 1_500);
    return () => window.clearTimeout(timer);
  }, [isOpponentSearchOver]);

  /**
   * The minimized panel comes back when the ticket runs out.
   *
   * Closing it is a request to get it out of the way while the countdown runs,
   * not to stop watching: at zero the reader gets the panel again (with the
   * renewed search or the retry it offers). The `expiresAt` check keeps a room
   * that never had a ticket - a challenge sent to a friend - from opening it.
   */
  useEffect(() => {
    if (!isWaitingForOpponent || !isOpponentSearchOver) return;
    if (searchStateRef.current.expiresAt === null) return;
    setIsWaitingPanelDismissed(false);
  }, [isWaitingForOpponent, isOpponentSearchOver]);

  const isBoardDisabled =
    !hydratedSnapshot ||
    !session ||
    hydratedSnapshot.status !== "active" ||
    reviewMoveIndex !== null;

  /**
   * Both seats' ratings, kept from before the game started.
   *
   * A rating only moves when a rated game finishes, so the change for the game just
   * played is simply `current - recordedAtStart`. That is why there is no endpoint
   * returning a delta: deriving it here keeps the database from having to remember
   * the pre-game numbers.
   */
  const [ratings, setRatings] = useState<{
    white: RatingSummary | null;
    black: RatingSummary | null;
  }>({ white: null, black: null });
  const ratingsAtStart = useRef<{
    white: RatingSummary | null;
    black: RatingSummary | null;
  }>({
    white: null,
    black: null,
  });
  const roomId = hydratedSnapshot?.roomId ?? "";
  const roomStatus = hydratedSnapshot?.status ?? null;
  /**
   * The queue does not outlive the game it was built for.
   *
   * Its entries were chosen against a position that no longer exists once the game is
   * over or the player has walked away from the board, and the next game starts from
   * somewhere else entirely — a queue carried across would fire a move the player
   * never meant for the new position. Keyed on the status rather than the snapshot
   * because the status is the only part of it that can change this.
   */
  useEffect(() => {
    if (roomStatus !== null && roomStatus !== "active") {
      setPremoves([]);
      // The question a promotion picker is asking dies with the game it was asked
      // in: a card saying how the game ended cannot stand under a dialog asking
      // which piece the player would like to move next.
      setPendingPremove(null);
      setPendingPromotion(null);
      // A finished snapshot opens its result card from wherever it came — a poll,
      // a move response, a resigned room — and not only after the premove queue has
      // had its say. The modal's own close button still dismisses it for this game:
      // the status does not change again, so this does not reopen it.
      if (roomStatus !== "waiting") setGameOverModalOpen(true);
    }
  }, [roomStatus]);
  /**
   * Reads the board out loud: the opponent's moves, and how the game ended.
   *
   * Two things in one effect because they share a reason. The room polls about once a
   * second and re-renders on every snapshot, so anything keyed on the last move would
   * say the same sentence about ten times; both are counted, and both are said once.
   *
   * The player's own moves are normally silent — being told your own moves back at you
   * is the one thing that would make this setting intolerable inside ten seconds. The
   * exception is the move that ends the game, which is read whether it was yours or
   * theirs: it is the single move a player who cannot see the board most needs to hear,
   * and after a checkmate there are no more moves to carry it.
   */
  useEffect(() => {
    if (!announceEnabled || !session?.color || !hydratedSnapshot) return;
    if (!isSpeechSynthesisSupported()) return;

    const moves = hydratedSnapshot.moves;
    const isFinished = hydratedSnapshot.status !== "active";

    // A rewind — reviewing a finished game, a rematch, a room that arrived with its
    // history already on it — is not something to announce. Only forward motion is.
    if (moves.length < announcedMoveCountRef.current) {
      announcedMoveCountRef.current = 0;
      announcedEndRef.current = null;
      return;
    }

    const lastIndex = moves.length - 1;
    const latest = moves[lastIndex];
    const moverColor: PlayerColor = lastIndex % 2 === 0 ? "white" : "black";
    const newMove =
      moves.length > announcedMoveCountRef.current && Boolean(latest);
    if (newMove) announcedMoveCountRef.current = moves.length;

    // The position after the move, which is the only way to know whether it was a
    // check or the end of the game. Replayed from the room's own list, so it agrees
    // with the board whatever the player is looking at.
    let endedByThisMove = false;
    let gaveCheck = false;
    if (newMove && latest) {
      const position = moves.slice(0, lastIndex + 1).reduce((fen, move) => {
        const board = new Chess(fen);
        try {
          board.move(move.san);
        } catch {
          // A line this room could not replay says nothing about check or mate, and
          // the move itself is still worth reading.
        }
        return board.fen();
      }, new Chess().fen());
      const state = kingState(position);
      // `kingState` only returns a king that is under attack, so a null state is the
      // ordinary case of an ordinary move and not a failure to find one.
      gaveCheck = state !== null;
      endedByThisMove = isFinished && Boolean(state?.checkmate);
    }

    if (
      newMove &&
      latest &&
      (moverColor !== session.color || endedByThisMove)
    ) {
      const sentence = describeMove(
        latest.piece,
        latest.to,
        announceLanguage,
        gaveCheck,
        endedByThisMove,
      );
      console.info("[ChessRoom] announcing move", { sentence });
      speak(sentence, speechTag(announceLanguage, "output"));
      return;
    }

    // How it ended, once, whatever ended it: a mate whose move was already read, a
    // resignation and a flag falling are all the same from the player's side.
    if (isFinished && announcedEndRef.current !== hydratedSnapshot.status) {
      announcedEndRef.current = hydratedSnapshot.status;
      const outcome = describeOutcome(
        hydratedSnapshot.status,
        hydratedSnapshot.winner,
        hydratedSnapshot.drawReason,
        session.color,
        announceLanguage,
      );
      if (outcome) {
        console.info("[ChessRoom] announcing outcome", { outcome });
        speak(outcome, speechTag(announceLanguage, "output"));
      }
    }
  }, [announceEnabled, session, hydratedSnapshot, announceLanguage]);

  /**
   * The board's own sounds: the moves, and how the game ended.
   *
   * Counted from the snapshot's move list rather than keyed on `lastMove`, for the same
   * reason the announcer is: the room re-renders about once a second whether or not
   * anything moved. A room entered with a game already on it is marked as heard rather
   * than replayed, so a reload does not fire the whole game's sounds at once.
   *
   * The latest move is the one that sounds. A single poll can carry two plies — the
   * player's move on the server and a bot's answer — and the player's own move has
   * already sounded optimistically; playing the fresh pair would say it twice.
   */
  useEffect(() => {
    if (!hydratedSnapshot || !session?.color) return;
    const moves = hydratedSnapshot.moves;
    const { status } = hydratedSnapshot;

    if (soundedRoomRef.current !== hydratedSnapshot.roomId) {
      soundedRoomRef.current = hydratedSnapshot.roomId;
      soundedMoveCountRef.current = moves.length;
      // A fresh room whose game is already active — the bot games are created that
      // way — starts here rather than on a waiting-to-active transition.
      if (status === "active" && moves.length === 0) {
        playSound("game-start");
      }
      return;
    }

    if (moves.length < soundedMoveCountRef.current) {
      // A rewind or a reset is not forward motion.
      soundedMoveCountRef.current = moves.length;
      return;
    }
    if (moves.length === soundedMoveCountRef.current) return;

    const latest = moves[moves.length - 1];
    soundedMoveCountRef.current = moves.length;
    if (latest) playMoveSound(latest.san);
  }, [hydratedSnapshot, session?.color]);

  /**
   * The start and the result, each once.
   *
   * A mate is left out on purpose: its sound belongs to the mating move and has already
   * played with it, and the result card arriving a moment later is the same event. A
   * resignation is the exception — it lands on the same `checkmate` status without a
   * move, so it is the only ending that needs its own sound.
   */
  useEffect(() => {
    if (!hydratedSnapshot || !session?.color) return;
    const { roomId, status } = hydratedSnapshot;
    const previous = soundedStatusRef.current;
    soundedStatusRef.current = { roomId, status };
    if (!previous || previous.roomId !== roomId || previous.status === status) {
      return;
    }

    if (status === "active") {
      if (previous.status === "waiting" || hydratedSnapshot.moves.length === 0) {
        playSound("game-start");
      }
      return;
    }
    if (previous.status !== "active") return;

    if (status === "draw") {
      // An aborted game is a game nobody played; a draw chime would call it a result.
      if (hydratedSnapshot.drawReason?.startsWith("aborted:")) return;
      playResultSound("drawn");
      return;
    }
    if (status === "timeout") {
      if (!hydratedSnapshot.winner) return;
      playResultSound(
        hydratedSnapshot.winner === session.color ? "won" : "lost",
      );
      return;
    }
    if (
      status === "checkmate" &&
      hydratedSnapshot.drawReason?.includes("resigned") &&
      hydratedSnapshot.winner
    ) {
      playResultSound(
        hydratedSnapshot.winner === session.color ? "won" : "lost",
      );
    }
  }, [hydratedSnapshot, session?.color]);

  /** An opponent's chat has its own voice; the player's own message does not ring. */
  useEffect(() => {
    if (!hydratedSnapshot || !session?.color) return;
    const messages = hydratedSnapshot.chatMessages;
    const seen = soundedChatRef.current;
    if (!seen || seen.roomId !== hydratedSnapshot.roomId) {
      soundedChatRef.current = {
        roomId: hydratedSnapshot.roomId,
        count: messages.length,
      };
      return;
    }
    if (messages.length <= seen.count) {
      soundedChatRef.current = {
        roomId: hydratedSnapshot.roomId,
        count: messages.length,
      };
      return;
    }
    const fresh = messages.slice(seen.count);
    soundedChatRef.current = {
      roomId: hydratedSnapshot.roomId,
      count: messages.length,
    };
    if (fresh.some((message) => message.senderColor !== session.color)) {
      playSound("chat");
    }
  }, [hydratedSnapshot, session?.color]);

  /**
   * A draw or rematch offer is a request, so it announces itself with the notification
   * rather than a board sound. Keyed on the room and the sender so a poll that repeats
   * the same standing offer stays quiet; the key clears when the offer goes away, which
   * is what lets a second offer from the same person ring again.
   */
  const incomingDrawOfferKey =
    hydratedSnapshot?.status === "active" &&
    hydratedSnapshot.drawOffer &&
    session?.color &&
    hydratedSnapshot.drawOffer.fromPlayerId !== session.playerId
      ? `${hydratedSnapshot.roomId}:${hydratedSnapshot.drawOffer.fromPlayerId}`
      : null;
  useEffect(() => {
    if (!incomingDrawOfferKey) {
      soundedDrawOfferRef.current = null;
      return;
    }
    if (soundedDrawOfferRef.current === incomingDrawOfferKey) return;
    soundedDrawOfferRef.current = incomingDrawOfferKey;
    playSound("notification");
  }, [incomingDrawOfferKey]);

  const incomingRematchKey = rematchReceived?.expiresAtMs ?? null;
  useEffect(() => {
    if (incomingRematchKey === null) {
      soundedRematchRef.current = null;
      return;
    }
    if (soundedRematchRef.current === incomingRematchKey) return;
    soundedRematchRef.current = incomingRematchKey;
    playSound("notification");
  }, [incomingRematchKey]);

  /**
   * One warning as the player's own clock enters its last half minute.
   *
   * A timer rather than an interval: the snapshot does not tick, so there is no render
   * to catch the crossing. The snapshot's own anchor and the browser's clock are the
   * same pair `LiveClock` counts with, and correspondence games are left out because a
   * half-minute warning on a clock measured in days is noise. Bot games have no clock at
   * all, so they are left out too.
   */
  useEffect(() => {
    if (!hydratedSnapshot || !session?.color) return;
    if (isBotGame || hydratedSnapshot.status !== "active") return;
    if (hydratedSnapshot.turn !== session.color) return;
    if (hydratedSnapshot.timeControlMs > 3_600_000) return;
    if (lowTimeAlertedRoomRef.current === hydratedSnapshot.roomId) return;

    const takenAt = hydratedSnapshot.clocksTakenAt;
    if (!takenAt) return;
    const remaining =
      session.color === "white"
        ? hydratedSnapshot.whiteTimeMs
        : hydratedSnapshot.blackTimeMs;
    const msLeft = remaining - Math.max(0, Date.now() - takenAt);
    const warnAtMs = 30_000;

    if (msLeft <= warnAtMs) {
      lowTimeAlertedRoomRef.current = hydratedSnapshot.roomId;
      playSound("low-time");
      return;
    }

    const delay = msLeft - warnAtMs;
    if (delay > 2_147_000_000) return;
    const timer = window.setTimeout(() => {
      lowTimeAlertedRoomRef.current = hydratedSnapshot.roomId;
      playSound("low-time");
    }, delay);
    return () => window.clearTimeout(timer);
  }, [hydratedSnapshot, session?.color, isBotGame]);

  /** A rematch starts a new game in the same room; the warning may be earned again. */
  useEffect(() => {
    if (
      hydratedSnapshot?.status === "waiting" ||
      (hydratedSnapshot?.status === "active" && hydratedSnapshot.moves.length === 0)
    ) {
      lowTimeAlertedRoomRef.current = null;
    }
  }, [hydratedSnapshot?.status, hydratedSnapshot?.moves.length]);

  /**
   * Loads the browser's engine before the first move needs it.
   *
   * The live cache asks the browser's worker about every move, and the first
   * question would otherwise pay for the 1.8MB download and compile while the
   * reader is looking at a bar with nothing in it. The engine is also what a
   * Stockfish-tier bot moves with, so this is work that game was going to need
   * anyway; a Maia game is the one that gains, because its moves never touch it.
   * A human game uses the same worker to fill the review cache, so it is warmed
   * for a player who is in the game; a spectator has no cache to fill and does not
   * pay for the download.
   */
  useEffect(() => {
    const status = hydratedSnapshot?.status;
    if (!status || status === "waiting") return;
    if (!isBotGame && !session?.color) return;
    if (isFreePlan && browserEngineUnavailable()) {
      setBrowserEngineReady(false);
      return;
    }
    let cancelled = false;
    void import("@/lib/chess/browser-engine")
      .then(({ preloadBrowserEngine }) => preloadBrowserEngine())
      .then((ready) => {
        if (!cancelled) setBrowserEngineReady(ready);
      })
      .catch(() => {
        // A device that cannot run the engine falls back to the server on the first
        // bot move, and a human game's review searches the gaps when it opens.
        // Nothing here is worth telling the reader about.
        if (!cancelled) setBrowserEngineReady(false);
      });
    return () => {
      cancelled = true;
    };
  }, [hydratedSnapshot?.status, isBotGame, isFreePlan, session?.color]);

  /**
   * The live evaluation of a game, one move at a time.
   *
   * A bot game draws the answer on the bar. A human game calls the same path only to
   * fill the browser's answer cache: the room keeps no eval for it, so nothing on the
   * board can show one before the game is over. The cache is what lets the analysis
   * page build the review from answers this browser already has instead of asking the
   * server for a second engine pass.
   *
   * The answer is built in this browser, from the engine it already runs for the
   * bot, and the positions it searches are kept for the review that opens after the
   * game. The worker serialises the searches, so a game that moves faster than the
   * engine falls behind rather than overlapping; the review searches whatever is
   * still missing when it opens. The server route is the fallback on a device that
   * cannot run the engine: a bot game gets the number back for the bar, and a human
   * game only fills the server's answer cache. It asks about the ply the room just
   * showed, not whichever ply is newest by the time the server reads: a reload can
   * miss older ones, but a bot reply must not turn the player's own move into an
   * ungraded one.
   */
  useEffect(() => {
    const room = hydratedSnapshot;
    const token = session?.token;
    if (!room || !token || room.status === "waiting" || room.moves.length === 0) {
      return;
    }
    // A human game's cache only matters to a player sitting in the game. A spectator
    // has no review to open, and running an engine in their browser is work nobody
    // asked for.
    if (!isBotGame && !session?.color) return;
    if (isBotGame && !showLiveEval) return;
    // The optimistic board already carries the player's move before the server has
    // written it. Asking now would grade a ply the database cannot answer for, so the
    // request waits for the round trip and then names the move it saw land.
    if (isMakingMove) return;

    const key = `${room.roomId}:${room.moves.length}`;
    if (liveEvalRequestRef.current === key) return;
    liveEvalRequestRef.current = key;
    const roomId = room.roomId;
    const requestedPly = room.moves.length;

    void (async () => {
      try {
        // The browser is asked first, because the engine is already on this device:
        // the answer arrives without a round trip, and the positions it searches are
        // kept for the review that opens after the game. A device that cannot run the
        // engine asks the server to fill the same cache: a bot game gets the number
        // back for the bar, and a human game gets only the cache, because showing the
        // engine's answer while the game is running would be an engine on the board.
        let body: LiveEval;
        try {
          const { getLiveEvalBrowser } = await import(
            "@/lib/chess/analysis/browser-live-eval"
          );
          body = await getLiveEvalBrowser(room, requestedPly, liveEvalDepth);
        } catch (browserError) {
          if (!isBotGame) {
            console.info(
              "[ChessRoom] browser live review unavailable; asking the server to precompute",
              browserError,
            );
            const response = await fetch(
              `/api/chess/rooms/${roomId}/live-review`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  token,
                  ply: requestedPly,
                  depth: liveReviewDepth,
                }),
              },
            );
            if (!response.ok) {
              console.warn("[ChessRoom] live review precompute refused", {
                roomId,
                status: response.status,
              });
              if (liveEvalRequestRef.current === key) {
                liveEvalRequestRef.current = null;
              }
            }
            return;
          }
          if (isFreePlan) {
            console.info(
              "[ChessRoom] browser live review unavailable; hiding the bot bar for the free plan",
              browserError,
            );
            markBrowserEngineUnavailable();
            setBrowserEngineReady(false);
            if (liveEvalRequestRef.current === key) {
              liveEvalRequestRef.current = null;
            }
            return;
          }
          console.info(
            "[ChessRoom] browser live review unavailable, asking the server",
            browserError,
          );
          const response = await fetch("/api/chess/bot-live-review", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ roomId, token, ply: requestedPly }),
          });
          if (!response.ok) {
            console.warn("[ChessRoom] bot live review refused", {
              roomId,
              status: response.status,
            });
            if (liveEvalRequestRef.current === key) {
              liveEvalRequestRef.current = null;
            }
            return;
          }
          body = (await response.json()) as LiveEval;
        }
        if (!isBotGame) return;
        // Both ends of the move are positions the board can be showing, so both are
        // kept: the move after this one reaches the same square the next request
        // asks about, and walking back one ply finds its eval from here.
        setEvalByPly((previous) => ({
          ...previous,
          [body.ply]: body.evaluationCp,
          [body.ply - 1]: body.evalBeforeCp,
        }));
        setLiveEval((previous) =>
          previous && previous.roomId === body.roomId && previous.ply > body.ply
            ? previous
            : body,
        );
      } catch (error) {
        console.warn("[ChessRoom] live review failed", error);
        if (liveEvalRequestRef.current === key) {
          liveEvalRequestRef.current = null;
        }
      }
    })();
  }, [
    hydratedSnapshot,
    isBotGame,
    isFreePlan,
    isMakingMove,
    liveEvalDepth,
    liveReviewDepth,
    session?.color,
    session?.token,
    showLiveEval,
  ]);

  const reviewRoomId = hydratedSnapshot?.roomId ?? null;
  const reviewMoveCount = hydratedSnapshot?.moves.length ?? 0;

  /**
   * The evaluation for the position a reader has stepped back to.
   *
   * The live effect above only ever asks about the newest ply, so a game opened
   * halfway through — or one stepped back further than the answers kept in memory —
   * has no reading for the position on the board. The bar belongs to the pieces, not
   * to the newest move: this asks for the ply being shown, or for the first move when
   * the board is on the starting position, whose "before" is that position.
   */
  useEffect(() => {
    if (!isBotGame || reviewMoveIndex === null || !reviewRoomId) return;
    if (!browserEngineReady) return;
    const room = hydratedSnapshot;
    const token = session?.token;
    if (!room || !token || reviewMoveCount === 0) return;
    if (evalByPly[reviewMoveIndex] !== undefined) return;
    const ply = Math.max(1, reviewMoveIndex);
    if (ply > reviewMoveCount) return;
    const key = `${reviewRoomId}:${ply}`;
    if (reviewEvalRequestRef.current === key) return;
    reviewEvalRequestRef.current = key;
    void (async () => {
      try {
        let body: LiveEval;
        try {
          const { getLiveEvalBrowser } = await import(
            "@/lib/chess/analysis/browser-live-eval"
          );
          body = await getLiveEvalBrowser(room, ply, liveEvalDepth);
        } catch (browserError) {
          if (isFreePlan) {
            console.info(
              "[ChessRoom] browser review unavailable for reviewed ply; leaving the free bar empty",
              browserError,
            );
            markBrowserEngineUnavailable();
            setBrowserEngineReady(false);
            return;
          }
          console.info(
            "[ChessRoom] browser review unavailable for reviewed ply, asking the server",
            browserError,
          );
          const response = await fetch("/api/chess/bot-live-review", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ roomId: reviewRoomId, token, ply }),
          });
          if (!response.ok) {
            console.warn("[ChessRoom] bot review refused for reviewed ply", {
              roomId: reviewRoomId,
              ply,
              status: response.status,
            });
            return;
          }
          body = (await response.json()) as LiveEval;
        }
        setEvalByPly((previous) => ({
          ...previous,
          [body.ply]: body.evaluationCp,
          [body.ply - 1]: body.evalBeforeCp,
        }));
      } catch (error) {
        console.warn("[ChessRoom] bot review failed for reviewed ply", error);
      } finally {
        if (reviewEvalRequestRef.current === key) {
          reviewEvalRequestRef.current = null;
        }
      }
    })();
  }, [
    isBotGame,
    isFreePlan,
    browserEngineReady,
    liveEvalDepth,
    reviewMoveIndex,
    reviewRoomId,
    reviewMoveCount,
    session?.token,
    evalByPly,
    hydratedSnapshot,
  ]);

  /**
   * The result of a won bot game.
   *
   * Opened from the finished room rather than from the star response, so the
   * congratulations do not wait on the engine review. The stars fill in when it
   * answers; the card is already on screen saying that is what it is doing.
   */
  useEffect(() => {
    const room = hydratedSnapshot;
    if (!room || !isBotGame) return;
    if (room.status === "active" || room.status === "waiting") return;
    if (room.drawReason?.startsWith("aborted:")) return;
    if (!botColor || !playerColor || playerColor === botColor) return;
    if (room.winner !== playerColor) return;
    if (botWinRoomRef.current === room.roomId) return;
    botWinRoomRef.current = room.roomId;
    setBotWinStars(null);
    setBotWinAccuracy(null);
    setBotWinStarStatus("pending");
    setBotWinOpen(true);
  }, [hydratedSnapshot, isBotGame, playerColor, botColor]);

  /**
   * The bot stars, asked for as soon as the game ends.
   *
   * The endpoint runs the same review the analysis page runs — one engine pass
   * over the finished game, cached once it lands — cuts the winning game's
   * accuracy into thirds and stores the stars for this browser. The network side is
   * fire and forget: a failure leaves a badge missing on the picker's next visit and
   * is reported on the win card, not as a second error over the board. Drawn or lost
   * bot games are sent too, so the server's own "not won" answer is the single
   * word the guarantee rests on rather than this room re-implementing it.
   */
  useEffect(() => {
    const room = hydratedSnapshot;
    if (!room || room.status === "active" || room.status === "waiting") return;
    if (room.drawReason?.startsWith("aborted:")) return;
    if (botStarsAwardedRef.current === room.roomId) return;

    // A bot sits at exactly one seat; a rematch against the person on the other
    // side is not a game stars were ever for.
    const botSeat = room.players.white?.isBot
      ? room.players.white
      : room.players.black?.isBot
        ? room.players.black
        : null;
    if (!botSeat?.isBot || !botSeat.botRating) return;
    botStarsAwardedRef.current = room.roomId;

    const humanWon =
      playerColor !== botColor && room.winner === playerColor;
    const settle = (
      status: BotWinStarStatus,
      stars?: number,
      accuracy?: number | null,
    ) => {
      if (!humanWon || botWinRoomRef.current !== room.roomId) return;
      if (stars !== undefined) setBotWinStars(stars);
      if (accuracy !== undefined) setBotWinAccuracy(accuracy);
      setBotWinStarStatus(status);
    };

    const clientId = buildPlayerIdentity(null);
    const token = session?.token ?? "";
    if (!clientId || !token) {
      settle("failed");
      return;
    }

    console.info("[ChessRoom] awarding bot stars", {
      roomId: room.roomId,
      botRating: botSeat.botRating,
    });
    void (async () => {
      try {
        const response = await fetch("/api/chess/bot-stars", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            roomId: room.roomId,
            token,
            clientId,
          }),
        });
        if (!response.ok) {
          console.warn("[ChessRoom] bot-stars award refused", {
            roomId: room.roomId,
            status: response.status,
          });
          settle("failed");
          return;
        }
        const body = (await response.json()) as {
          stars?: number | null;
          awarded?: number;
          accuracy?: number | null;
          pending?: boolean;
        };
        if (body.pending) {
          // The review was queued for the manager's machine (or the server's
          // fallback). The modal says it is being checked and that leaving is
          // fine; the stars are added to the ladder when it finishes.
          settle("pending");
          return;
        }
        console.info("[ChessRoom] bot-stars answered", {
          roomId: room.roomId,
          stars: body.stars,
          awardedOnThisGame: body.awarded,
        });
        const earned = body.awarded ?? body.stars ?? null;
        if (earned === null) {
          settle("failed");
          return;
        }
        settle("ready", earned, body.accuracy ?? null);
      } catch (error) {
        console.warn("[ChessRoom] bot-stars award failed", error);
        settle("failed");
      }
    })();
  }, [session, hydratedSnapshot, playerColor, botColor]);

  // Nothing should still be talking once the player has left the room or turned the
  // setting off. A voice that keeps going after the panel that started it was closed
  // is worse than one that never started.
  useEffect(() => {
    if (!announceEnabled) stopSpeaking();
    return () => {
      stopSpeaking();
    };
  }, [announceEnabled]);

  const isRoomFinished = Boolean(
    roomStatus && roomStatus !== "active" && roomStatus !== "waiting",
  );

  const loadRatings = useCallback(async (): Promise<{
    white: RatingSummary | null;
    black: RatingSummary | null;
  } | null> => {
    if (!roomId) return null;
    try {
      return await fetchRoomRatings(roomId);
    } catch {
      // Ratings are decorative: a failure must not disturb the board.
      return null;
    }
  }, [roomId]);

  // A new room starts the baseline over: the numbers recorded for the last game
  // are that game's, and subtracting them from this game's ratings invents a
  // change this game never made.
  useEffect(() => {
    ratingsAtStart.current = { white: null, black: null };
    setRatings({ white: null, black: null });
  }, [roomId]);

  // While the game runs, the numbers read here are the baseline.
  //
  // This has to keep polling rather than read once. A player who opens the room
  // does so before anyone is seated, so that single read came back with an empty
  // opponent seat and the number never appeared for the rest of the game. Only
  // fill a seat that is still unset, so a later poll cannot overwrite the
  // pre-game baseline with a value that already includes this game's result.
  useEffect(() => {
    if (isRoomFinished || !roomId) return;
    let cancelled = false;
    const read = async () => {
      const result = await loadRatings();
      if (cancelled || !result) return;
      if (ratingsAtStart.current.white === null && result.white !== null) {
        ratingsAtStart.current.white = result.white;
      }
      if (ratingsAtStart.current.black === null && result.black !== null) {
        ratingsAtStart.current.black = result.black;
      }
      setRatings(result);
    };
    void read();
    // Only here to pick up the opponent's seat once they arrive, so a slow retry is
    // enough. This endpoint costs a server request every time it is called and
    // returns the same number for the whole game — a rating only moves when a rated
    // game ends, which is what the effect below re-reads for. At three seconds this
    // was the second-largest source of traffic in a game, for a value that is
    // identical almost every time.
    const timer = window.setInterval(() => void read(), 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [roomId, isRoomFinished, loadRatings]);

  // Once the game is over the ratings have already moved, so re-read them: the
  // difference against the baseline is what the player earned.
  useEffect(() => {
    if (!isRoomFinished || !roomId) return;
    let cancelled = false;
    const read = async () => {
      const result = await loadRatings();
      if (!cancelled && result) setRatings(result);
    };
    void read();
    // The result is already written by the time the game is reported finished, so
    // the first read is the answer. The interval only guards against having read it
    // a moment too early, and it is set well above the point where that matters:
    // this screen is read by a human, not a machine.
    const timer = window.setInterval(() => void read(), 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [roomId, isRoomFinished, loadRatings]);

  const isGameOver =
    hydratedSnapshot &&
    hydratedSnapshot.status !== "active" &&
    hydratedSnapshot.status !== "waiting";
  const boardDisabledReason = (() => {
    if (!hydratedSnapshot) return "بازی در حال بارگذاری است.";
    if (!session) return "فعلاً امکان حرکت وجود ندارد.";
    if (hydratedSnapshot.status !== "active") {
      if (hydratedSnapshot.status === "waiting") {
        return session.color === "white"
          ? "در انتظار حریف؛ با ورود او بازی ادامه پیدا می‌کند."
          : "در انتظار حریف؛ بازی هنوز شروع نشده است.";
      }
      return null;
    }
    if (hydratedSnapshot.turn !== session.color) {
      return null;
    }
    return null;
  })();

  /**
   * Ratings as plain numbers, for the bot to be told who it is playing.
   *
   * The bot's strength comes from the snapshot, i.e. from the strength the room
   * was actually created with. It used to be a hardcoded 1500 here while the
   * chosen level was written into the opponent's display name, so every level
   * played at 1500 while claiming to be something else. Reading it from the seat
   * is what makes the number on the board the number the model is given, and it
   * survives a reload or a shared link.
   */
  const { botRating, playerRating, botTier } = useMemo(() => {
    if (!botColor || !session) {
      return {
        botRating: DEFAULT_MAIA_RATING,
        playerRating: 1500,
        botTier: DEFAULT_BOT_TIER,
      };
    }
    const own = session.color === "white" ? ratings.white : ratings.black;
    const opponentSeat =
      session.color === "white"
        ? hydratedSnapshot?.players.black
        : hydratedSnapshot?.players.white;
    const rating = opponentSeat?.botRating ?? DEFAULT_MAIA_RATING;
    return {
      // Only ever read off the bot seat. A game created before strengths were
      // stored has no rating on it, and falls back to the one value those games
      // were all played at.
      botRating: rating,
      // A bot game is unrated, so the human may well have no stored rating at all.
      playerRating: own?.rating ?? 1500,
      // The rating decides which engine plays, so it is resolved through the
      // ladder rather than assumed to be a Maia game. A room seated before the
      // ladder existed has no tier on it, and lands on the default rung, which is
      // Maia at the rating that room was actually played at.
      botTier: getBotTierByRating(rating),
    };
  }, [botColor, session, ratings, hydratedSnapshot]);

  botRatingRef.current = botRating;
  playerRatingRef.current = playerRating;
  botTierRef.current = botTier;

  /**
   * The name a seat is shown under.
   *
   * A bot seat shows its rung's label and nothing else — «نوآموز کلاس»، «محجوب».
   * The stored name leads with the marker, «ربات شطرنج — نوآموز کلاس»، which
   * the bot portrait at the end of the row has already said, and a badge said again;
   * the rung is the only part of it the player had not read.
   *
   * Taken from the rung rather than cut out of the stored name, so a game opened by
   * a link or a reload is named the same way the one the player just started is.
   * The stored name is left as it is: the analysis page shows it and identifies the
   * seat by its prefix.
   */
  const seatName = (color: PlayerColor, fallback: string): string => {
    if (!hydratedSnapshot) return fallback;
    if (botColor === color) return botTier.label;
    return hydratedSnapshot.players[color]?.name ?? fallback;
  };

  const seatProfileHref = (color: PlayerColor): string | null => {
    if (botColor === color) return null;
    return profileHrefForName(hydratedSnapshot?.players[color]?.name);
  };

  /**
   * The number in the brackets after a seat's name, or null when there is none.
   *
   * A bot's rating is not read off the ratings table, because a bot game is unrated and
   * has no row there at all — which is why the bot's name was the only thing on its tag
   * while the human player's read "Guest-9FCB5S (950)" on the other side of the same
   * board. The number the bot is actually playing at is on the seat, and it is the same
   * one that decides which rung of the ladder plays it, so that is what is shown: a tag
   * reading "افسانه‌ای (3800)" says the same thing about the opponent that "(950)" says
   * about the player, and both are honest about the board in front of them.
   */
  const seatRating = (color: PlayerColor): number | null => {
    if (botColor === color) return botRating;
    return color === "black"
      ? (ratings.black?.rating ?? null)
      : (ratings.white?.rating ?? null);
  };

  /**
   * How far each seat is ahead on material, signed from that seat's own side.
   *
   * Worked out once for the room rather than per bar, because the two numbers are two
   * halves of one subtraction: a bar that worked it out alone would have to read the
   * opponent's tally off the board again and could disagree with the other bar by a
   * promotion. Zero and below mean "not ahead", which is what keeps the figure on one
   * bar instead of both.
   */
  const materialLead = useMemo(() => {
    if (!hydratedSnapshot) return { white: 0, black: 0 }
    const points = materialByColour(
      hydratedSnapshot.fen,
      hydratedSnapshot.moves,
    )
    return {
      white: points.white - points.black,
      black: points.black - points.white,
    }
  }, [hydratedSnapshot])

  /**
   * Whether this room has a chat at all.
   *
   * A bot has nobody to talk to, so the panel, the toggle that opens it and the
   * last-message preview under it are all absent rather than empty: a chat that
   * says "هنوز پیامی ارسال نشده" is a conversation with nobody in it. A spectator
   * holds no seat, so the players' conversation is not theirs to see or join.
   */
  const hasChat = !isBotGame && Boolean(session?.color);

  /**
   * Asks for the bot's turn to be attempted again after a pause.
   *
   * The pause matters as much as the retry: the room polls about once a second, so
   * retrying on the next poll would turn one blip into a request per second for as
   * long as the server stayed unhappy. Long enough not to hammer, short enough that a
   * player watching a board nobody is answering sees it start answering again without
   * having to reload.
   *
   * Bumps a counter rather than touching the snapshot because the snapshot is exactly
   * what did not change: the room has been reporting this same position all along.
   */
  const scheduleBotRetry = useCallback(() => {
    if (botRetryTimerRef.current !== null) return;
    setBotRetrying(true);
    botRetryTimerRef.current = window.setTimeout(() => {
      botRetryTimerRef.current = null;
      setBotRetrying(false);
      setBotRetryTick((tick) => tick + 1);
    }, BOT_RETRY_DELAY_MS);
  }, []);

  const clearBotRetry = useCallback(() => {
    setBotRetrying(false);
    if (botRetryTimerRef.current === null) return;
    window.clearTimeout(botRetryTimerRef.current);
    botRetryTimerRef.current = null;
  }, []);

  // A retry that outlives the room would fire against a game that is gone.
  useEffect(() => clearBotRetry, [clearBotRetry]);

  /**
   * Plays the bot's turn.
   *
   * Maia runs in this browser rather than on a server, so this effect is the bot.
   *
   * The work is deliberately kept out of the effect's own lifetime. The room polls
   * about once a second, so an effect that awaited anything would be torn down and
   * restarted before it finished, and the bot would never move at all. Instead the
   * snapshot that owes a move is recorded once, and the turn is played by a promise
   * that lives independently of rendering. Only the "already handled this position"
   * bookkeeping lives in the effect, and that is a synchronous ref write.
   */
  useEffect(() => {
    if (!botColor || !session || !hydratedSnapshot) return;
    if (hydratedSnapshot.status !== "active") return;
    if (hydratedSnapshot.turn !== botColor) return;

    // The position itself is the key rather than the version number, so a poll that
    // reports no change cannot restart a turn and a reload cannot replay the bot's
    // last move.
    const turnKey = `${hydratedSnapshot.roomId}:${hydratedSnapshot.fen}`;
    if (botTurnKeyRef.current !== turnKey) {
      botTurnKeyRef.current = turnKey;
      // A move chosen for the position before this one belongs to that one, and a
      // retry waiting on it is waiting on something that no longer applies.
      botChosenMoveRef.current = null;
      clearBotRetry();
    }
    if (botAttemptInFlightRef.current) return;
    botAttemptInFlightRef.current = true;

    const roomId = hydratedSnapshot.roomId;
    const position = hydratedSnapshot.fen;
    const token = session.token;

    void (async () => {
      const tier = botTierRef.current;
      let chosen = botChosenMoveRef.current;
      if (!chosen) {
        // A beat of delay makes the opponent feel like it is thinking rather than
        // snapping back instantly, which also gives the board time to render the move
        // the player just made.
        await new Promise((resolve) => setTimeout(resolve, BOT_THINK_TIME_MS));
        try {
          let picked: string | null;
          if (tier.engine === "stockfish") {
            // Searched on the player's own device, in a worker, so the cost of a bot
            // game is the player's CPU and not the server's: this rung used to post only
            // the token and have the server search, which put one engine run on the
            // host for every bot move. The move is posted exactly as Maia's is, so the
            // server still validates it as untrusted input.
            //
            // A device that cannot run the engine — no wasm, a stalled download, a
            // worker that dies — asks the server instead, which keeps this rung playable
            // everywhere at the old cost.
            try {
              const [{ suggestEngineMoveBrowser }, { engineOptionsForRating }] =
                await Promise.all([
                  import("@/lib/chess/browser-engine"),
                  import("@/lib/chess/anti-cheat/engine-protocol"),
                ]);
              picked = await suggestEngineMoveBrowser(
                position,
                engineOptionsForRating(botRatingRef.current),
              );
            } catch (engineError: unknown) {
              // The browser is the first choice, but a device that cannot run it
              // must still meet the rung's real strength: ask the server for the
              // same search. The route shares the day's engine allowance, so the
              // fallback is bounded like every other server search.
              console.warn(
                "[bot] the in-browser engine is unavailable, asking the server",
                engineError,
              );
              try {
                await makeEngineBotMove({ roomId, token });
                return;
              } catch (serverError: unknown) {
                // Both engines failed. Never downgrade the rung to the scripted
                // opponent: that would play weaker than the level the page shows.
                // Retry the real search after a pause instead.
                console.warn("[bot] no engine answered, will retry", serverError);
                scheduleBotRetry();
                return;
              }
            }
          } else if (tier.engine === "scripted") {
            picked = chooseScriptedBotMove(position, scriptedProfileFor(tier.rating));
          } else {
            picked = await suggestMaiaMove({
              position,
              rating: botRatingRef.current,
              opponentRating: playerRatingRef.current,
            });
          }
          if (!picked) {
            // No move for this position, and nothing to retry: the board would have to
            // change before asking again could answer differently.
            return;
          }
          chosen = {
            key: turnKey,
            from: picked.slice(0, 2),
            to: picked.slice(2, 4),
            promotion: (picked.slice(4, 5) || undefined) as
              "q" | "r" | "b" | "n" | undefined,
          };
          botChosenMoveRef.current = chosen;
        } catch (error: unknown) {
          // The model failed to load or to produce anything. This is the failure that
          // used to end the game: the position was recorded as handled before the
          // attempt was made, so nothing ever asked again and the board just sat there
          // waiting for a bot that had already given up on it.
          console.warn("[bot] could not choose a move, will retry", error);
          scheduleBotRetry();
          return;
        }
      }

      try {
        await makeBotMove({
          roomId,
          token,
          from: chosen.from,
          to: chosen.to,
          promotion: chosen.promotion,
        });
        // Nothing left to post for this position, and nothing waiting. The position
        // changes underneath this anyway, which is what ends the turn.
        botChosenMoveRef.current = null;
        clearBotRetry();
      } catch (error: unknown) {
        if (error instanceof ChessApiError && error.status < 500) {
          // The server answered, and the answer was no. Posting this move again would
          // only be refused again, so the choice is dropped and the next attempt
          // thinks afresh rather than replaying something the rules will not allow.
          console.warn(
            "[bot] the server refused the move, choosing again",
            error,
          );
          botChosenMoveRef.current = null;
          scheduleBotRetry();
          return;
        }
        // The request never got an answer — a dropped connection, a server restarting,
        // the tab offline for a moment. The move was most likely never recorded, so
        // the same move is posted again after a pause instead of being lost.
        console.warn("[bot] could not play the bot turn, will retry", error);
        scheduleBotRetry();
      }
    })().finally(() => {
      botAttemptInFlightRef.current = false;
    });
  }, [
    botColor,
    session,
    hydratedSnapshot,
    botRetryTick,
    scheduleBotRetry,
    clearBotRetry,
  ]);

  const leaveGame = () => {
    disconnectEvents();
    if (hydratedSnapshot) clearPersistedSession(hydratedSnapshot.roomId);
    setSession(null);
    setSnapshot(null);
    window.location.assign("/");
  };

  if (!hydratedSnapshot || !session) {
    // Nothing is drawn while the room is being opened. The page the reader came from
    // is still on screen behind this, and it is already saying what is happening —
    // the tile they pressed is carrying a ring. A second spinner on a page of its own
    // would be the same news told twice, on a screen with nothing else on it.
    //
    // Only a failure is worth a screen of its own: there is no tile behind this to
    // go back to, and silence about why the game did not start is worse than a line.
    if (!error) return null;
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#1E1E1E] px-4 lg:bg-[#302e2c]">
        <div
          className="flex flex-wrap items-center justify-center gap-3 rounded-[4px] bg-[#262421] px-5 py-4 text-sm text-[#e6e3de] ring-1 ring-inset ring-[#3f3b38]"
          data-testid="room-boot-error"
        >
          <span>{error}</span>
          <span className="text-xs text-[#b9b5ae]">
            در حال تازه‌سازی خودکار…
          </span>
          <a
            href="/online"
            className="rounded-[4px] bg-[#2F6A66] px-3 py-1.5 text-sm font-semibold text-[#E8E2D4] transition hover:bg-[#3A7D78]"
          >
            برگشت به بازی‌ها
          </a>
        </div>
      </main>
    );
  }

  const opponentColor: PlayerColor =
    playerColor === "white" ? "black" : "white";

  /**
   * What the finished game did to one seat's rating, or null when it did nothing.
   *
   * The row's own deltas first: they are what the rating write actually recorded, and
   * they are there the moment the game is over. The ladder the page polls is the
   * fallback for the window before that write lands — a game finished a second ago may
   * still be showing the ratings from before it.
   */
  const seatRatingDelta = (seatColor: PlayerColor): number | null => {
    const room = hydratedSnapshot;
    const recorded =
      seatColor === "white" ? room.ratingWhiteDelta : room.ratingBlackDelta;
    if (typeof recorded === "number") return recorded;
    const current = seatColor === "white" ? ratings.white : ratings.black;
    const baseline =
      seatColor === "white"
        ? ratingsAtStart.current.white
        : ratingsAtStart.current.black;
    if (!current || !baseline) return null;
    return current.rating - baseline.rating;
  };

  /**
   * What a finished game leaves on one seat's bar: the Elo change that seat actually
   * gained, or the word for a draw.
   *
   * Nothing is reported while the game runs, because a running game has no result yet
   * and a number beside a name would be a guess — and nothing is reported for an
   * unrated game, because a bare "+" or "-" is not a rating change.
   */
  const seatResult = (seatColor: PlayerColor): PlayerStripResult | null => {
    const room = hydratedSnapshot;
    if (room.status === "active" || room.status === "waiting") return null;
    // A cancelled game is not a draw: the opening window ran out, a side never
    // moved, or fewer than two plies were played - both seats must have made a
    // half-move before the ladder counts anything. No rating moved, so no delta
    // is shown either; the polled-ratings fallback must not invent one.
    const cancelled =
      room.drawReason?.startsWith("aborted:") ||
      isNoContestTimeout(room) ||
      (room.moves.length < 2 && room.status !== "checkmate");
    if (cancelled) {
      return { label: "0", tone: "draw", delta: null };
    }
    if (room.status === "draw") {
      // A draw is not always worth nothing: between unequal ratings it moves a point
      // one way, and the strip said only «مساوی», which read as if nothing had changed.
      const delta = seatRatingDelta(seatColor);
      return { label: "مساوی", tone: "draw", delta: delta === 0 ? null : delta };
    }
    if (room.winner === null) return null;
    const won = room.winner === seatColor;
    const change = seatRatingDelta(seatColor);
    if (change === null || change === 0) return null;
    const label = `${change > 0 ? "+" : ""}${change}`;
    return { label, tone: won ? "win" : "loss" };
  };

  /**
   * A clock counts down only on the seat to move.
   *
   * The room stays "active" for the whole game while exactly one side is on the clock,
   * and the server drains only that side. Gating on the turn as well as the status is
   * what keeps the two bars from draining together and what makes the highlighted bar
   * mean "your move" rather than "the game has started".
   */
  const seatIsRunning = (seatColor: PlayerColor) =>
    hydratedSnapshot.status === "active" && hydratedSnapshot.turn === seatColor;

  const seatClockMs = (seatColor: PlayerColor) =>
    reviewedClocks
      ? seatColor === "white"
        ? reviewedClocks.whiteTimeMs
        : reviewedClocks.blackTimeMs
      : seatColor === "white"
        ? hydratedSnapshot.whiteTimeMs
        : hydratedSnapshot.blackTimeMs;

  // No margin at the top: the room starts at the top of the window, so the board sits
  // against it rather than below a band of empty page. The padding it had is kept at
  // the bottom, which is where the controls need room to breathe.
  //
  // The phone's ground is the near-black the board is drawn on, for the reason the home
  // shell's puzzle tab is: a board on its own light squares sits in a lit navy room as a
  // bright island, and the two player rows either side of it are drawn on near-black
  // already, so a navy ground put a second colour under a band that is already one
  // object. Above the breakpoint it is the room's own darker navy, except against the
  // bot, where it is the neutral charcoal that sits with the near-black panels and the
  // room's teal controls rather than a second navy. */
  return (
    <main
      className={[
        "flex min-h-screen flex-col bg-[#1E1E1E] px-0 pb-0 pt-0 text-[#f0f0f0] sm:px-0 sm:pb-0 sm:pt-0 lg:flex-row lg:gap-4 lg:bg-[#262626] lg:pb-2",
      ].join(" ")}
    >
      {inviteNotice ? (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 px-4"
          data-testid="invite-notice"
        >
          <div className="w-full max-w-sm rounded-[4px] bg-[#262421] p-6 text-center shadow-2xl">
            <p className="mb-1 text-sm font-semibold text-[#f3efe8]">
              دوستت در حال بازی است
            </p>
            <p className="text-[10px] leading-5 text-[#8f8a84]">
              لینک قبلی منقضی شده است
            </p>
            {inviteNotice.dismissed ? (
              <p className="mt-4 text-[11px] leading-5 text-[#b9b5ae]">
                منتظر لینک جدید بمان.
              </p>
            ) : (
              <div className="mt-4 flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => void handleWatchInvite()}
                  disabled={inviteBusy || !inviteNotice.hostRoomId}
                  data-testid="invite-watch"
                  className="rounded-[4px] bg-[#2F6A66] px-5 py-2 text-sm font-semibold text-[#E8E2D4] transition hover:bg-[#3A7D78] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  مشاهده بازی
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setInviteNotice((notice) =>
                      notice ? { ...notice, dismissed: true } : notice,
                    )
                  }
                  data-testid="invite-close"
                  className="rounded-[4px] bg-[#403d39] px-5 py-2 text-sm font-semibold text-[#e6e2da] transition hover:bg-[#3f3b38]"
                >
                  بستن
                </button>
              </div>
            )}
          </div>
        </div>
      ) : null}
      {/* The rail belongs to the room as well as to the home page: a game is where
          somebody realises they want to leave for the puzzles, and making them walk back
          through the home page to get there is the sort of detour that ends with them
          opening a new tab instead.

          Shown by the breakpoint rather than by a measured boolean, so it is in the
          first paint on a desktop instead of arriving one paint later. `lg:contents`
          keeps the rail a direct flex child of `main`, exactly where the boolean used
          to put it. */}
      {/* Which row of the rail is open follows the game rather than the page. Both
          kinds of game are played on this page, so the page cannot say: a game
          against the bot was started from the bot section and belongs back in it,
          and pointing it at «بازی» instead sent the player to a section they had
          left. Decided from the seats, so a reload or a shared link still lands on
          the right row. */}
      <PageRail
        activeDestinationId={isBotGame ? "bot" : "game"}
        onNavigateAttempt={guardLeaveDestination}
      />
      <div className="mx-auto flex w-full max-w-none flex-1 flex-col gap-3 lg:min-w-0 lg:flex-1 lg:overflow-y-auto">
        {error ? (
          error === ROOM_GONE_MESSAGE ? (
            /* Same calm shape: the room is gone, not the page. No poll runs any
               more. The background check re-reads the room once more and then
               rebuilds the page, which is how the stored seat or the home page is
               reached without asking the player to press anything. */
            <div
              className="flex flex-wrap items-center justify-between gap-3 rounded-[4px] bg-[#2F2C29] px-4 py-3 text-sm text-[#e6e3de] ring-1 ring-inset ring-[#3f3b38]"
              data-testid="room-not-found"
            >
              <span>{ROOM_GONE_MESSAGE}</span>
              <span className="flex items-center gap-2">
                <span className="text-xs text-[#b9b5ae]">
                  در حال تازه‌سازی خودکار…
                </span>
                <a
                  href="/online"
                  className="rounded-[4px] px-3 py-1.5 text-sm font-semibold text-[#b9b5ae] underline-offset-4 transition hover:text-[#E8E2D4] hover:underline"
                >
                  برگشت به بازی‌ها
                </a>
              </span>
            </div>
          ) : error === ROOM_FULL_MESSAGE ? (
            /* A full room is somebody else's game that arrived first. It is not a
               failure to retry, so it borrows the calm shape and the one real door. */
            <div
              className="flex flex-wrap items-center justify-between gap-3 rounded-[4px] bg-[#2F2C29] px-4 py-3 text-sm text-[#e6e3de] ring-1 ring-inset ring-[#3f3b38]"
              data-testid="room-full"
            >
              <span>{ROOM_FULL_MESSAGE}</span>
              <a
                href="/online"
                className="rounded-[4px] bg-[#2F6A66] px-3 py-1.5 text-sm font-semibold text-[#E8E2D4] transition hover:bg-[#3A7D78]"
              >
                شروع بازی تازه
              </a>
            </div>
          ) : (
            <p
              className="rounded-[4px] bg-[#b91b1b]/40 px-4 py-3 text-sm text-red-100"
              data-testid="room-error"
            >
              {error}
            </p>
          )
        ) : null}
        {/* The board keeps first place in the DOM for tab order and screen readers.
            This layout is RTL, so a grid's first column sits on the right, and the two
            `order`s below decide who gets it: the board goes in that first column and
            the chat and move list take the one beside it, which puts them on the left.
            Only applied from lg up, so on a narrow screen the board still comes before
            the sidebar in the source order and nothing is reordered. */}
        {/* The first column is the flexible one, and in a right-to-left page the first
            column is the one on the right. The board therefore takes it and ends up
            flush against the right edge, while the chat and move list keep the fixed
            column on the left. Swapping which child goes in which column without also
            swapping the widths put the board in the fixed column instead, which is
            worth remembering: `order` decides who goes where, the template decides how
            wide that is.

            300px rather than the 360px it was, which is chess.com's own sidebar width:
            a panel beside a board is a piece of furniture, and the two are drawn to one
            measure. Sixty pixels of it here was not room for anything — the move list is
            two columns of notation and the controls are a row of 48px tiles — it just
            made the sidebar read as wider than the one everybody knows. */}
        {/* The sidebar sits under the board on a narrow screen, and it is sized to its
            own content — so whatever height the viewport had left over stayed the page's
            own background: an empty band between the board and the panel, and another
            below it. The leftover height goes to the panel's row rather than the board's,
            because the board has a size of its own and only the panel has something to do
            with the rest of the screen. */}
        <section className="grid flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[auto_1fr] gap-x-4 gap-y-0 lg:grid-cols-[minmax(0,1fr)_300px] lg:grid-rows-[auto] lg:gap-y-4">
          {/* The air above the board belongs to the board, not to the page.

              A board hard against the top edge of the window reads as clipped, so it
              keeps two pixels of air: the reader asked for less than eight, and at two
              the strip and the board beneath it sit flush enough to the top edge that
              the room reads as starting where the window does. The air is drawn in the
              board's own colour rather than the page's, because the alternative is a
              band of navy across the top of the screen with the board sitting on it —
              which looks like the padding is a gap in the layout rather than space
              around a thing.

              This is deliberately the board's own background rather than the whole grid's.
              On a wide screen the panel is beside the board rather than under it, and the
              colour above the board is the one that had to change; the desk around and
              below the board is still the page's, and was before.

              `lg:self-start` for the same reason, and it is not optional: a grid item
              stretches to its row by default, and this row is as tall as the window, so
              without it the background carried on all the way down past the board and the
              desk underneath became the board's colour too. Sizing to the content is what
              makes "above the board" mean above the board and nowhere else. */}
          <div className="flex flex-col items-center gap-3 bg-[#1e1e1e] pt-0.5 lg:order-first lg:self-start">
            {/* One column, one width: the two player tags and the board share the
                same edges, because on chess.com they are a single object and a
                seam between them reads as a layout bug. */}
            {/* As large as the window allows, and no larger.
                The width cap this replaces held the board at 660px, which on a 1920px
                screen left roughly 800px of empty desk beside it and made the squares
                the size they were on a phone. The height is what bounds it now, so a
                wide window grows the board and a short one stops it from being cut off:
                the player strips, the clocks and the controls all sit around it, and a
                board taller than the window would push them out of sight.
                The allowance subtracted here is measured rather than guessed: the two
                player strips and the controls around the board come to about 120px, and
                the room was laid out with them already at the top of the window. A
                generous allowance is not free, though — at 300px the board came out
                smaller than it had been before this change on a 900px-tall window.
                `dvh` rather than `vh` so the browser's own bars are not counted twice
                when they collapse on a phone. */}
            {/* Centred in its column, not held against the right edge. Height is
                what limits the board, not width, so on a wide screen there is always
                slack: all of it down one side left the board looking pushed rather
                than placed, and on a right-to-left page that side is the left, which
                is the side a reader's eye reaches last. Split in half, it reads as
                the board being where it belongs. The panels under it are centred the
                same way, so the two keep the same edges all the way down. */}
            <div
              className="relative mx-auto w-full"
              style={{ maxWidth: "min(100%, calc(100dvh - 140px))" }}
            >
              {/* Opponent info bar above board */}
              <PlayerStrip
                color={opponentColor}
                name={seatName(
                  opponentColor,
                  isWaitingForOpponent ? "در انتظار حریف" : "",
                )}
                searching={
                  isWaitingForOpponent &&
                  !hydratedSnapshot.players[opponentColor]
                }
                searchProgress={
                  isWaitingForOpponent &&
                  isWaitingPanelDismissed &&
                  searchSecondsLeft !== null
                    ? {
                        secondsLeft: searchSecondsLeft,
                        windowSeconds: Math.max(
                          1,
                          Math.ceil(searchStateRef.current.windowMs / 1000),
                        ),
                      }
                    : null
                }
                playerId={
                  opponentColor === "black"
                    ? (hydratedSnapshot.players.black?.id ?? null)
                    : (hydratedSnapshot.players.white?.id ?? null)
                }
                rating={seatRating(opponentColor)}
                deviation={
                  opponentColor === "black"
                    ? (ratings.black?.deviation ?? null)
                    : (ratings.white?.deviation ?? null)
                }
                suspicion={
                  opponentColor === "black"
                    ? (ratings.black?.suspicion ?? null)
                    : (ratings.white?.suspicion ?? null)
                }
                isBot={botColor !== null && botColor === opponentColor}
                fen={hydratedSnapshot.fen}
                moves={hydratedSnapshot.moves}
                lead={materialLead[opponentColor]}
                remainingMs={seatClockMs(opponentColor)}
                activeSince={reviewedClocks ? null : (hydratedSnapshot.clocksTakenAt ?? null)}
                running={seatIsRunning(opponentColor)}
                result={seatResult(opponentColor)}
                testIdPrefix="opponent"
                profileHref={seatProfileHref(opponentColor)}
                showClock={!isBotGame}
                // A finished game has no wire worth reporting: the opponent's mark
                // would tick down to zero seconds beside the result and read as a
                // warning about a game that is already over.
                connection={isGameOver ? null : opponentConnection}
              />
              {cheatingWarning && (
                <CheatingWarningBanner
                  message={cheatingWarning}
                  onDismiss={handleDismissWarning}
                />
              )}
              <div className="flex items-stretch">
                <div className="relative min-w-0 flex-1">
                  <ChessBoard
                    skinId={boardSkinId}
                    fen={displayedBoardFen}
                    lastMove={reviewMoveIndex === null ? displayedLastMove : null}
                    perspective={(session.color ?? "white") as PlayerColor}
                    selectedSquare={selectedSquare}
                    highlightedMoves={moveTargets}
                    premoveSquares={premoveSquares}
                    premoveTargetSquares={premoveTargetSquares}
                    voiceCandidates={voiceCandidateMarkers}
                    onSquareClick={handleBoardSquareClick}
                    onSquareContextMenu={handlePremoveContextMenu}
                    disabled={isBoardDisabled}
                    checkSquare={checkSquare}
                    checkmate={
                      checkmate
                        ? { square: checkmate, color: kingOnBoard?.color ?? "w" }
                        : null
                    }
                    winningKing={winningKing}
                    timeoutKings={timeoutKings}
                    drawKings={drawnKings}
                    promotionPrompt={
                      activePromotion
                        ? {
                            to: activePromotion.to,
                            color: (session.color ?? "white") as PlayerColor,
                            options: activePromotion.options,
                            onSelect: (piece) => void handlePromotionChoice(piece),
                            onCancel: () => {
                              setPendingPromotion(null);
                              setPendingPremove(null);
                            },
                          }
                        : null
                    }
                  />
                </div>
                {/* The bar's column is reserved for the whole game, not only once
                    the engine is ready. It used to arrive late (the browser engine
                    becomes ready a few moves in) and took twenty pixels from the
                    board's column when it did: on a phone that is a five-percent
                    shrink of every square, which reads as the page zooming. An empty
                    slot is invisible; a board that changes size is not. Bot games
                    are the only rooms the bar can appear in, so other games reserve
                    nothing. */}
                {isBotGame ? (
                  <div className="flex w-[20px] shrink-0" data-testid="evaluation-slot">
                    {showLiveEval ? (
                      <EvaluationBar
                        cp={displayedEvaluationCp}
                        perspective={(session.color ?? "white") as PlayerColor}
                        showNeutralWhenUnknown={false}
                        className="w-full"
                      />
                    ) : null}
                  </div>
                ) : null}
              </div>
              {/* Current user info bar below board */}
              <PlayerStrip
                color={playerColor}
                name={seatName(playerColor, "You")}
                playerId={
                  playerColor === "white"
                    ? (hydratedSnapshot.players.white?.id ?? null)
                    : (hydratedSnapshot.players.black?.id ?? null)
                }
                rating={seatRating(playerColor)}
                deviation={
                  playerColor === "white"
                    ? (ratings.white?.deviation ?? null)
                    : (ratings.black?.deviation ?? null)
                }
                suspicion={
                  playerColor === "white"
                    ? (ratings.white?.suspicion ?? null)
                    : (ratings.black?.suspicion ?? null)
                }
                isBot={botColor !== null && botColor === playerColor}
                fen={hydratedSnapshot.fen}
                moves={hydratedSnapshot.moves}
                lead={materialLead[playerColor]}
                remainingMs={seatClockMs(playerColor)}
                activeSince={reviewedClocks ? null : (hydratedSnapshot.clocksTakenAt ?? null)}
                running={seatIsRunning(playerColor)}
                result={seatResult(playerColor)}
                testIdPrefix="own"
                profileHref={seatProfileHref(playerColor)}
                showClock={!isBotGame}
                connection={isGameOver ? null : ownConnection}
                statusNote={
                  botRetrying ? "اتصال به سرور برقرار نشد؛ تلاش دوباره…" : null
                }
              />
              {isPremoveQueueActive ? (
                <div
                  className="mt-2 flex items-center justify-between gap-3 rounded-[4px] border border-[#3f3b38] bg-[#262421] px-3 py-2 text-xs"
                  data-testid="premove-queue-bar"
                >
                  <span className="text-[#d9d4cd]">
                    {toPersianDigits(String(premoves.length))} حرکت در صف است
                    {premoves.length >= PREMOVE_QUEUE_LIMIT ? (
                      // Said rather than left to be found out: once the queue is full
                      // a new pre-move is refused until the chain has played out or
                      // been cancelled, so the player knows why the clicks stopped
                      // landing.
                      <span className="block text-[10px] leading-4 text-[#8f8a84]">
                        صف پر است؛ تا اجرا یا لغو پری‌مووهای صف، پری‌موو جدید ثبت
                        نمی‌شود.
                      </span>
                    ) : null}
                  </span>
                  <button
                    type="button"
                    onClick={clearPremoves}
                    data-testid="premove-clear-all"
                    className="shrink-0 rounded-[4px] border border-[#4a4744] px-2 py-1 text-[11px] text-[#b9b5ae] transition hover:bg-[#403d39] hover:text-[#f0f0f0]"
                  >
                    پاک کردن صف
                  </button>
                </div>
              ) : null}
              {boardDisabledReason && !isWaitingForOpponent ? (
                <p className="mt-2 text-sm text-[#b9b5ae]">
                  {boardDisabledReason}
                </p>
              ) : null}
              {isWaitingForOpponent && !isWaitingPanelDismissed ? (
                <WaitingPanel
                  variant={
                    /* The lapse of one ticket is not a failed search: the page
                       requeues itself and the countdown of the fresh ticket takes
                       over, so the panel stays on its searching card. The failed
                       state is reserved for a renewal the page could not carry
                       out — that is when "no opponent found" is true. */
                    autoRetryFailed
                      ? "noOpponent"
                      : isOpponentSearchOver
                        ? "searching"
                        : isWaitingOnOpponentTimeout
                          ? "waitingFriend"
                          : "searching"
                  }
                  onClose={() => setIsWaitingPanelDismissed(true)}
                  searchSecondsLeft={searchSecondsLeft}
                  searchWindowSeconds={Math.ceil(
                    searchStateRef.current.windowMs / 1000,
                  )}
                />
              ) : null}
            </div>
            {/* Rendered only when it has something to say. As a bare element it was always in the
                DOM, and a `text-sm` line with nothing in it is still a full line of
                height: on a phone that put a strip of the page's own background between
                the board and the panel below it, which is the gap this panel is meant to
                close. The message itself has no bearing on the board's layout, so nothing
                moves when one is shown. */}
            {(() => {
              if (isWaitingForOpponent) return null;
              const message =
                session.color && isPlayerTurn && isMakingMove
                  ? "در حال ارسال حرکت…"
                  : null;
              return message ? (
                <p className="text-sm text-[#bfb9b1]">{message}</p>
              ) : null;
            })()}
          </div>

          {/* The same bound and the same centring as the board column, or the panel is
              a different width from the board it belongs to and sits beside it. */}
          <aside
            className="mx-auto flex w-full flex-col overflow-hidden bg-[#1e1e1e] pt-4 lg:order-last lg:pt-0"
            style={{ maxWidth: "min(100%, calc(100dvh - 140px))" }}
          >
            {/* One panel, not two cards with a gap between them. The action row and
                the move list below it are the same subject — both are about the game
                in progress — and the page's own background showing between them drew
                a line the page had not drawn, which reads as a seam in the middle of
                something meant to be one object. The hairline stays: it is the room's
                own divider between the two, and it is drawn rather than left as
                space. */}
            <section className="overflow-hidden">
              <div
                className={[
                  "flex flex-col gap-6 px-3 pb-4 pt-2",
                  // The hairline separated the action row from the chat body. With no
                  // chat underneath there is nothing to separate from, so it goes
                  // with it.
                  hasChat ? "border-b border-[#3f3b38]" : "",
                ].join(" ")}
              >
                <div
                  className="flex w-full items-center justify-center gap-2"
                  dir="ltr"
                >
                  <NavButton
                    onClick={goToFirstMove}
                    disabled={!canGoFirst}
                    title="حرکت اول"
                    icon={<MoveNavIcon name="first" />}
                  />
                  <NavButton
                    onClick={goToPreviousMove}
                    disabled={!canGoPrevious}
                    title="حرکت قبلی"
                    icon={<MoveNavIcon name="prev" />}
                  />
                  <NavButton
                    onClick={handleToggleAutoPlay}
                    disabled={!canAutoPlay}
                    title={
                      isAutoPlaying ? "توقف پخش خودکار" : "پخش خودکار تا آخر"
                    }
                    icon={
                      <MoveNavIcon name={isAutoPlaying ? "pause" : "play"} />
                    }
                    active={isAutoPlaying}
                  />
                  <NavButton
                    onClick={goToNextMove}
                    disabled={!canGoNext}
                    title="حرکت بعدی"
                    icon={<MoveNavIcon name="next" />}
                  />
                  <NavButton
                    onClick={goToLastMove}
                    disabled={!canGoLast}
                    title="حرکت آخر"
                    icon={<MoveNavIcon name="last" />}
                  />
                </div>
                <div className="flex items-center gap-2">
                  {/* A row of its own: the microphone's root is a block, so without
                      `flex` here it dropped onto its own line under the cog instead
                      of sitting between it and the chat. */}
                  <div className="flex items-center gap-2">
                    {/*
                          The microphone sits beside the cog rather than inside the
                          panel: it is a control used during a game, not a preference
                          read once. It only exists while the preference is on, so the
                          button's appearance is itself the answer to "is this
                          listening" without anybody having to open anything.
                        */}
                    <button
                      type="button"
                      onClick={() => setSidebarTab("settings")}
                      aria-pressed={sidebarTab === "settings"}
                      aria-expanded={sidebarTab === "settings"}
                      aria-label="تنظیمات بازی"
                      data-testid="game-settings-btn"
                      className={[
                        "rounded-[4px] p-2 text-[#b9b5ae] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0]",
                        sidebarTab === "settings"
                          ? "bg-[#403d39] text-[#f0f0f0]"
                          : "",
                      ].join(" ")}
                      title="تنظیمات بازی"
                    >
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                        className="h-5 w-5"
                      >
                        <circle cx="12" cy="12" r="3" />
                        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6h.09A1.65 1.65 0 0 0 10 3.09V3a2 2 0 0 1 4 0v.09A1.65 1.65 0 0 0 15 4.6a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                      </svg>
                    </button>
                    {voiceEnabled && voiceSupported ? (
                      <VoiceControl
                        onMove={handleVoiceMove}
                        language={voiceLanguage}
                        choiceLabels={voiceChoiceLabels}
                        onChoose={handleVoiceChoice}
                      />
                    ) : null}
                  </div>
                  <>
                    {hasChat ? (
                      <button
                        type="button"
                        onClick={() => setSidebarTab("chat")}
                        aria-pressed={sidebarTab === "chat"}
                        title="چت بازی"
                        aria-label="چت بازی"
                        data-testid="chat-toggle-btn"
                        className={[
                          "rounded-[4px] p-2 transition-colors hover:bg-[#403d39]",
                          sidebarTab === "chat" ? "bg-[#403d39]" : "",
                        ].join(" ")}
                      >
                        <img
                          src="/icons/chat.webp"
                          alt=""
                          width={20}
                          height={20}
                          className="h-5 w-5"
                        />
                      </button>
                    ) : null}
                    {/* The other half of the same space: the moves of the game, which
                          used to sit under the chat with both open at once. */}
                    <button
                      type="button"
                      onClick={() => setSidebarTab("history")}
                      aria-pressed={sidebarTab === "history"}
                      title="تاریخچه بازی"
                      aria-label="تاریخچه بازی"
                      data-testid="history-toggle-btn"
                      className={[
                        "rounded-[4px] p-2 text-[#b9b5ae] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0]",
                        sidebarTab === "history"
                          ? "bg-[#403d39] text-[#f0f0f0]"
                          : "",
                      ].join(" ")}
                    >
                      <MoveHistoryIcon />
                    </button>
                  </>

                  {hydratedSnapshot.status === "active" ||
                  hydratedSnapshot.status === "waiting" ? (
                    <>
                      {/* The draw offer is a request to a person. A bot has no
                          use for one — a finished bot game is a game the player
                          can start again for nothing — so the seat stays empty
                          rather than offering a courtesy to nobody. */}
                      {hydratedSnapshot.status === "active" && !isBotGame ? (
                        <button
                          type="button"
                          disabled={!session.color || isSendingChat}
                          onClick={() => {
                            if (drawOfferLocked) {
                              showAppToast("نمیتوان بیشتر از سه درخواست فرستاد.");
                              return;
                            }
                            void handleDrawOffer();
                          }}
                          data-testid="chat-draw-btn"
                          className={[
                            "mr-auto rounded-[4px] px-2 py-2 transition-colors hover:bg-[#403d39] disabled:cursor-not-allowed disabled:opacity-40",
                            drawOfferLocked ? "cursor-not-allowed opacity-40" : "",
                          ].join(" ")}
                          title="درخواست مساوی"
                        >
                          <img
                            src="/icons/mosavi.webp"
                            alt="draw"
                            width={20}
                            height={20}
                            className="h-5 w-5"
                          />
                        </button>
                      ) : hydratedSnapshot.status === "waiting" ? (
                        <button
                          type="button"
                          disabled={isSubmitting || isRetryingMatch}
                          onClick={() => void handleRetryMatch()}
                          data-testid="new-search-btn"
                          className="mr-auto rounded-[4px] p-2 text-[#b9b5ae] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0] disabled:cursor-not-allowed disabled:opacity-40"
                          title="جست‌وجوی دوباره"
                        >
                          <svg
                            xmlns="http://www.w3.org/2000/svg"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth={2.4}
                            strokeLinecap="round"
                            aria-hidden="true"
                            className="h-5 w-5"
                          >
                            <path d="M4 12h16M12 4v16" />
                          </svg>
                        </button>
                      ) : null}
                      {/* Settings, where the board's appearance and the game's own preferences live.
                          Placed next to
                          the draw offer because that is where the player already goes
                          for the things a game offers beyond playing it. Never disabled:
                          reading how the board looks is allowed at any time, including
                          while waiting for an opponent. */}
                      {hydratedSnapshot.status === "active" ? (
                        <button
                          type="button"
                          disabled={!session.color || isSubmitting}
                          onClick={() => setResignConfirmOpen(true)}
                          data-testid="chat-resign-btn"
                          className={[
                            "rounded-[4px] px-2 py-2 transition-colors hover:bg-[#403d39] disabled:cursor-not-allowed disabled:opacity-40",
                            // A bot game has no draw offer, and that button is the
                            // one carrying the spacer that pushes the game actions
                            // to the left. Without it here the flag stays in the
                            // right-hand group with the settings and history.
                            isBotGame ? "mr-auto" : "",
                          ].join(" ")}
                          title="تسلیم"
                        >
                          <img
                            src="/icons/enseraf.webp"
                            alt="resign"
                            width={20}
                            height={20}
                            className="h-5 w-5"
                          />
                        </button>
                      ) : null}
                     </>
                   ) : (
<>
                        {/* The review of a finished game, as a picture rather than a
                            word. The two controls either side of it are the rematch and
                            the new game, and both say what they are with a picture
                            alone; a word here made it the only thing in the row whose
                            size was not the size of the other two, and it was the one
                            that said the least — where it leads is already in the
                            `title`, and the picture is the same rising line the other
                            two are drawn from. */}
                        <a
                          href={`/analysis?room=${hydratedSnapshot.roomId}`}
                          onClick={() => recordFeatureUsage("analysis.open")}
                          data-testid="analyze-game-btn"
                          className="mr-auto rounded-[4px] p-2 text-[#b9b5ae] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0]"
                          title="تحلیل حرکت‌به‌حرکت بازی"
                          aria-label="تحلیل حرکت‌به‌حرکت بازی"
                        >
                          <svg
                            xmlns="http://www.w3.org/2000/svg"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            className="h-5 w-5"
                          >
                            <path d="M3 3v18h18" />
                            <path d="m7 14 3.5-4 3 3L21 6" />
                          </svg>
                        </a>
                      {session.color ? (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleRematchOffer()}
                            disabled={isSubmitting || Boolean(ownRematchOffer) || opponentLeftRoom}
                            className="rounded-[4px] px-2 py-2 text-[#b9b5ae] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0] disabled:cursor-not-allowed disabled:opacity-40"
                            title="بازی مجدد"
                          >
                            <RematchIcon />
                          </button>
                          {/* A finished bot game has its own way forward — the return
                              to the ladder is the rematch of the bot seats — so the
                              new-game button, an invitation into a room where the
                              opponent is unless present, could only start a game the
                              ladder already handles better by state. */}
                           {!isBotGame ? (
                             <button
                               type="button"
                               onClick={() => void handleNewGame()}
                               className="rounded-[4px] px-2 py-2 text-[#b9b5ae] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0] disabled:cursor-not-allowed disabled:opacity-40"
                               title="بازی جدید"
                             >
                               <svg
                                 xmlns="http://www.w3.org/2000/svg"
                                 viewBox="0 0 24 24"
                                 fill="none"
                                 stroke="currentColor"
                                 strokeWidth="2"
                                 strokeLinecap="round"
                                 strokeLinejoin="round"
                                 className="h-5 w-5"
                               >
                                 <line x1="12" y1="5" x2="12" y2="19" />
                                 <line x1="5" y1="12" x2="19" y2="12" />
                               </svg>
                             </button>
                           ) : null}
                        </>
                      ) : null}
                     </>
                   )}
                </div>
              </div>
            {hasChat && sidebarTab === "chat" ? (
                <div className="space-y-3 p-3" data-testid="chat-panel">
                  <div
                    ref={chatListRef}
                    className="h-44 space-y-2 overflow-y-auto bg-[#1e1e1e] p-3 sm:h-52"
                    data-testid="chat-message-list"
                  >
                    {chatMessages.length === 0 ? (
                      <div className="flex h-full items-center justify-center">
                        <p className="text-center text-xs text-[#7e766f]">
                          هنوز پیامی ارسال نشده.
                        </p>
                      </div>
                    ) : (
                      chatMessages.map((message) => {
                        const isMine = session.color === message.senderColor;
                        return (
                          <div
                            key={message.id}
                            className={`flex ${isMine ? "justify-end" : "justify-start"}`}
                            data-testid={`chat-message-${message.id}`}
                          >
                            <div
                              className={[
                                // chess.com's chat is two flat grey bubbles and no
                                // avatars: the sender's colour of the room already
                                // tells you which side typed, and the name line is
                                // only there for the opponent's messages.
                                "max-w-[84%] rounded-[4px] px-3 py-2",
                                isMine
                                  ? "bg-[#4a4744] text-[#f0f0f0]"
                                  : "bg-[#403d39] text-[#f0f0f0]",
                              ].join(" ")}
                            >
                              {!isMine ? (
                                <p className="mb-0.5 text-xs font-semibold text-[#b9b5ae]">
                                  {message.senderName}
                                </p>
                              ) : null}
                              <p
                                className={
                                  message.type === "sticker"
                                    ? "text-xl leading-6"
                                    : "text-xs leading-5"
                                }
                              >
                                {message.value}
                              </p>
                              <p className="mt-1 text-xs text-[#7e766f]">
                                {formatChatMessageTime(message.createdAt)}
                              </p>
                              {!isMine ? (
                                <ChatReportButton
                                  scope="game"
                                  roomId={hydratedSnapshot?.roomId ?? ""}
                                  messageId={message.id}
                                  reportedUsername={message.senderName}
                                  excerpt={message.value}
                                />
                              ) : null}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  <div className="rounded-lg bg-[#1f1d1b] p-1">
                    <div className="grid grid-cols-2 gap-1">
                      <button
                        type="button"
                        onClick={() => setActiveComposerTab("text")}
                        data-testid="chat-composer-tab-text"
                        className={[
                          "rounded-md px-2.5 py-1.5 text-xs font-semibold transition",
                          activeComposerTab === "text"
                            ? "bg-[#3A7D78]/25 text-[#E8E2D4]"
                            : "text-[#bfb9b1] hover:bg-[#283233]/60 hover:text-[#f0f0f0]",
                        ].join(" ")}
                      >
                        پیام سریع
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveComposerTab("sticker")}
                        data-testid="chat-composer-tab-sticker"
                        className={[
                          "rounded-md px-2.5 py-1.5 text-xs font-semibold transition",
                          activeComposerTab === "sticker"
                            ? "bg-[#3A7D78]/25 text-[#E8E2D4]"
                            : "text-[#bfb9b1] hover:bg-[#283233]/60 hover:text-[#f0f0f0]",
                        ].join(" ")}
                      >
                        استیکر
                      </button>
                    </div>
                  </div>

                  {activeComposerTab === "text" ? (
                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                      {CHAT_QUICK_MESSAGES.map((message) => (
                        <button
                          key={message}
                          type="button"
                          onClick={() => void handleSendChat("text", message)}
                          disabled={isSendingChat || !session.color}
                          data-testid={`chat-quick-${message}`}
                          className="rounded-[4px] bg-[#403d39] px-2 py-1.5 text-xs font-medium text-[#b9b5ae] transition-colors hover:bg-[#4a4744] hover:text-[#f0f0f0] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          {message}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex gap-1 overflow-x-auto pb-1">
                        {CHAT_STICKER_CATEGORIES.map((category) => (
                          <button
                            key={category.id}
                            type="button"
                            onClick={() =>
                              setActiveStickerCategory(category.id)
                            }
                            data-testid={`chat-sticker-category-${category.id}`}
                            className={[
                              "shrink-0 rounded-md px-2.5 py-1 text-xs font-semibold transition",
                              activeStickerCategory === category.id
                                ? "bg-emerald-500/25 text-emerald-100"
                                : "bg-[#302c28] text-[#c9c2ba] hover:bg-[#393430] hover:text-slate-100",
                            ].join(" ")}
                          >
                            {category.label}
                          </button>
                        ))}
                      </div>
                      <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-8">
                        {selectedStickerCategory.stickers.map((sticker) => (
                          <button
                            key={sticker}
                            type="button"
                            onClick={() =>
                              void handleSendChat("sticker", sticker)
                            }
                            disabled={isSendingChat || !session.color}
                            data-testid={`chat-sticker-${encodeURIComponent(sticker)}`}
                            className="rounded-[4px] bg-[#403d39] px-1 py-1.5 text-lg transition-colors hover:bg-[#4a4744] disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            {sticker}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {isSendingChat ? (
                    <p className="text-xs text-[#bfe0dc]/90">در حال ارسال…</p>
                  ) : null}
                </div>
              ) : null}
            </section>
            {showFirstMoveTimer ? (
              <div
                className="text-center text-xs text-[#b9b5ae]"
                dir="rtl"
                data-testid="first-move-timer"
              >
                حرکت اول انجام نشده. تا لغو خودکار:{" "}
                <span
                  dir="ltr"
                  className="font-bold tabular-nums"
                  data-testid="first-move-countdown"
                >
                  {formatTimer(firstMoveMsLeft ?? 0)}
                </span>
              </div>
            ) : null}
            {canAbandonOpening && session && !isSubmitting ? (
              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={handleAbortFirstMove}
                  className="rounded-md border border-[#8a3b3b] px-2 py-1 text-xs font-semibold text-[#e8b4b4] hover:bg-[#8a3b3b] hover:text-white"
                  data-testid="abort-first-move-btn"
                >
                  لغو بازی
                </button>
              </div>
            ) : null}
            {sidebarTab === "settings" ? (
              <div>
                <GameSettingsPanel
                  premoveEnabled={premoveEnabled}
                  onPremoveChange={setPremoveEnabled}
                  voiceEnabled={voiceEnabled}
                  onVoiceChange={setVoiceEnabled}
                  voiceSupported={voiceSupported}
                  voiceLanguage={voiceLanguage}
                  onVoiceLanguageChange={setVoiceLanguage}
                  announceLanguage={announceLanguage}
                  onAnnounceLanguageChange={setAnnounceLanguage}
                  announceEnabled={announceEnabled}
                  onAnnounceChange={setAnnounceEnabled}
                  announceSupported={announceSupported}
                  selectedSkinId={boardSkinId}
                  onSelectSkin={(skinId) => {
                    setBoardSkinId(skinId);
                  }}
                  selectedPieceSkinId={pieceSkinId}
                  onSelectPieceSkin={setPieceSkinId}
                  boardLight={activeBoardSkin.light}
                  boardDark={activeBoardSkin.dark}
                />
              </div>
            ) : null}
            {sidebarTab === "history" ? (
              <MoveList
                moves={hydratedSnapshot.moves}
                showClock={!isBotGame}
                /* The darker panel the rest of the room uses, so the list reads as a
                   score sheet rather than a grey box, and it fills what the sidebar
                   has left — this list is the last thing in the panel, so anything it
                   does not use is bare panel for the length of a game. */
                surface="#1e1e1e"
                fill
                activeIndex={boardMoveIndex}
                onSelectMove={(index) => {
                  stopAutoPlay();
                  playHistoryMoveSound(hydratedSnapshot.moves, index + 1);
                  setReviewMoveIndex(index + 1);
                }}
              />
            ) : null}
            {/* Always at the bottom: the like and share belong to the room,
                not to any one tab, so every sidebar view keeps the row under it.
                mt-auto pins it to the aside's foot when the move list is short.
                The report control rides its end, on the share's left.
                Bot games have no room to share, no result worth liking in the
                history and nobody to report, so the row is human games only. */}
            {hydratedSnapshot && !isBotGame ? (
              <div className="mt-auto">
                <RoomLikeShare
                  roomId={hydratedSnapshot.roomId}
                  locked={
                    !(
                      hydratedSnapshot.status === "active" ||
                      ["checkmate", "draw", "timeout"].includes(hydratedSnapshot.status)
                    )
                  }
                  trailing={
                    session ? (
                      <ReportOpponentControl
                        roomId={hydratedSnapshot.roomId}
                        token={session.token}
                        opponentIsBot={isBotGame}
                        disabled={isSubmitting}
                        /* A room still waiting for its first move has nothing
                           to report yet: the flag shows, the click explains. */
                        locked={
                          !(
                            hydratedSnapshot.status === "active" ||
                            ["checkmate", "draw", "timeout"].includes(hydratedSnapshot.status)
                          )
                        }
                      />
                    ) : null
                  }
                />
              </div>
            ) : null}
            {leaveGuardAsk ? (
              <div
                className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 px-4"
                data-testid="leave-guard-modal"
              >
                <div className="w-full max-w-sm rounded-[4px] bg-[#262421] p-6 shadow-2xl">
                  <p
                    className="mb-1 text-center text-sm font-semibold text-[#f3efe8]"
                    data-testid="leave-guard-message"
                  >
                    از بازی خارج می‌شوید؟
                  </p>
                  <p
                    className="mb-3 text-center text-[11px] leading-5 text-[#b9b5ae]"
                    data-testid="leave-guard-note"
                  >
                    خروج از بازی به معنی تسلیم است.
                  </p>
                  <div className="flex items-center justify-center gap-3">
                    {/* Leaving settles the game first: the resign is sent and the
                        navigation is only released if it actually landed. A resign
                        that failed releases nothing, so the game cannot end up
                        running on with a player the UI told it was gone. */}
                    <button
                      type="button"
                      onClick={() => {
                        void handleResign().then((resigned) => {
                          answerLeaveGuard(resigned);
                        });
                      }}
                      data-testid="leave-guard-leave"
                      className="rounded-[4px] bg-[#df3c2c] px-5 py-2 text-sm font-semibold text-[#fff] transition-colors hover:bg-[#c53a2b]"
                    >
                      خروج
                    </button>
                    <button
                      type="button"
                      onClick={() => answerLeaveGuard(false)}
                      data-testid="leave-guard-stay"
                      className="rounded-[4px] bg-[#403d39] px-5 py-2 text-sm font-semibold text-[#e6e2da] transition hover:bg-[#3f3b38]"
                    >
                      ماندن
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
            {resignConfirmOpen ? (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4">
                <div className="w-full max-w-sm rounded-[4px] bg-[#262421] p-6 shadow-2xl">
                  <p className="mb-4 text-center text-sm font-semibold text-[#f3efe8]">
                    مطمئنی می‌خواهی تسلیم شوی؟
                  </p>
                  <div className="flex items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setResignConfirmOpen(false);
                        void handleResign();
                      }}
                      data-testid="resign-confirm"
                      className="rounded-[4px] bg-[#df3c2c] px-5 py-2 text-sm font-semibold text-[#fff] transition-colors hover:bg-[#c53a2b]"
                    >
                      تسلیم
                    </button>
                    <button
                      type="button"
                      onClick={() => setResignConfirmOpen(false)}
                      className="rounded-[4px] bg-[#403d39] px-5 py-2 text-sm font-semibold text-[#e6e2da] transition hover:bg-[#3f3b38]"
                    >
                      لغو
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
           </aside>
        </section>
      </div>

      {botWinOpen && isBotGame ? (
        <BotWinModal
          roomId={hydratedSnapshot.roomId}
          stars={botWinStars}
          accuracy={botWinAccuracy}
          status={botWinStarStatus}
          // The result card is behind the win card in every bot win; sending
          // both away together is what "close" means on either.
          onClose={() => {
            setBotWinOpen(false);
            setGameOverModalOpen(false);
          }}
        />
      ) : null}

      {/* Game Over Modal */}
      {gameOverModalOpen &&
      hydratedSnapshot &&
      // The bot's own win card keeps the screen for its stars when it is up:
      // two result cards stacked would each be behind the other.
      !(botWinOpen && isBotGame) ? (
        <GameOverModal
          snapshot={hydratedSnapshot}
          playerColor={session?.color ?? null}
          ratingDelta={
            session?.color && !isBotGame && hydratedSnapshot.ratedApplied
              ? seatRatingDelta(session.color)
              : null
          }
          // A bot game says why it has no rating; a short agreed draw says only
          // that it has none, without explaining a decision the player cannot act on.
          ratingUnrated={
            Boolean(session?.color) &&
            (isBotGame || shortAgreedDrawUnrated || Boolean(arenaContext))
          }
          ratingUnratedReason={
            session?.color && arenaContext
              ? "بازی آرنا ریتینگ را تغییر نمی‌دهد؛ امتیازش در جدول آرنا ثبت می‌شود."
              : session?.color && isBotGame
                ? "بازی با ربات ریتینگ ندارد."
                : null
          }
          arenaMode={Boolean(arenaContext)}
          arenaNextPending={arenaNextPending}
          onArenaNext={() => void handleArenaNext()}
          onArenaExit={handleArenaExit}
          rematchPending={Boolean(ownRematchOffer)}
          rematchLocked={opponentLeftRoom}
          rematchPendingSecondsLeft={
            ownRematchOffer
              ? Math.max(
                  0,
                  Math.ceil(
                    (rematchOfferExpiresAt(ownRematchOffer) - Date.now()) /
                      1000,
                  ),
                )
              : null
          }
          onRematch={() => void handleRematchOffer()}
          onNewGame={() => void handleNewGame()}
          onClose={() => setGameOverModalOpen(false)}
        />
      ) : null}

      {/* Draw offer received modal */}
      {hydratedSnapshot.status === "active" &&
      hydratedSnapshot.drawOffer &&
      session?.color &&
      hydratedSnapshot.drawOffer.fromPlayerId !== session.playerId ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4">
          <div className="w-full max-w-sm rounded-[4px] bg-[#262421] p-6 shadow-2xl">
            <p className="mb-4 text-center text-sm font-semibold text-[#f3efe8]">
              {hydratedSnapshot.drawOffer.fromPlayerName} پیشنهاد مساوی داده
              است. می‌پذیرید؟
            </p>
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => void handleAcceptDraw()}
                className="rounded-[4px] bg-[#81b64c] px-5 py-2 text-sm font-semibold text-[#fff] transition-colors hover:bg-[#95cf5b]"
              >
                بله
              </button>
              <button
                type="button"
                onClick={handleDeclineDraw}
                className="rounded-[4px] bg-[#403d39] px-5 py-2 text-sm font-semibold text-[#e6e2da] transition hover:bg-[#3f3b38]"
              >
                خیر
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Rematch request received modal — above the finished-game card. */}
      {rematchReceived ? (
        <div className="fixed inset-0 z-[65] flex items-center justify-center bg-black/60 px-4">
          <div className="w-full max-w-sm rounded-[4px] bg-[#262421] p-6 shadow-2xl">
            <p className="mb-1 text-center text-sm font-semibold text-[#f3efe8]">
              حریف درخواست بازی مجدد را دارد. می‌پذیرید؟
            </p>
            <p className="mb-4 text-center text-xs text-[#8f8a84]">
              این درخواست پس از{" "}
              <span className="tabular-nums text-[#b9b5ae]">
                {toPersianDigits(String(Math.ceil(rematchMsLeft / 1000)))}
              </span>{" "}
              ثانیه منقضی می‌شود.
            </p>
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => void handleAcceptRematch()}
                className="flex-1 rounded-[4px] bg-[#80B74B] px-3 py-2.5 text-sm font-semibold text-[#fff] shadow-[inset_0_1px_0_rgba(232,226,212,0.18),inset_0_-2px_3px_-2px_rgba(0,0,0,0.45),0_1px_1px_rgba(20,44,42,0.75),0_8px_18px_-10px_rgba(0,0,0,0.6)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#95cf5b] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.12),inset_0_-1px_2px_-1px_rgba(0,0,0,0.4),0_1px_2px_rgba(20,44,42,0.5)]"
              >
                بله
              </button>
              <button
                type="button"
                onClick={handleDeclineRematch}
                className="flex-1 rounded-[4px] bg-[#403d39] px-3 py-2.5 text-sm font-semibold text-[#e6e2da] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#3f3b38] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.12),inset_0_-1px_2px_-1px_rgba(0,0,0,0.4),0_1px_2px_rgba(40,38,36,0.6)]"
              >
                خیر
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}
