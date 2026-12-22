"use client";
import { PageRail } from "@/components/home/page-rail";

import type { CSSProperties, ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Chess, Square } from "chess.js";

import { ChessBoard } from "../chess/chess-board";
import { PlayerStrip } from "../chess/player-strip";
import { AnalysisMoveList } from "./analysis-move-list";
import { CoachPanel } from "./coach-panel";
import { AccuracyOverview, AnalysisTakeaways } from "./analysis-summary";
import { CoachBubble } from "./coach-bubble";
import { EvaluationBar } from "./evaluation-bar";
import { GameArcChart, toArcData } from "./game-arc-chart";
import {
  buildPlayerIdentity,
  consumeAnalysisUse,
  consumeKeyUse,
  createUsageEventId,
  fetchBestMove,
  fetchGameAnalysis,
  fetchRoom,
  recordAnalysisAnswer,
} from "@/lib/chess/client";
import { ChessApiError } from "@/lib/chess/api-error";
import {
  QuotaLimitDialog,
  type QuotaNotice,
} from "@/components/analysis/quota-limit-dialog";
import {
  effectiveReviewDepth,
  oneStepBelow,
  readStoredReviewDepth,
  REVIEW_DEPTHS,
  type ReviewDepth,
} from "@/lib/chess/review-depth";
import {
  readClientReview,
  writeClientReview,
} from "@/lib/chess/analysis/client-review-store";
import {
  browserEngineUnavailable,
  markBrowserEngineUnavailable,
} from "@/lib/chess/engine-capability";
import {
  fetchGameHistoryAnalysis,
  fetchHistoryGame,
} from "@/lib/chess/client";
import {
  buildTimeline,
  ownColorOf,
  readHistoryOwner,
} from "@/lib/history/playback";
import type { HistorySource } from "@/lib/history/types";
import {
  applyFreeMove,
  freeMoveTargets,
  promotionFor,
  promotionOf,
  type FreeMove,
} from "@/lib/chess/free-moves";
import {
  evaluationAfterBestMove,
  type EngineOpinion,
} from "@/lib/chess/analysis/engine-opinion";
import type {
  AnalysisMove,
  AnalysisPlayer,
  GameAnalysis,
} from "@/lib/chess/analysis/types";
import type {
  MoveHistoryEntry,
  PlayerColor,
  RoomSnapshot,
} from "@/lib/chess/types";
import type { MoveClass } from "@/lib/chess/anti-cheat/review";
import { coachIntro, coachLine } from "@/lib/coach/commentary";
import { useCoachEnabledPreference } from "@/lib/coach/enabled-preference";
import { useCoachPreference } from "@/lib/coach/preference";
import { situationAt } from "@/lib/coach/situation";
import { openingAt } from "@/lib/coach/openings";
import { explainAt } from "@/lib/coach/explain";
import { markNote } from "@/lib/chess/lesson-marking";
import { readStoredSession } from "@/lib/chess/session-storage";
import { fetchRatingKey } from "@/lib/profile/rating-key";
import { usePlanEntitlements } from "@/hooks/use-plan-entitlements";
import { useKeyDepth } from "@/hooks/use-key-depth";
import { botSeatLabel } from "@/lib/chess/bot-ladder";
import {
  bothKingSquares,
  kingState,
  winningKingSquare,
} from "@/lib/chess/check-square";

/**
 * Sends the browser's measured sides for a finished online game.
 *
 * Fire and forget on purpose: the server stores the claim and may audit it, but a
 * failed send must cost the reader nothing. The numbers are measurements, not a
 * verdict, and the server never treats them as one.
 */
function submitAntiCheatClaim(input: {
  roomId: string;
  depth: number;
  moveCount: number;
  white: { meanCpLoss: number | null; p25Elo: number | null; thinkCv: number | null };
  black: { meanCpLoss: number | null; p25Elo: number | null; thinkCv: number | null };
}): void {
  void fetch(
    `/api/chess/rooms/${encodeURIComponent(input.roomId)}/client-analysis`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        engine: "stockfish-19-lite-single",
        depth: input.depth,
        moveCount: input.moveCount,
        white: input.white,
        black: input.black,
      }),
      keepalive: true,
    },
  ).catch(() => undefined);
}

/**
 * The move-by-move review of a finished game.
 *
 * The layout is chess.com's game review, mirrored for a right-to-left page: the board
 * on the left with the evaluation bar beside it, and the analysis column on the right
 * where a Persian reader starts. Down the analysis column, top to bottom, is the
 * order a review is read in — what just happened on the move you are looking at, the
 * moves themselves, what to work on — and the shape of the game across the bottom,
 * where it spans the full width because it is about the game rather than about one
 * move.
 *
 * The board is steppable and clickable, which is the whole point. A review that shows
 * a game as a list of verdicts is a score sheet; a review where every verdict can be
 * walked to on the board is a review.
 */

/** Where the board sits in the move sequence. 0 is the starting position. */
type Ply = number;

/**
 * How long a move is held before the next one plays, in milliseconds.
 *
 * Ordinary is quick enough to read as a game being played rather than as a list being
 * advanced. It used to be 380ms against 1150ms for the interesting moves, and because the
 * interesting ones — a capture, a check, a rook stepping aside — are most of what a real
 * game is made of, the replay spent most of its time standing still: a reader watching it
 * saw a second pass per move and called it a slideshow.
 *
 * So the ordinary move is now quick and the notable one is a beat rather than a pause.
 * What is worth stopping on has not changed in kind, it has changed in company with two
 * more: the move the opening ends on and the move the endgame starts on. Those are the two
 * moments a game changes shape, and they are the two a reader who was not watching would
 * most want to catch — the same reason a capture is held.
 */
const ORDINARY_DWELL_MS = 150;
const NOTABLE_DWELL_MS = 800;

/**
 * The plies after which the game is out of its opening.
 *
 * Twenty plies is ten moves each, which is as far as a book is worth carrying and where
 * the middlegame is generally agreed to begin. A count rather than a test of the position,
 * because what is wanted here is the moment the reader can see changing, not a judgement
 * about the position.
 */
const OPENING_PLIES = 20;

/**
 * The material left on the board at which the game is an endgame, in points and counting
 * neither pawns nor kings.
 *
 * Thirteen is a rook and a bishop. Below that what the rest of the game is about is the
 * pawns and where the kings stand, which is worth a beat on screen and is also the last
 * structural change a game goes through.
 */
const ENDGAME_MATERIAL = 13;

/**
 * How long the review's own autoplay holds an ordinary move, once the engine has answered.
 *
 * It used to be 1400ms for every move, which is a third of a second of standing still
 * per half-move and about forty seconds to walk a twenty-five move game — while the replay
 * that runs *before* the engine answers had just been made fast for exactly that reason.
 * The reader has by then stopped watching a progress report and started reading a review,
 * so it moves at nearly the loading replay's pace and stops where the loading replay
 * stopped: on the same array, so the two walks agree about which moves were the ones that
 * mattered.
 */
const AUTOPLAY_ORDINARY_MS = 220;

/**
 * The pace breathing in and out, rather than running flat.
 *
 * A replay that advances every ordinary move at one speed reads as a list being stepped
 * through, however fast it is stepped: the eye settles on the interval and stops looking.
 * So the wait eases up and eases down on a two-second cycle — a second of the game running
 * quickly, a second of it slowing — which keeps the page saying it is working without
 * making the reader wait for anything. The range is narrow on purpose: the breathing is
 * there to be felt rather than counted, and a held move has to stay unmistakably a stop
 * at the slowest point of the cycle as well as at the quickest.
 */
const BREATH_PERIOD_MS = 2000;
const BREATH_QUICKEST = 0.6;
const BREATH_SLOWEST = 1.5;

/**
 * Where in the cycle the replay is, as a multiplier on a dwell.
 *
 * A raised cosine rather than a linear ramp, because a linear one arrives at each end with
 * the same abruptness it left the middle with and the board visibly stutters. The cycle
 * opens at its slowest and closes at its slowest, so the turn is smooth in both directions.
 */
function breathAt(elapsed: number): number {
  const cycle = ((elapsed % BREATH_PERIOD_MS) / BREATH_PERIOD_MS) * Math.PI * 2;
  return (
    BREATH_QUICKEST +
    ((BREATH_SLOWEST - BREATH_QUICKEST) * (1 - Math.cos(cycle))) / 2
  );
}

/**
 * How far the pacing is allowed to be stretched either way.
 *
 * The loop that matches the replay to the engine corrects by a factor each ply. Bounded,
 * because a correction that could reach zero would make the replay stop, and one that
 * could reach infinity would make it look stuck on a single move while the page claims to
 * be working.
 */
const MIN_SPEED_FACTOR = 0.35;
const MAX_SPEED_FACTOR = 2.6;

/**
 * What is left on the board that a game is still decided by: everything except the kings
 * and the pawns, because those are the two things every position has.
 */
function materialOnBoard(chess: Chess): number {
  let total = 0;
  chess.board().forEach((row) =>
    row.forEach((piece) => {
      if (!piece || piece.type === "k" || piece.type === "p") return;
      total += piece.type === "q" ? 9 : piece.type === "r" ? 5 : 3;
    }),
  );
  return total;
}

/**
 * The width the board and the controls are both measured against.
 *
 * They are one subject — the walk through the game, board and bar together — so they
 * are drawn to the same measure: the board is square and as wide as the window has
 * height to spare, and the bar under it takes that number so it ends where the board
 * ends instead of stretching to the edge of the column on a wide screen.
 */
const PANEL_MAX_WIDTH = "min(100%, calc(100dvh - 216px))";

const PANEL_WIDTH: CSSProperties = {
  maxWidth: PANEL_MAX_WIDTH,
};

/**
 * How far the engine's answer is played past the move it answers.
 *
 * Four plies — the answer, its reply, and the answer to that. Enough to see what
 * happened and to see it going wrong again, without the board spending so long away
 * from the game being reviewed that the review stops being a review of that game. Ten
 * was tried and read as a second game; five was the previous answer and read as an
 * inconsistent one, because a continuation that failed shortened it to three.
 *
 * Plies rather than moves per side, because the line alternates and a count of one
 * side's moves is a count of half of it.
 */
const VARIATION_MAX_PLIES = 4;

/**
 * How long each move of the answer sits on the board before the next one.
 *
 * Half a second, which is what the page already gives a move of the game being replayed
 * while it waits for the engine: long enough to read the move and the position it was
 * played in, short enough that five of them are a walk rather than a wait. The point of
 * playing them is that the answer is a sequence — the mistake taken back is only
 * meaningful beside what came after it.
 */
const VARIATION_STEP_MS = 500;

/**
 * How long the page waits before asking the engine about a position.
 *
 * Long enough that a reader holding an arrow key down queues one question rather than
 * twenty, and short enough that the answer is there before the eye has finished moving
 * to the next move.
 */
const ENGINE_ANSWER_DEBOUNCE_MS = 350;

/**
 * The depth this page asks about a single position.
 *
 * The plan's own key ceiling, capped at eighteen where the engine's interactive
 * searches stop matching sixteen. A free plan asks eight, gold asks eighteen; the
 * review behind the page may be deeper, but the key is one search the reader is
 * waiting for. The same number is used for every move of the engine's line, because
 * two searches at two depths are two engines.
 */

/**
 * How long a move that was already computed waits before the next one is asked for.
 *
 * The half second is for a move the engine had to be asked about, so that the reader
 * can see where it was played. A move that was kept has had all that waiting already
 * done, and the point of keeping it is that pressing the key a second time is quick:
 * the line appears at the speed of reading it rather than at the speed of a search.
 */
const VARIATION_CACHED_STEP_MS = 120;

/**
 * How long the filled timeline is held before the review replaces it.
 *
 * The review answers in one response, and the loading screen used to be unmounted on the
 * same tick the answer arrived — so the timeline never showed the one thing it was there
 * to show. The bar is filled to the end first (its own transition is half a second) and
 * held just past that, so "the analysis is done" is something the reader sees rather
 * than something they infer from the page changing under them.
 */
const TIMELINE_FINISH_HOLD_MS = 700;

/**
 * What a review is reviewed *from*.
 *
 * Two callers reach the same page. A room's review is keyed on the room id and tokened,
 * because the room is where our own games live. A game watched from history is keyed
 * on its source and id — the record the history row named — and read by the same owner
 * the history itself is read by, so one review endpoint duplicates nothing.
 */
export interface AnalysisGameSource {
  source: HistorySource
  gameId: string
  playedAt: string | null
}

/**
 * What to tell the reader when a review fails.
 *
 * The route's own errors are written in Persian for the reader, so they are shown
 * as they are; anything else is a technical message (a fetch that failed, a function
 * that was killed) that helps nobody on the board, and is replaced by one plain
 * sentence. Retrying is cheap: the click keeps its event id, so the same attempt is
 * not charged twice, and the engine's answers are cached per position, so the second
 * pass resumes where the first one stopped instead of searching again.
 */
const GENERAL_ANALYSIS_ERROR =
  "مشکلی پیش آمد و تحلیل کامل نشد. تلاش مجدد رایگان.";
function analysisErrorText(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : "";
  return /[\u0600-\u06FF]/.test(message) ? message : GENERAL_ANALYSIS_ERROR;
}

function quotaNoticeFrom(error: unknown): QuotaNotice | null {
  if (!(error instanceof ChessApiError)) {
    return null;
  }
  // The same dialog answers both: a spent quota offers an upgrade, and a
  // closed engine offers the Google link that opens it.
  const needsGoogle = error.code === "ENGINE_REQUIRES_GOOGLE";
  if (error.code !== "QUOTA_EXCEEDED" && !needsGoogle) {
    return null;
  }
  const details = (error.details ?? {}) as Record<string, unknown>;
  return {
    feature: details.feature === "key" ? "key" : "analysis",
    plan: typeof details.plan === "string" ? details.plan : undefined,
    limit: typeof details.limit === "number" ? details.limit : undefined,
    used: typeof details.used === "number" ? details.used : undefined,
    resetAt: typeof details.resetAt === "string" ? details.resetAt : null,
    message: error.message,
    kind: needsGoogle ? "google" : "quota",
  };
}

/**
 * The browser built the review, so there is no server route whose rejection would
 * stop it. Offline and with no cached allowance to spend, the client refuses the use
 * itself; this is the message that stops the build rather than falling through to it.
 */
function quotaUnverifiedFrom(error: unknown): string | null {
  return error instanceof ChessApiError && error.code === "QUOTA_UNVERIFIED"
    ? error.message
    : null;
}

/**
 * One event id per analysis click.
 *
 * React invokes an effect twice on mount in development, and two ids would spend two
 * of a free plan's one daily analysis for one visit. The id is reused for a moment so
 * the second invocation is the same use; a real revisit later gets a new one and is
 * spent again, which is what the plan counts.
 */
const recentAnalysisEvents = new Map<string, { id: string; at: number }>();
const ANALYSIS_EVENT_REUSE_MS = 1_000;

function analysisEventId(key: string): string {
  const now = Date.now();
  const held = recentAnalysisEvents.get(key);
  if (held && now - held.at < ANALYSIS_EVENT_REUSE_MS) return held.id;
  const id = createUsageEventId();
  recentAnalysisEvents.set(key, { id, at: now });
  if (recentAnalysisEvents.size > 20) {
    for (const [heldKey, entry] of recentAnalysisEvents) {
      if (now - entry.at >= ANALYSIS_EVENT_REUSE_MS) recentAnalysisEvents.delete(heldKey);
    }
  }
  return id;
}

export function GameAnalysisView({
  roomId,
  gameSource = null,
}: {
  roomId: string
  gameSource?: AnalysisGameSource | null
}) {
  const [analysis, setAnalysis] = useState<GameAnalysis | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The API's code behind the message, so a limit can offer its own next step.
  const [errorCode, setErrorCode] = useState<string | null>(null);
  // Bumped by the retry button: the review effect re-runs, and the caches it
  // reads make the second pass resume instead of starting over.
  const [retryNonce, setRetryNonce] = useState(0);
  const [loading, setLoading] = useState(true);
  /**
   * Whether to explain the wait. The server does not stream a queue position, so
   * this is shown on the free plan once the wait is clearly longer than a warm
   * search - it says where the request stands, and never changes what was promised.
   */
  const [quotaNotice, setQuotaNotice] = useState<QuotaNotice | null>(null);
  const { entitlements } = usePlanEntitlements();
  // The key's ceiling is the plan's, and within it the reader picks a step in
  // settings (fast answer or the engine's real opinion). A stored choice above
  // the ceiling is clamped, never raised.
  const keyDepthCap = Math.min(18, entitlements?.maxKeyDepth ?? 8);
  const { depth: engineAskDepth } = useKeyDepth(keyDepthCap);
  /**
   * How many steps below the plan's ceiling the reader asked to go.
   *
   * The server picks the depth; this only ever lowers it, one step per press, so a
   * reader in a hurry can trade quality for time without a depth number in sight.
   * A change restarts the review effect below, which aborts the request in flight.
   */
  const [fastSteps, setFastSteps] = useState(0);
  const planDepthIndex = entitlements
    ? REVIEW_DEPTHS.findIndex((step) => step.depth === entitlements.maxLocalReviewDepth)
    : -1;
  const canGoFaster = planDepthIndex > fastSteps;

  // A review nobody answers within this window steps itself down one level, so a
  // long wait shortens on its own; the reader can still jump straight to the
  // fastest step with the button. Each step restarts the review, and the answers
  // already searched are reused from the cache, so the restart is not wasted work.
  useEffect(() => {
    if (!loading || !canGoFaster) return;
    const timer = window.setTimeout(() => {
      setFastSteps((steps) => steps + 1);
    }, 30_000);
    return () => window.clearTimeout(timer);
  }, [loading, canGoFaster, fastSteps]);

  /**
   * The moves on their own, read without waiting for the engine.
   *
   * The review is one request that returns the whole judgement of a game, and judging it
   * is a depth-12 pass over the position either side of every move — about sixteen seconds
   * for a forty-ply game on this deployment. The moves are already on the server and cost
   * nothing to read, so the game is fetched first and the board replays it while the
   * engine is still thinking. That is what chess.com does, and it is the difference between
   * a page that looks busy and a page that looks broken.
   */
  const [moves, setMoves] = useState<MoveHistoryEntry[]>([]);
  const [replayPly, setReplayPly] = useState(0);

  /**
   * The fetch waiting on the engine, so cancelling can stop the wait.
   *
   * Aborting cannot stop the server's engine pass, and is not meant to: the review is
   * cached, so the work a reader cancelled is work the next visit skips. What it stops
   * is the page sitting on a loading screen for an answer nobody asked for any more.
   */
  const abortRef = useRef<AbortController | null>(null);

  /**
   * The event id of the analysis this page was opened for.
   *
   * The effect runs again when the plan's entitlements arrive or change, and that is
   * the same visit, not a second review. A stable id per target keeps the re-run free;
   * a different room or history game gets a new id and is spent.
   */
  const analysisEventRef = useRef<{ key: string; id: string } | null>(null);

  /**
   * Whether the reader cancelled the review themselves.
   *
   * An abort rejects the fetch exactly like a failure does, and the failure path puts an
   * error on screen. Without this the cancel link would flash an error page on its way
   * to the game it is returning to.
   */
  const canceledByReader = useRef(false);

  /**
   * The ply whose key press has already spent its quota.
   *
   * The effect below can run again for the same press when the review's move list
   * settles, and React's development double-invoke runs it twice on purpose. The
   * server dedupes by event id as well, but not asking twice is cheaper and keeps a
   * single press from reading as two in the local state.
   */
  const keyQuotaStartRef = useRef<number | null>(null);
  const keyQuotaEventRef = useRef<{ start: number; eventId: string } | null>(null);

  /**
   * Which half of the sidebar is open.
   *
   * The column holds two different things that want the whole box each: the reading of
   * the game (the arc, the two accuracies, the tally behind them) and the list of moves
   * to pick from. Stacked, they are a page inside a page — the reader scrolls past the
   * verdict of the game to reach the first move and scrolls back up to remember what
   * the verdict was. The tab bar says which one is being asked for and gives the other
   * the same box, so the column stays the height of the room's sidebar either way.
   */
  const [sidebarTab, setSidebarTab] = useState<"analysis" | "coach" | "moves">(
    "analysis",
  );

  /**
   * Walks the game from the first move while the review is being computed.
   *
   * Runs only for as long as `analysis` is null, and stops on the last position rather
   * than starting the game again. It used to loop, to keep the board moving when the
   * engine took longer than the game itself — but the loop threw the timeline back to
   * zero on every pass, so the reader never saw the one thing it measures. The final
   * position plus a status line is the honest picture of a replay that has finished,
   * and the review is held back just long enough to show the bar complete.
   *
   * The first interval waits longer than the rest, because the very first reveal of a
   * board that has nothing on it but twelve pieces is the moment the reader decides
   * whether the page is working.
   */
  /**
   * How long each move of the game is held, decided by what the move was.
   *
   * Read off the real position rather than off the move list's shape, because the move
   * list says what was played and not what it did: a move is a capture only relative to
   * the pieces that were standing when it was made. Replaying the game once to ask is
   * cheaper than any way of guessing it from the notation.
   *
   * A move that cannot be replayed stops the scoring there rather than failing: the
   * remaining moves are still worth showing, just not worth measuring.
   */
  const dwellMs = useMemo<number[]>(() => {
    const dwells: number[] = [];
    if (moves.length === 0) return dwells;

    const chess = new Chess();
    let wasEndgame = false;
    for (const [index, move] of moves.entries()) {
      let notable = false;
      let isEndgame: boolean = wasEndgame;
      try {
        const played = chess.move(move.san);
        // Anything that changed the board beyond a piece walking into an empty square:
        // a capture, a king or rook stepping aside, a pawn arriving as something else.
        notable =
          Boolean(played.captured) ||
          played.flags.includes("k") ||
          played.flags.includes("q") ||
          Boolean(played.promotion) ||
          chess.isCheck() ||
          chess.isCheckmate() ||
          chess.isStalemate() ||
          chess.isDraw();
        isEndgame = materialOnBoard(chess) <= ENDGAME_MATERIAL;
      } catch {
        // Left as an ordinary move: the review will either replace this screen or fail
        // on its own, and a wrong dwell time is not worth an error here.
      }
      // The two moments the game changes shape, held even when nothing else about the
      // move is remarkable: the first move past the book, the first move played with
      // nothing left but pawns and a few pieces. The last move is the third, because
      // whatever it is, it is the one the reader was waiting for.
      const openedOut = index === OPENING_PLIES;
      const endedIntoEndgame = isEndgame && !wasEndgame;
      const isLast = index === moves.length - 1;
      dwells.push(
        notable || openedOut || endedIntoEndgame || isLast
          ? NOTABLE_DWELL_MS
          : ORDINARY_DWELL_MS,
      );
      wasEndgame = isEndgame;
    }
    return dwells;
  }, [moves]);

  /**
   * The same pacing the loading replay used, counted in whole moves.
   *
   * The autoplay steps a move at a time because every control on the page does, while
   * `dwellMs` is counted in plies, so the two move's dwells are folded into the slower of
   * the two. A move that is quiet for White and a capture for Black is one interesting
   * moment to the reader, not half of one and half of nothing.
   */
  const moveDwellMs = useMemo<number[]>(() => {
    const dwells: number[] = [];
    for (let move = 0; move * 2 < dwellMs.length; move += 1) {
      dwells.push(
        Math.max(
          dwellMs[move * 2] ?? ORDINARY_DWELL_MS,
          dwellMs[move * 2 + 1] ?? ORDINARY_DWELL_MS,
        ),
      );
    }
    return dwells;
  }, [dwellMs]);

  /**
   * Plays the game while the review is being computed, at a pace that answers the engine.
   *
   * The engine's time is not knowable in advance — it is a depth-12 pass and it costs
   * whatever the game cost — so the pace is steered rather than calculated. Each ply the
   * loop compares how much of the game has gone against how long the wait has run, and
   * stretches or compresses every dwell by that ratio. A game that would take three
   * seconds to play is run quickly; a long one is allowed to breathe, and both keep moving
   * at whatever rate keeps them finishing near the moment the review arrives.
   *
   * Correcting on the ratio rather than on the remaining time keeps it stable when the
   * engine's own duration is uneven, which it is: the cost scales with the number of
   * positions and their depth, not with the clock.
   *
   * The pacing is not reset while the replay runs. A reset on every ply would cancel the
   * correction before it could act.
   */
  useEffect(() => {
    if (analysis || moves.length === 0 || dwellMs.length === 0) return;

    setReplayPly(0);
    const startedAt = Date.now();
    let index = 0;
    let factor = 1;
    let timer = 0;

    const step = () => {
      const elapsed = Date.now() - startedAt;
      if (elapsed > 0 && index > 0) {
        // How much of the wait each ply is costing against how much of the game it
        // delivered. Above one means the replay is running late and needs to hurry.
        const perPly = elapsed / index;
        const wanted =
          dwellMs.slice(0, index).reduce((sum, ms) => sum + ms, 0) / index;
        factor = Math.min(
          MAX_SPEED_FACTOR,
          Math.max(MIN_SPEED_FACTOR, wanted / perPly),
        );
      }

      const wait = (dwellMs[index] * breathAt(elapsed)) / factor;
      index += 1;

      if (index > dwellMs.length) {
        /* The replay ends here and stays ended. It used to start again from the first
           position, which kept the board busy but threw the timeline back to zero — so
           the one thing the bar exists to show, a game walked from beginning to end,
           happened again and again and was never once seen. The final position is the
           honest picture of a finished replay, and the page says the engine is still
           working underneath it. */
        setReplayPly(dwellMs.length);
        return;
      }

      setReplayPly(index);
      timer = window.setTimeout(step, wait);
    };

    // A beat before the first move, so the reader sees the starting position rather than
    // a board that is already in motion the moment it appears.
    timer = window.setTimeout(step, NOTABLE_DWELL_MS);
    return () => window.clearTimeout(timer);
  }, [analysis, moves.length, dwellMs]);

  /**
   * The move being shown, as a count of moves played: 0 for the starting position,
   * n for the position after White's and Black's nth move.
   *
   * Indexed by move count rather than by ply because every control on the page moves
   * one whole move at a time, and a half-move is not something a reader navigating a
   * review thinks in terms of.
   */
  const [step, setStep] = useState<number | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [perspective, setPerspective] = useState<PlayerColor>("white");

  /**
   * The reader's own colour, in the engine's one-letter form.
   *
   * Read off the perspective rather than off a stored seat, because the perspective is
   * what the board is drawn from and can be turned round mid-review: whichever way it is
   * turned, the seat at the bottom is the reader's, and that is the seat whose moves the
   * arrows are green.
   */
  const ownColor = perspective === "white" ? "w" : "b";
  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null);
  const [legalTargets, setLegalTargets] = useState<Square[]>([]);
  /**
   * The moves the reader has made on the board, on top of the game.
   *
   * Empty means the board is standing on the game as it was played. Anything in it means
   * the board has left that game, and everything on the page that claims to be about the
   * game has to stop claiming it: the marker on the chart is one of those things, and
   * showing it on a position the game never reached is the chart saying a move was
   * played that was not.
   */
  const [freeMoves, setFreeMoves] = useState<FreeMove[]>([]);
  /**
   * The ply the reader branched from, kept so the chart can draw their line where it
   * left the game rather than after the last move of it.
   */
  const [branchPly, setBranchPly] = useState(0);
  const [pendingJudgement, setPendingJudgement] = useState(false);

  useEffect(() => {
    if (!entitlements) return;
    let cancelled = false;
    const controller = new AbortController();
    abortRef.current = controller;
    canceledByReader.current = false;

    const eventIdFor = (key: string): string => {
      if (analysisEventRef.current?.key !== key) {
        analysisEventRef.current = { key, id: analysisEventId(key) };
      }
      return analysisEventRef.current.id;
    };
    // A different game is a different review. The previous one is cleared before the
    // first request goes out, because the completion hold below keys on the analysis
    // being present and would otherwise find the old game's answer already there.
    setAnalysis(null);
    setMoves([]);
    setReplayPly(0);
    setStep(null);
    setLoading(true);
    setError(null);
    setErrorCode(null);

    // The server chooses the depth from the plan and the game itself; this is the
    // ceiling it will start from, lowered by the reader's «سریع‌تر» presses and also
    // used to key the browser-side cache so both halves of the review agree. A
    // speed picked in settings lowers that ceiling; it is never raised above it.
    const planCapIndex =
      planDepthIndex < 0 ? REVIEW_DEPTHS.length - 1 : planDepthIndex;
    const storedDepth = readStoredReviewDepth();
    const storedIndex =
      storedDepth === null
        ? -1
        : REVIEW_DEPTHS.findIndex((step) => step.depth === storedDepth);
    const requestedDepth =
      REVIEW_DEPTHS[
        Math.max(
          0,
          (storedIndex < 0 ? planCapIndex : Math.min(storedIndex, planCapIndex)) -
            fastSteps,
        )
      ].depth;

    if (gameSource) {
      // The review of a watched game: no token, because games from history are owned
      // rather than joined. The same owner the history list reads decides which rows
      // this browser may read, and the game itself arrives from the same endpoint the
      // watch page uses — so a watch and its review can never disagree about what
      // this reader is allowed to see.
      const owner = readHistoryOwner();
      if (!owner) {
        setError(
          "برای دیدن تحلیل این بازی، آن را از تاریخچهٔ خودت باز کن.",
        );
        setLoading(false);
        abortRef.current = null;
        return;
      }

      // The replay and the review both start from the same record, so the record is
      // fetched once. The moves land already walked through the board's own replay, so
      // the board on this page and the one on the watch page read the same record the
      // same way.
      const reviewKey = `${gameSource.source}:${gameSource.gameId}`;
      // The click's quota is spent before the browser builds the review, and the same
      // event id travels to the server fallback so a browser failure is not charged
      // twice. A fallback that never got a browser build is charged by the route.
      const eventId = eventIdFor(reviewKey);

      const loadServerHistoryAnalysis = () => {
        fetchGameHistoryAnalysis({
          source: gameSource.source,
          gameId: gameSource.gameId,
          playedAt: gameSource.playedAt,
          owner,
          depth: requestedDepth,
          eventId,
          signal: controller.signal,
        })
          .then((response) => {
            if (cancelled || canceledByReader.current) return;
            setAnalysis(response.analysis);
            recordAnalysisAnswer('server', eventId);
            // Opened on the first move, not the last, for the same reason the room's
            // review is: arriving on the final position starts the walk backwards.
            setStep((current) => current ?? 0);
          })
          .catch((cause: unknown) => {
            if (cancelled || canceledByReader.current) return;
            const quota = quotaNoticeFrom(cause);
            if (quota) {
              setQuotaNotice(quota);
              setError(quota.message);
              return;
            }
            setError(analysisErrorText(cause));
            setErrorCode(cause instanceof ChessApiError ? cause.code : null);
          });
      };

      const historyGame = fetchHistoryGame({
        source: gameSource.source,
        gameId: gameSource.gameId,
        playedAt: gameSource.playedAt,
        owner,
        signal: controller.signal,
      })
        .then((response) => {
          if (cancelled) return null;
          setMoves(buildTimeline(response.game.startFen, response.game.moves).moves);
          // The reader sits where they sat in the game, as the watch page does. The
          // route answers the seat from the provider link, so a site username that
          // differs from the provider one cannot put the reader on the wrong side.
          setPerspective(response.ownerColor ?? ownColorOf(response.game, owner));
          return response;
        })
        .catch(() => {
          // Nothing to replay, and the analysis request is still worth waiting for.
          // The loading screen it falls back to is the one this page had before.
          if (!cancelled) setMoves([]);
          return null;
        });

      void historyGame.then(async (loaded) => {
        if (cancelled || canceledByReader.current) return;
        const game = loaded?.game
        if (game) {
          const savePersonalPuzzles = (analysis: GameAnalysis) => {
            // The route answers the seat from the provider link. A null seat means
            // this reader is not one of the two players, so the review is not theirs
            // to cut puzzles out of.
            const playerColor = loaded?.ownerColor
            if (!playerColor) return
            void (async () => {
              try {
                const ratingKey =
                  owner.kind === 'account'
                    ? await fetchRatingKey(owner.username)
                    : null
                if (owner.kind === 'account' && !ratingKey) return
                const { savePlayerPuzzlesFromHistory } = await import(
                  '@/lib/chess/player-puzzles-browser'
                )
                await savePlayerPuzzlesFromHistory({
                  game,
                  analysis,
                  playerKey: buildPlayerIdentity(ratingKey),
                  playerColor,
                  source: gameSource.source,
                  sourceGameId: gameSource.gameId,
                  gameUrl:
                    gameSource.source === 'lichess'
                      ? `https://lichess.org/${gameSource.gameId}`
                      : null,
                })
              } catch (cause) {
                console.info('[analysis] personal puzzle save skipped', cause)
              }
            })()
          }
          try {
            // The plan sells the page, not the engine pass: a review answered from
            // this browser's cache is still a review. The server fallback below reuses
            // this event id, so failing over is not a second charge.
            await consumeAnalysisUse(eventId, owner);
          } catch (cause) {
            if (cancelled || canceledByReader.current) return;
            const quota = quotaNoticeFrom(cause);
            if (quota) {
              setQuotaNotice(quota);
              setError(quota.message);
              return;
            }
            const unverified = quotaUnverifiedFrom(cause);
            if (unverified) {
              setError(unverified);
              return;
            }
            console.info("[analysis] quota check failed; continuing", cause);
          }
          if (cancelled || canceledByReader.current) return;
          try {
            // The engine work moves to this device; the record it replays is the one
            // the server just authorised, so the page is not trusting the client for
            // what was played.
            const { buildBrowserHistoryReview } = await import(
              "@/lib/chess/analysis/browser-review"
            );
            const depth = effectiveReviewDepth(requestedDepth, game.moves.length);
            // The second visit to an imported game is as cheap as the first: the
            // review is keyed by the game, not by a room, and lives beside the reader
            // like every browser-built review.
            //
            // One shallower retry before the server: the plan's ceiling can be more
            // than this device can search, and the step below is still an answer
            // from the device, costing the server nothing.
            const candidates = [depth, oneStepBelow(depth)].filter(
              (candidate): candidate is ReviewDepth => candidate !== null,
            );
            for (const candidate of candidates) {
              const held = await readClientReview(reviewKey, candidate);
              if (held) {
                setAnalysis(held);
                savePersonalPuzzles(held);
                recordAnalysisAnswer('browser', eventId);
                setStep((current) => current ?? 0);
                return;
              }
              if (entitlements.plan === "free" && browserEngineUnavailable()) break;
              try {
                const analysis = await buildBrowserHistoryReview(
                  game,
                  reviewKey,
                  candidate,
                );
                if (cancelled || canceledByReader.current) return;
                await writeClientReview(reviewKey, candidate, analysis);
                setAnalysis(analysis);
                savePersonalPuzzles(analysis);
                recordAnalysisAnswer('browser', eventId);
                setStep((current) => current ?? 0);
                return;
              } catch (cause) {
                console.info(
                  "[analysis] browser review of the imported game failed at depth",
                  candidate,
                  cause,
                );
              }
            }
            markBrowserEngineUnavailable();
          } catch (cause) {
            // The browser's engine is the cheap path; the server's engine is the one
            // that still works when this device's cannot. Falling back is not an error
            // the reader needs to see.
            markBrowserEngineUnavailable();
            console.info(
              "[analysis] browser review of the imported game failed; asking the server",
              cause,
            );
            if (cancelled || canceledByReader.current) return;
          }
        }
        loadServerHistoryAnalysis();
      });

      return () => {
        cancelled = true;
        controller.abort();
        if (abortRef.current === controller) abortRef.current = null;
      };
    }

    const stored = readStoredToken(roomId);
    const storedSession = readStoredSession(roomId)?.session ?? null;
    if (!stored) {
      // Without the token the endpoint refuses, and there is nothing to review from
      // this browser: the moves live on the server under this room's session.
      setError(
        "این بازی در این مرورگر بازی نشده است، پس تحلیل آن در دسترس نیست.",
      );
      setLoading(false);
      abortRef.current = null;
      return;
    }

    // The click's event id, shared by the browser build and the server fallback so a
    // failover is one use rather than two. Paths that ask the server before this
    // browser can build are charged by the route, under the same id.
    const eventId = eventIdFor(roomId);

    let personalSnapshot: RoomSnapshot | null = null;
    let personalSeat: PlayerColor | null = null;
    const saveRoomPuzzles = (payload: GameAnalysis) => {
      if (!personalSnapshot || !personalSeat) return;
      const snapshot = personalSnapshot;
      const playerColor = personalSeat;
      void (async () => {
        try {
          const owner = readHistoryOwner();
          if (!owner) return;
          const ratingKey =
            owner.kind === 'account' ? await fetchRatingKey(owner.username) : null;
          if (owner.kind === 'account' && !ratingKey) return;
          const { savePlayerPuzzlesFromSnapshot } = await import(
            '@/lib/chess/player-puzzles-browser'
          );
          await savePlayerPuzzlesFromSnapshot({
            snapshot,
            analysis: payload,
            playerKey: buildPlayerIdentity(ratingKey),
            playerColor,
          });
        } catch (cause) {
          console.info('[analysis] personal puzzle save skipped', cause);
        }
      })();
    };

    const applyAnalysis = (payload: GameAnalysis, source: 'browser' | 'server') => {
      if (cancelled || canceledByReader.current) return;
      setAnalysis(payload);
      if (source === 'browser') saveRoomPuzzles(payload);
      recordAnalysisAnswer(source, eventId);
      // Opened on the first move, not the last: the page is a review, and a review is
      // walked from the beginning. Arriving on the final position with the graph's
      // worst moment already under the reader's eye starts the walk backwards, and the
      // move list's first entry — the one every reader wants first — is two dozen
      // presses away. The arc shows where the game ends either way; the board shows
      // where the reader is, and the reader has not moved yet.
      //
      // `current ?? 0` because the review answers after the replay has already been
      // on screen for the length of the engine's think, and a reader who stepped into
      // the game while waiting is not to be thrown back to move one when it lands.
      setStep((current) => current ?? 0);
    };

    const loadServerAnalysis = () => {
      fetchGameAnalysis({
        roomId,
        token: stored,
        depth: requestedDepth,
        eventId,
        signal: controller.signal,
      })
        .then((response) => applyAnalysis(response.analysis, 'server'))
        .catch((cause: unknown) => {
          if (cancelled || canceledByReader.current) return;
          const quota = quotaNoticeFrom(cause);
          if (quota) {
            setQuotaNotice(quota);
            setError(quota.message);
            return;
          }
          setError(analysisErrorText(cause));
          setErrorCode(cause instanceof ChessApiError ? cause.code : null);
        });
    };

    void (async () => {
      // The room is read before the review is asked for, because it says whether this
      // game can be reviewed from this browser. A bot game always can, from the answers
      // the live bar collected; a human game can for a player who sat in it, because
      // the same live path cached the answers while they played. The room read is one
      // cheap request against the engine pass it saves, and the server's anti-cheat
      // pass still reads the stored game.
      let snapshot: RoomSnapshot | null = null;
      try {
        const response = await fetchRoom(roomId, stored, controller.signal);
        snapshot = response.snapshot;
        personalSnapshot = response.snapshot;
        if (cancelled) return;
        setMoves(snapshot.moves ?? []);
        // The reader sits where they sat in the game, as the watch page does. The
        // session is the only record of that on this browser; the snapshot's seat ids
        // are the fallback for a session written before the colour was stored.
        const seat =
          storedSession?.color ??
          (storedSession?.playerId
            ? snapshot.players.white?.id === storedSession.playerId
              ? "white"
              : snapshot.players.black?.id === storedSession.playerId
                ? "black"
                : null
            : null);
        if (seat) {
          setPerspective(seat);
          personalSeat = seat;
        }
      } catch {
        // Nothing to replay, and the analysis request is still worth waiting for. The
        // loading screen it falls back to is the one this page had before.
        if (!cancelled) setMoves([]);
      }

      if (cancelled || canceledByReader.current) return;

      if (!snapshot) {
        loadServerAnalysis();
        return;
      }

      const botGame = Boolean(
        snapshot.players.white?.isBot || snapshot.players.black?.isBot,
      );
      // A spectator's browser never ran the live cache, and a review built there would
      // search the whole game from scratch in the wrong place. The server route is the
      // one that was always used for that reader.
      const satInGame =
        Boolean(storedSession?.color) ||
        Boolean(
          storedSession?.playerId &&
            (snapshot.players.white?.id === storedSession.playerId ||
              snapshot.players.black?.id === storedSession.playerId),
        );
      if (!botGame && !satInGame) {
        loadServerAnalysis();
        return;
      }

      // The same refusals the server route makes. A review of a game in progress would
      // classify moves nobody has played, and storing it would serve that partial review
      // after the game ends; an abandoned game with no moves has no result to review.
      // Asking the server keeps the page's error the one it would have shown before.
      if (
        snapshot.status === "waiting" ||
        snapshot.status === "active" ||
        (snapshot.drawReason?.startsWith("aborted:") &&
          (snapshot.moves?.length ?? 0) === 0)
      ) {
        loadServerAnalysis();
        return;
      }

      // The plan sells the page, not the engine pass: a review answered from this
      // browser's cache is still a review. The server fallback reuses this event id,
      // so failing over is not a second charge.
      try {
        await consumeAnalysisUse(eventId);
      } catch (cause) {
        if (cancelled || canceledByReader.current) return;
        const quota = quotaNoticeFrom(cause);
        if (quota) {
          setQuotaNotice(quota);
          setError(quota.message);
          return;
        }
        const unverified = quotaUnverifiedFrom(cause);
        if (unverified) {
          setError(unverified);
          return;
        }
        console.info("[analysis] quota check failed; continuing", cause);
      }
      if (cancelled || canceledByReader.current) return;

      // The same depth the server would actually run at: a long game is reviewed a
      // step shallower rather than searched until the device gives up, and the client
      // store has to key on that number or a revisit would search the whole game again.
      const depth = effectiveReviewDepth(requestedDepth, snapshot.moves?.length ?? 0);
      // One shallower retry before the server: the plan's ceiling can be more than
      // this device can search, and the step below is still an answer from the
      // device, costing the server nothing.
      const candidates = [depth, oneStepBelow(depth)].filter(
        (candidate): candidate is ReviewDepth => candidate !== null,
      );
      const { buildBrowserReviewWithMeasurement } = await import(
        "@/lib/chess/analysis/browser-review"
      ).catch(() => ({ buildBrowserReviewWithMeasurement: null }));
      if (buildBrowserReviewWithMeasurement) {
        for (const candidate of candidates) {
          const held = await readClientReview(roomId, candidate);
          if (held) {
            applyAnalysis(held, 'browser');
            return;
          }
          if (entitlements.plan === "free" && browserEngineUnavailable()) break;
          try {
            const built = await buildBrowserReviewWithMeasurement(snapshot, candidate);
            if (cancelled || canceledByReader.current) return;
            await writeClientReview(roomId, candidate, built.analysis);
            applyAnalysis(built.analysis, 'browser');
            // The same engine pass is the anti-cheat claim: it saves the server the
            // work, and the server checks a sample of claims against its own engine.
            // Best effort, and never for a bot game. The status is already a finished
            // one here, because a review is only built for a finished game.
            const botGame = Boolean(
              snapshot.players.white?.isBot || snapshot.players.black?.isBot,
            );
            if (!botGame) {
              submitAntiCheatClaim({
                roomId,
                depth: candidate,
                moveCount: snapshot.moves?.length ?? 0,
                white: {
                  meanCpLoss: built.white.meanCpLoss,
                  p25Elo: built.white.p25Elo,
                  thinkCv: built.white.thinkCv,
                },
                black: {
                  meanCpLoss: built.black.meanCpLoss,
                  p25Elo: built.black.p25Elo,
                  thinkCv: built.black.thinkCv,
                },
              });
            }
            return;
          } catch (browserError) {
            console.info(
              "[analysis] browser review failed at depth",
              candidate,
              browserError,
            );
          }
        }
      }
      markBrowserEngineUnavailable();
      if (cancelled || canceledByReader.current) return;
      loadServerAnalysis();
    })();

    return () => {
      cancelled = true;
      controller.abort();
      if (abortRef.current === controller) abortRef.current = null;
    };
  }, [roomId, gameSource, entitlements, fastSteps, retryNonce]);

  /**
   * The timeline's last instalment, paid before the review takes the screen.
   *
   * The reveal waits for the bar rather than the other way around: the answer arrives in
   * one response, so without this the loading screen is replaced on the same tick the
   * engine finishes and the bar is never once seen complete. Filling it first also means
   * the move counter lands on the last move, which is what "the analysis is done" looks
   * like on a timeline.
   */
  useEffect(() => {
    if (!loading) return;
    if (error) {
      setLoading(false);
      return;
    }
    if (!analysis) return;
    if (moves.length === 0) {
      // No replay to fill: the fallback message is replaced as soon as it is answered.
      setLoading(false);
      return;
    }
    setReplayPly(moves.length);
    const timer = window.setTimeout(
      () => setLoading(false),
      TIMELINE_FINISH_HOLD_MS,
    );
    return () => window.clearTimeout(timer);
  }, [analysis, error, loading, moves.length]);

  /** Every move in the game, interleaved and in the order played. */
  const allMoves = useMemo<AnalysisMove[]>(() => {
    if (!analysis) return [];
    return [...analysis.whiteMoves, ...analysis.blackMoves].sort(
      (a, b) => a.ply - b.ply,
    );
  }, [analysis]);

  const totalMoves = allMoves.length;

  /**
   * The ply the reader pressed the key on, or null while the key is not pressed.
   *
   * A ply and not a switch, because the key answers one question and not another: it
   * says "what should have been played here", and "here" is the move the reader is
   * standing on. Storing the ply rather than a flag is what lets the game before it stay
   * exactly as it was played — a review that rewrote the whole game would be answering a
   * different question, and would put moves the reader has already been shown back in
   * front of them as if they had been the question.
   */
  const [variationStart, setVariationStart] = useState<number | null>(null);
  const showBestLine = variationStart !== null;

  /**
   * The answer in notation, the moves the engine would have played from the one pressed
   * on. The same five plies the board draws, so the words beside the key and the pieces
   * on the board are one answer rather than two, and empty when the key is not pressed —
   * the line is what the reader asked for, and it is not left behind afterwards.
   */
  /**
   * The answer the key asked for, computed in full before any of it is shown.
   *
   * Appended to one engine search at a time: each move is the engine's answer about the
   * position the previous move produced, and that position does not exist until the
   * previous move has been played. The board stays at the position the question was
   * asked about while this is being built, so a reader waiting for the answer never sees
   * half of it being played out and then replayed from the start.
   */
  const [engineLine, setEngineLine] = useState<string[]>([]);

  /**
   * True from pressing the key until the whole answer has been computed.
   *
   * The searches take seconds — the first one is the one the reader waits for, and every
   * move after it is another search — and a key that shows nothing for five seconds is a
   * key that looks broken rather than one that is thinking. The key says it is waiting,
   * and the line beside it has somewhere for the moves to land when they come.
   */
  const [enginePending, setEnginePending] = useState(false);

  /**
   * Whether every move of the answer that can be computed has been computed, whatever
   * the reason it stopped.
   *
   * The search can end ahead of its quota when the engine has nothing more to say — a
   * position with no legal moves, a search that came back empty. `pending` alone would
   * then read true while nothing is being computed, so the board stays locked for a
   * line that will never grow. This flips once the search stops for any reason and is
   * reset when the key is pressed again.
   */
  const [engineDone, setEngineDone] = useState(false);

  /**
   * True while the finished answer is being played out on the board.
   *
   * Separate from `engineDone` because computing the answer and showing it are two
   * different waits: the reader asked for all of it, and the board starts moving only
   * once all of it exists.
   */
  const [enginePlaying, setEnginePlaying] = useState(false);

  /**
   * The engine's other answers for the position the walk is standing in, best first.
   *
   * The engine is asked for several lines at once, so the alternatives come out of the
   * same search that produced the move being played — there is nothing extra to ask for
   * and nothing extra to pay for. They are kept here because the position changes as
   * the walk goes, and the list that belongs to a position belongs to that position: the
   * reader sees White's five best answers at the turn that is White's and Black's five
   * at the turn that is Black's.
   */
  const [engineTopMoves, setEngineTopMoves] = useState<
    Array<{ san: string; cp: number }>
  >([]);

  /**
   * The engine's evaluation of the position after each computed move, in White's frame.
   *
   * One number per search, kept rather than overwritten, so the bar can follow the board
   * as the answer is played instead of jumping to the last position the engine saw while
   * the board is still standing at the first.
   */
  const [engineEvals, setEngineEvals] = useState<number[]>([]);

  /**
   * Whether the board should be showing the answer rather than the played game.
   *
   * Computing and showing are separate: until the whole answer exists, the controls keep
   * walking the played game, so the reader can look around while they wait. When the
   * last search returns they are taken back to the position the key was pressed on, and
   * from that moment the answer is what the board draws.
   */
  const lineReady = showBestLine && engineDone && engineLine.length > 0;

  /**
   * The last ply the answer reaches, and the end of the walk.
   *
   * One number rather than three places each working it out: the controls, the autoplay
   * and the replay all have to stop here, and the reason the walk ends is the same
   * reason the next button is disabled at the end of the walk — the answer is five moves
   * long and not the length of the game. Until the answer exists the whole game is
   * walkable, because the reader has not been shown the shorter one yet.
   */
  const variationEnd =
    lineReady && variationStart !== null
      ? Math.max(0, variationStart - 1) + Math.max(1, engineLine.length)
      : totalMoves;

  /**
   * The timer between two searches while the answer is being computed.
   *
   * Held in a ref rather than in state so that pressing a control of the review's own
   * can stop the computation: the answer is something the reader asked for, and a timer
   * that keeps searching after they have moved on is the timer being the reader.
   */
  const variationTimer = useRef<number | null>(null);

  /**
   * Whether the last computed move came out of the store rather than out of a search,
   * and so how long the next search waits.
   *
   * Held in a ref because it is about the computation's own pace and not about anything
   * the page renders: the search is driven by an effect that re-runs whenever the line
   * grows, and this is what tells it whether to hurry.
   */
  const lastMoveCached = useRef(false);

  /** Numbers the reader's moves as they are made, so the line can be replayed in the
      order they were played no matter what order the engine answers in. */
  const freeSeq = useRef(0);

  const stopComputation = useCallback(() => {
    if (variationTimer.current !== null) {
      window.clearTimeout(variationTimer.current);
      variationTimer.current = null;
    }
  }, []);

  const stopPlayback = useCallback(() => {
    setEnginePlaying(false);
  }, []);

  const stopVariation = useCallback(() => {
    stopComputation();
    stopPlayback();
  }, [stopComputation, stopPlayback]);

  /**
   * Whether the answer the key asked for is still being built: either the first search
   * has not returned yet, or the remaining moves are still being computed.
   *
   * While this is true the strip says it is computing and the board is closed: a reader
   * picking up a piece halfway through the answer would be standing in a position the
   * answer is about to leave, and chess.com closes the board for exactly this reason —
   * the answer belongs to the position it was asked about.
   */
  const variationComputing =
    enginePending || (showBestLine && !engineDone);

  /**
   * The key: step back to the move before the one pressed and play the answer.
   *
   * Stepping back is the half that makes it an answer. The board has to be standing in
   * the position the mistake was made in before it can show what should have been played
   * there, so the walk starts one ply earlier than the reader was and the mistake itself
   * is the first move of the answer rather than something already on the board.
   *
   * Pressed again, it puts the mistake back exactly where it was and stops the walk: the
   * reader asked a question and is finished with the answer, not left in a position
   * that never happened.
   */
  const toggleVariation = useCallback(() => {
    stopVariation();
    setVariationStart((from) => {
      if (from !== null) {
        setStep(from);
        return null;
      }
      const pressed = step ?? 0;
      setStep(Math.max(0, pressed - 1));
      return pressed;
    });
  }, [step, stopVariation]);

  /* The first question, asked as the key goes down: what should have been played here.
     The walk below cannot start without it, so this is the one search the reader waits
     for, and it is the search that makes the line the engine's own rather than a line
     stitched out of answers about a game the board has left. */
  useEffect(() => {
    if (variationStart === null) {
      keyQuotaStartRef.current = null;
      keyQuotaEventRef.current = null;
      setEngineLine([]);
      setEnginePending(false);
      setEngineTopMoves([]);
      setEngineEvals([]);
      setEngineDone(false);
      setEnginePlaying(false);
      return;
    }
    const start = variationStart;
    const head = Math.max(0, start - 1);
    setEngineDone(false);
    setEnginePlaying(false);
    setEngineLine([]);
    setEngineEvals([]);
    try {
      const chess = new Chess();
      for (let index = 0; index < head && index < allMoves.length; index += 1) {
        chess.move(allMoves[index].san);
      }
      const startFen = chess.fen();
      let cancelled = false;
      setEnginePending(true);

      if (!keyQuotaEventRef.current || keyQuotaEventRef.current.start !== start) {
        keyQuotaEventRef.current = { start, eventId: createUsageEventId() };
      }
      const eventId = keyQuotaEventRef.current.eventId;

      const ask = async () => {
        if (keyQuotaStartRef.current !== start) {
          try {
            await consumeKeyUse(eventId);
            if (cancelled) return;
            keyQuotaStartRef.current = start;
          } catch (cause) {
            if (cancelled) return;
            const quota = quotaNoticeFrom(cause);
            if (quota) setQuotaNotice(quota);
            const unverified = quotaUnverifiedFrom(cause);
            if (unverified) setError(unverified);
            setEngineLine([]);
            setEnginePending(false);
            setEngineDone(true);
            return;
          }
        }
        if (cancelled) return;
        fetchBestMove({ fen: startFen, depth: engineAskDepth })
          .then((opinion) => {
            if (cancelled) return;
            setEnginePending(false);
            if (!opinion) {
              setEngineDone(true);
              return;
            }
            setEngineEvals([evaluationAfterBestMove(opinion)]);
            setEngineTopMoves(opinion.alternatives);
            setEngineLine([opinion.best.san]);
          })
          .catch(() => {
            // No engine here. The stored answer is still worth showing, and is what the
            // board falls back to below, so the key does nothing rather than showing a
            // line the engine has not vouched for.
            if (!cancelled) {
              setEngineLine([]);
              setEnginePending(false);
              setEngineDone(true);
            }
          });
      };
      void ask();
      return () => {
        cancelled = true;
      };
    } catch {
      // A game that cannot be replayed as far as the key was pressed has no position to
      // ask about. Leaving the key waiting for an answer that was never requested would
      // keep the board closed and the cancel button up for the rest of the visit.
      setEngineLine([]);
      setEnginePending(false);
      setEngineDone(true);
    }
  }, [allMoves, variationStart, engineAskDepth]);

  /* The rest of the answer, one engine answer at a time: ask about the position the
     previous move produced, and append what comes back. The board is not moved here —
     the reader gets the whole answer before any of it is played, so the positions being
     searched are built in a local board rather than shown while they are still guesses.
     A search that fails ends the answer where it stands rather than carrying on with the
     review's answers, because the reader asked the machine and the machine's silence is
     not a licence to answer for it. */
  useEffect(() => {
    if (variationStart === null) return;
    const head = Math.max(0, variationStart - 1);
    if (engineLine.length === 0) return;

    let cancelled = false;
    const askThenAppend = async () => {
      /* From the position the mistake was made in, and not from the start of the game:
         the answer's first move is a move in the middle of it, and played on the
         opening position it is not a move at all — so the walk stopped after one move
         and reported an answer of one move long. The game up to the mistake is the
         game's own, and the answer is played on top of it. */
      const chess = new Chess();
      try {
        for (
          let index = 0;
          index < head && index < allMoves.length;
          index += 1
        ) {
          chess.move(allMoves[index].san);
        }
        for (const san of engineLine) chess.move(san);
      } catch {
        stopComputation();
        setEngineDone(true);
        return;
      }
      if (
        engineLine.length >= VARIATION_MAX_PLIES ||
        !fenHasMoves(chess.fen())
      ) {
        /* The answer is complete. Wherever the reader has walked in the game while it
           was being computed, the board goes back to the position the key was pressed
           on; the answer belongs to that position, not to the one they wandered to. */
        stopComputation();
        setStep(head);
        setEngineDone(true);
        setEnginePlaying(true);
        return;
      }
      let opinion = await fetchBestMove({
        fen: chess.fen(),
        depth: engineAskDepth,
      }).catch(() => null);
      if (cancelled) return;
      if (!opinion) {
        /* One retry. A search can fail on a busy engine or a dropped connection, and
           the answer used to end there: the same key showed four moves on one press
           and three on the next, which read as the key not knowing how long its own
           answer was. Asking once more costs one search and keeps the answer the
           length the reader expects; a second failure still ends it, because a silent
           engine is not evidence about the position. */
        opinion = await fetchBestMove({
          fen: chess.fen(),
          depth: engineAskDepth,
        }).catch(() => null);
        if (cancelled) return;
      }
      if (!opinion) {
        stopComputation();
        setStep(head);
        setEngineDone(true);
        setEnginePlaying(true);
        return;
      }
      lastMoveCached.current = opinion.cached;
      setEngineEvals((values) => [
        ...values,
        evaluationAfterBestMove(opinion),
      ]);
      setEngineTopMoves(opinion.alternatives);
      setEngineLine((line) => [...line, opinion.best.san]);
    };
    /* The delay belongs to the search that was just made rather than to the board: a
       move that was searched for is worth a beat, and a move that was kept is not. */
    variationTimer.current = window.setTimeout(
      askThenAppend,
      lastMoveCached.current ? VARIATION_CACHED_STEP_MS : VARIATION_STEP_MS,
    );
    return () => {
      cancelled = true;
      stopComputation();
    };
  }, [allMoves, engineAskDepth, engineLine, showBestLine, stopComputation, variationStart]);

  /* Play the finished answer out, one move at a time. This is the only place the board
     moves on its own while the answer is up, and it starts only after the last search
     has returned: the reader asked for the answer, not for a preview of it. Any hand on
     the controls stops it through `stopVariation`. */
  useEffect(() => {
    if (
      !enginePlaying ||
      !engineDone ||
      variationStart === null ||
      engineLine.length === 0
    ) {
      return;
    }
    const head = Math.max(0, variationStart - 1);
    const end = head + engineLine.length;
    const current = step ?? head;
    if (current >= end) {
      setEnginePlaying(false);
      return;
    }
    if (current < head) {
      setStep(head);
      return;
    }
    const timer = window.setTimeout(() => {
      setStep((value) => {
        const from = value ?? head;
        if (from < head) return head;
        return Math.min(end, from + 1);
      });
    }, VARIATION_STEP_MS);
    return () => window.clearTimeout(timer);
  }, [
    engineDone,
    engineLine.length,
    enginePlaying,
    step,
    variationStart,
  ]);

  /**
   * The board's position.
   *
   * Replayed from the start each time rather than stepped forward, because the page
   * can jump anywhere — a takeaway card, a point on the arc, a row in the list — and
   * a forward-only cursor would have to walk back through every move in between to get
   * there. A game is short enough that the replay is not worth the complexity.
   */
  /**
   * The position the reader's own moves start from: the game as it was played, or the
   * engine's answer when that is what is being shown.
   */
  const gameFen = useMemo(() => {
    if (!analysis) return "";
    const target = step ?? 0;
    try {
      const chess = new Chess();
      /* The game as it was played up to the move the key was pressed on, and the
         engine's answer from there on. Ten plies is the length of the answer: enough to
         see the mistake taken back and the chance that was missed going, and short
         enough that the board is not showing a different game for the rest of the
         session. */
      const head = lineReady
        ? Math.min((variationStart ?? 0) - 1, target)
        : target;
      const line = lineReady
        ? [
            ...allMoves.slice(0, Math.max(0, head)).map((move) => move.san),
            ...engineLine,
          ]
        : allMoves.map((move) => move.san);
      const limit = lineReady
        ? head + Math.max(0, Math.min(target - head, engineLine.length))
        : target;
      for (let index = 0; index < limit && index < line.length; index += 1) {
        /* Stop where the line stops being playable rather than falling off the end.
           The engine's line is stitched from its own answer at each ply, and those
           answers are answers about the game as it was played — so once the board has
           left the played line, a later move of the line can be a move that is not legal
           where the board now stands. Cutting the line there draws the part of it that
           can be drawn, which is the whole of the answer to the question the key was
           pressed to ask; returning nothing would have taken the board down with it. */
        try {
          chess.move(line[index]);
        } catch {
          break;
        }
      }
      return chess.fen();
    } catch {
      // A move that cannot be replayed means the stored list and the start position
      // disagree, which is a corrupt game rather than a navigation mistake. The
      // starting position is the only honest thing to show.
      return "";
    }
  }, [allMoves, step, analysis, engineLine, lineReady, variationStart]);

  /**
   * The last move the engine's answer played, as the two squares the board washes.
   *
   * Read off the answer itself rather than off the ply the page happens to be standing
   * on, so the wash and the pieces on the board cannot disagree: the board is showing
   * the position after the last move of the line, and the wash is that move.
   */
  const engineLastMove = useMemo(() => {
    const head = Math.max(0, (variationStart ?? 0) - 1);
    /* Only the part of the answer the board has reached, not the whole of it: while the
       last searches are still running and while the answer is being played out, the
       later moves are computed but not yet on the board, and washing the square of a
       move the reader has not seen played is the board showing the future. */
    const playedCount = Math.max(
      0,
      Math.min((step ?? head) - head, engineLine.length),
    );
    if (playedCount === 0) return null;
    const last = engineLine[playedCount - 1];
    try {
      const chess = new Chess();
      for (let index = 0; index < head && index < allMoves.length; index += 1) {
        chess.move(allMoves[index].san);
      }
      let played = null;
      for (let index = 0; index < playedCount; index += 1) {
        played = chess.move(engineLine[index]);
      }
      if (!played) return null;
      return {
        from: played.from as Square,
        to: played.to as Square,
        san: last,
      };
    } catch {
      return null;
    }
  }, [allMoves, engineLine, step, variationStart]);

  /** The move that produced the position on the board, or null at the start. */
  const currentMove = useMemo(() => {
    if (step === null || step === 0) return null;
    return allMoves[step - 1] ?? null;
  }, [allMoves, step]);

  /* How far into the answer the board has walked, and from where. Read here rather
     than where they are first drawn, because the coach below is about the move the
     board is showing, and while the answer is up that is the answer's own move. */
  const variationHead = Math.max(0, (variationStart ?? 1) - 1);
  const revealedLineCount = showBestLine
    ? Math.max(0, Math.min((step ?? variationHead) - variationHead, engineLine.length))
    : 0;

  /**
   * The coach's reading of the move being looked at, and the squares it names.
   *
   * The line is derived from the move alone plus a seed of game, coach and ply, so
   * walking back and forth over the same move always gives back the same sentence.
   * The marks are the same ones a lesson puts on a board: the sentence names moves
   * in notation, and marking them is how the reader connects the words to squares
   * without hunting for them.
   */
  const { coachId, setCoachId } = useCoachPreference();
  const { enabled: coachEnabled } = useCoachEnabledPreference();
  /* Whether the coach is reading the engine's answer rather than the game.
     From the first answer move on, the position on the board is one the game never
     reached, and the game's move at that ply is not the move that produced it. The
     sentence, the marked squares and the amber arrow all used to come from that game
     move, so they talked about a position the reader had already left. */
  const coachOnAnswer = lineReady && revealedLineCount > 0;
  /* The move the coach is reading: the answer's last revealed move while it is on
     the board, the game's move otherwise.
     The answer's moves are the engine's own choice, so they are classed `best` with
     no cost, and their evaluation is the one the search that produced them returned. */
  const coachMove = useMemo((): AnalysisMove | null => {
    if (!coachOnAnswer || !engineLastMove) return currentMove;
    const index = revealedLineCount - 1;
    const ply = variationHead + index + 1;
    const evalAfter = engineEvals[Math.min(index, engineEvals.length - 1)] ?? 0;
    const evalBefore = index > 0 ? (engineEvals[index - 1] ?? evalAfter) : evalAfter;
    return {
      ply,
      san: engineLastMove.san,
      from: engineLastMove.from,
      to: engineLastMove.to,
      piece: "",
      color: ply % 2 === 1 ? "white" : "black",
      class: "best",
      expectedPointsLost: 0,
      cpLoss: 0,
      isBestMove: true,
      bestMoveSan: engineLastMove.san,
      bestMoveFrom: engineLastMove.from,
      bestMoveTo: engineLastMove.to,
      note: null,
      evalBeforeCp: evalBefore,
      evalAfterCp: evalAfter,
      thinkMs: 0,
    };
  }, [
    coachOnAnswer,
    currentMove,
    engineEvals,
    engineLastMove,
    revealedLineCount,
    variationHead,
  ]);
  const coachMover = coachMove
    ? coachMove.color === "white"
      ? (analysis?.white.name ?? "")
      : (analysis?.black.name ?? "")
    : "";
  const coachGameKey =
    roomId || (gameSource ? `${gameSource.source}/${gameSource.gameId}` : "review");
  const coachIndex = coachMove
    ? allMoves.findIndex((move) => move.ply === coachMove.ply)
    : -1;
  /* The moves before the one being read, for the coach's anti-repeat rule. On the
     answer they are the game up to the branch: the answer's plies are not reviewed
     moves and have no classes for the coach to repeat. */
  const coachHistory = useMemo(
    () =>
      coachOnAnswer
        ? allMoves.slice(0, variationHead)
        : coachIndex >= 0
          ? allMoves.slice(0, coachIndex)
          : [],
    [allMoves, coachIndex, coachOnAnswer, variationHead],
  );
  const coachSituation = useMemo(() => {
    if (coachOnAnswer) {
      const line = [
        ...allMoves.slice(0, variationHead),
        ...engineLine.slice(0, revealedLineCount).map((san) => ({ san })),
      ];
      return situationAt(line, line.length - 1);
    }
    return coachIndex >= 0 ? situationAt(allMoves, coachIndex) : undefined;
  }, [allMoves, coachIndex, coachOnAnswer, engineLine, revealedLineCount, variationHead]);
  const coachOpening = useMemo(
    () =>
      coachOnAnswer
        ? openingAt(allMoves.slice(0, variationHead).map((move) => move.san))
        : coachIndex >= 0
          ? openingAt(allMoves.slice(0, coachIndex + 1).map((move) => move.san))
          : null,
    [allMoves, coachIndex, coachOnAnswer, variationHead],
  );
  /** The seat the reader played, so the coach can tell their moves from the opponent's. */
  const coachReaderColor = ownColor === "w" ? "white" : "black";
  /**
   * The ideas the position proves about this move, if any.
   *
   * The coach's own sentence already grades the move, so only the concept lines are
   * appended: the explanation's opener and closer would say the same thing twice.
   * The explanation reads the reviewed game, so it is left out on the answer: it
   * would be explaining the move the board is no longer standing on.
   */
  const coachExplanation = useMemo(() => {
    if (coachOnAnswer || !coachMove || coachIndex < 0) return null;
    if (
      coachSituation &&
      (coachSituation.mateDelivered ||
        coachSituation.stalemate ||
        coachSituation.threefold ||
        coachSituation.repetition ||
        coachSituation.insufficient ||
        coachSituation.fiftyMove)
    ) {
      return null;
    }
    return explainAt(allMoves, coachIndex, {
      gameKey: coachGameKey,
      coachId,
      moveClass: coachMove.class,
      bestMoveSan: coachMove.bestMoveSan,
      opening: coachOpening?.name ?? null,
      readerColor: coachReaderColor,
      mover: coachMover,
      evalBeforeCp: coachMove.evalBeforeCp,
      evalAfterCp: coachMove.evalAfterCp,
      expectedPointsLost: coachMove.expectedPointsLost,
      note: coachMove.note,
    });
  }, [
    coachOnAnswer,
    coachMove,
    coachIndex,
    allMoves,
    coachGameKey,
    coachId,
    coachOpening,
    coachSituation,
    coachReaderColor,
    coachMover,
  ]);
  const coachText = useMemo(() => {
    if (!coachMove) return coachIntro(coachId);
    const line = coachLine(coachId, {
      move: coachMove,
      mover: coachMover,
      gameKey: coachGameKey,
      history: coachHistory,
      situation: coachSituation,
      opening: coachOpening,
      readerColor: coachReaderColor,
    });
    const reason = coachExplanation?.reasons.slice(0, 2).join(" ");
    const danger = coachExplanation?.danger;
    return `${line}${reason ? ` ${reason}` : ""}${danger ? ` ${danger}` : ""}`;
  }, [
    coachId,
    coachMove,
    coachMover,
    coachGameKey,
    coachHistory,
    coachSituation,
    coachOpening,
    coachReaderColor,
    coachExplanation,
  ]);
  const coachMarks = useMemo(() => markNote(coachText), [coachText]);
  /**
   * The arrow for the move the coach would have played instead.
   *
   * Drawn whenever the review preferred another move, whether or not the sentence
   * happened to name it: the arrow is the one part of the advice that is the same
   * every time, and hiding it depending on which variant the sentence picked made
   * it look like the coach agreed with a move it did not. Amber rather than the
   * engine's green so the two kinds of advice cannot be mistaken for each other.
   * Nothing on the answer: the moves there are the engine's, so there is no
   * preferred alternative to point at, and the game's one is about another position.
   * Only slip-or-worse classes get the arrow: a solid move is not advised against,
   * and a shallow review can dislike a zero-loss move (42.g8=Q at depth 8).
   */
  const coachArrow = useMemo(() => {
    if (coachOnAnswer) return [];
    if (!coachMove?.bestMoveFrom || !coachMove?.bestMoveTo || coachMove.isBestMove) {
      return [];
    }
    if (!['inaccuracy', 'mistake', 'blunder', 'miss'].includes(coachMove.class)) {
      return [];
    }
    return [
      {
        from: coachMove.bestMoveFrom as Square,
        to: coachMove.bestMoveTo as Square,
        color: "amber" as const,
      },
    ];
  }, [coachMove, coachOnAnswer]);

  const currentEvalCp = currentMove ? currentMove.evalAfterCp : 0;

  /**
   * The board's position: the game or the engine's line, with whatever the reader has
   * played on top of it.
   *
   * The reader's own moves are applied last and are replayed by squares rather than by
   * notation, the same way they were validated when they were made. A busy parser never
   * has to be trusted twice: the squares are the record, and the replay walks the record.
   */
  const boardFen = useMemo(() => {
    if (gameFen === "") return "";
    /* Play the reader's moves back with the same call that validated them. A plain
        chess.js move cannot silently skip an illegal one, and the replay follows the
        recorded order — so the board the reader walks back to is the position their
        own line actually reached. */
    let fen = gameFen;
    for (const move of freeMoves) {
      const applied = applyFreeMove(
        fen,
        move.from,
        move.to,
        promotionOf(move.san),
      );
      if (!applied) break;
      fen = applied.fen;
    }
    return fen;
  }, [gameFen, freeMoves]);

  /**
   * The ply the chart should mark, and null whenever the board is not on a line the
   * chart plots.
   *
   * The chart plots the game, and it plots the reader's own moves from the move they
   * branched at. While the reader is on the engine's answer, the position on the board
   * is one neither line reaches, and a marker drawn there is the chart claiming a move
   * was played that was not. The reader's own line is plotted, so its marker follows
   * the board along it.
   */
  const chartActivePly = lineReady
    ? null
    : freeMoves.length > 0
      ? branchPly + freeMoves.length
      : (currentMove?.ply ?? null);

  /**
   * The badge the board hangs on the piece that just moved.
   *
   * It belongs to the move that produced the position on the board. While the reader is
   * on their own line that move is the last of their free moves, not the game move they
   * branched from: the branch badge stayed frozen over a square the reader had already
   * played over, naming a move the position no longer ends with. A free move the engine
   * has not judged yet has no class, and no badge is drawn for it rather than the game's
   * badge left standing in its place.
   */
  const boardMoveBadge = useMemo((): {
    square: Square;
    moveClass: MoveClass;
  } | null => {
    if (lineReady) return null;
    if (freeMoves.length > 0) {
      const last = freeMoves[freeMoves.length - 1];
      return last.moveClass
        ? { square: last.to, moveClass: last.moveClass as MoveClass }
        : null;
    }
    if (!currentMove) return null;
    return {
      square: currentMove.to as Square,
      moveClass: currentMove.class as MoveClass,
    };
  }, [lineReady, freeMoves, currentMove]);

  /**
   * What the engine says about the position on the board, asked when the reader stops.
   *
   * The position on the board, and not the one before the move being looked at. Both the
   * analysis boards this follows draw their arrow and their bar for the position in front
   * of the reader — the best available move *over the board* — and an arrow about the
   * position a move was played from points at squares whose pieces have since left or
   * arrived: the tail ends on empty board and the head lands on the piece that was played
   * instead, which reads as a mark on nothing. What should have been played at this move
   * is not lost by asking about the board: the row says it in its class and its list of
   * the best moves, and the key beside the name plays that answer out as a line.
   *
   * Asked of the engine rather than read off the stored review, because the two are not
   * the same question once a move has been taken back: the review's answer belongs to the
   * game as it was played, and the page has since walked off that game. One search per
   * position, debounced and abandoned when the reader moves on, so walking the game with
   * the arrow keys does not queue a search per move behind the one being read.
   */
  const [engineBest, setEngineBest] = useState<{
    fen: string;
    opinion: EngineOpinion;
  } | null>(null);

  useEffect(() => {
    if (!analysis || showBestLine || boardFen === "") {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      fetchBestMove({ fen: boardFen, depth: engineAskDepth })
        .then((opinion) => {
          if (!cancelled && opinion) setEngineBest({ fen: boardFen, opinion });
        })
        .catch(() => {
          /* No engine, no search, or no answer: there is no arrow to draw rather than a
             borrowed one. The stored review is the played game seen from a shallower
             search, and an arrow from it beside a deeper search's bar would ask the
             reader to read one arrow and one number as one answer when they are two.
             The board shows nothing until the engine that was asked answers. */
          if (!cancelled) setEngineBest(null);
        });
    }, ENGINE_ANSWER_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [analysis, boardFen, showBestLine, engineAskDepth]);

  /**
   * The engine's opinion about the position the board is drawing.
   *
   * Keyed by FEN and required to match, because an answer for another position is not a
   * slower answer for this one: it is an answer to a different question, and the arrow
   * and the bar would be reading it as though it were about the squares on screen.
   */
  const liveOpinion = engineBest?.fen === boardFen ? engineBest.opinion : null;

  /**
   * The last evaluation the engine actually computed, and the position it was asked
   * about.
   *
   * While a search for a newly played free move is in flight, the board is ahead of the
   * answers, and something must hold the bar in place for the frames between the move
   * and its search. The played game's value is not that something: at the start of the
   * game it is zero, which the bar draws as the middle, so a free move would be read
   * first as "even" and then as winning — two verdicts, one of which was never made. The
   * previous position's own answer is one move away from the board rather than a whole
   * branch away from the game, so it is what the bar waits on.
   */
  const lastLiveCpRef = useRef<number | null>(null);
  useEffect(() => {
    if (liveOpinion) lastLiveCpRef.current = liveOpinion.evaluationCp;
  }, [liveOpinion]);

  /**
   * What the bar is drawn with.
   *
   * One question, one source: the engine's evaluation of the position being shown. While
   * the engine's own line is playing, the number is the one that search already gave for
   * the position its move produced — the same answer the line came out of, so the bar
   * and the board cannot be describing different games. On the reader's own line, the
   * last computed value holds until the new one lands, and the bar moves once, from
   * where it stands to what the new position is worth. The played game's own value is
   * the fallback for positions on the game the engine has not answered yet, which is
   * the review's reading of that exact move.
   */
  /* The answer is one search per move, so the number that belongs to the position the
     board has reached is the one that search returned. At the last move there is no
     answer about the position after it — the answer stopped being asked for — and the
     last computed number is the honest one to hold. */
  const walkEval =
    engineEvals.length === 0
      ? 0
      : engineEvals[Math.min(revealedLineCount, engineEvals.length - 1)];

  const displayedEvalCp = lineReady
    ? walkEval
    : liveOpinion
      ? liveOpinion.evaluationCp
      : freeMoves.length > 0 && lastLiveCpRef.current !== null
        ? lastLiveCpRef.current
        : currentEvalCp;

  /**
   * The one arrow, and the colour it is drawn in.
   *
   * The rule the analysis boards use, and the only rule there is: the arrow is the
   * engine's best move *in the position on the board*, and it is green because it is the
   * best move. Whose best move that is depends on whose turn it happens to be — it is
   * the reader's move when it is their turn and the opponent's when it is the
   * opponent's — and the arrow does not change colour to say so, because a colour that
   * changes meaning with the turn is a colour the reader has to keep decoding.
   *
   * Red is the one exception, and it is an exception about what the move does rather
   * than whose it is: when it is the opponent's turn and their best move takes a piece of
   * the reader's, the arrow is drawn in the colour of a threat. The piece is read off
   * the position rather than out of the move's notation, so it is the board that decides
   * — a capture written as an `x`, an en passant written the same way, and a promotion
   * that takes something all read from the square the move lands on.
   *
   * And nothing at all is drawn when the engine's best move is the move that was played:
   * the arrow would point at the piece already standing on the square it names, and the
   * move list already reports that the move was the engine's own choice by leaving the
   * row unmarked.
   */
  const engineArrow = useMemo(() => {
    if (!liveOpinion) return null;
    const arrow = uciSquares(liveOpinion.best.uci);
    if (
      currentMove &&
      currentMove.from === arrow.from &&
      currentMove.to === arrow.to
    ) {
      return null;
    }
    const opponentToMove = liveOpinion.sideToMove !== ownColor;
    if (!opponentToMove) return { ...arrow, tone: "green" as const };
    /* What stands on the square the move lands on. Read from the position rather than
       out of the move's notation, so the board decides: an en passant capture and a
       promotion that takes something are captures the same way an ordinary one is. */
    let taken: { color: "w" | "b" } | undefined;
    try {
      taken = new Chess(boardFen).get(arrow.to);
    } catch {
      return { ...arrow, tone: "green" as const };
    }
    return {
      ...arrow,
      tone: taken?.color === ownColor ? ("red" as const) : ("green" as const),
    };
  }, [boardFen, currentMove, liveOpinion, ownColor]);

  /**
   * Where the check is on the position the board is drawing.
   *
   * The same reading the room takes, from the same helpers: the side to move's king and
   * nothing else, because only the side to move can be under attack. It is read off the
   * position being shown rather than off the game as a whole, so walking back through
   * the moves washes the square red wherever a move put a king in check and takes it
   * away again where the king came out — which is the one thing the board's own red
   * wash can say that nothing else on this page does.
   */
  const kingStateHere = useMemo(() => kingState(boardFen), [boardFen]);
  const checkSquare = kingStateHere?.square ?? null;

  /**
   * The crowns and the draw mark at the end of the game.
   *
   * Shown on the position where the game actually finished, not on every position: a
   * crown on a king that was simply in check along the way would be claiming a result
   * that had not happened. So the mated king and the winner are marked only when the
   * position drawn is mate, and the draw mark only when the game is recorded as drawn.
   *
   * The ply alone cannot decide that, which is what `onPlayedGame` adds. The key's
   * answer is walked ply by ply, so its step numbers run past the game's length and
   * land on the same number as the game's last move: on a six-ply game, two moves into
   * the answer the board stood on ply six of a position the game never reached, and the
   * draw mark went on both kings there. A reader's own moves take the board off the game
   * in the same way. A result belongs to the game, so it is drawn only while the board
   * is the game.
   */
  const onPlayedGame = !lineReady && freeMoves.length === 0;
  const atGameEnd =
    analysis !== null &&
    onPlayedGame &&
    (currentMove?.ply ?? 0) >= analysis.totalPlies;
  const matedKing =
    kingStateHere?.checkmate && atGameEnd ? kingStateHere.square : null;
  const winningKing = matedKing ? winningKingSquare(boardFen) : null;
  const drawnKings =
    atGameEnd && analysis?.status === "draw" ? bothKingSquares(boardFen) : null;

  const goTo = useCallback(
    (next: number) => {
      setIsPlaying(false);
      // Stepping by hand ends the playback, not the computation: the reader is allowed
      // to look around the game while the answer is still being built, and the answer
      // goes back to its own position when it is ready.
      stopPlayback();
      setFreeMoves([]);
      setBranchPly(0);
      freeSeq.current = 0;
      setSelectedSquare(null);
      setLegalTargets([]);
      // Capped at the end of the answer once it is on the board: past its last move
      // there is nothing to show, and the game it would continue into is a different
      // position from the one the reader asked about. While it is still being computed
      // the whole game is walkable, because the shorter walk is not what is on screen.
      setStep(Math.max(0, Math.min(variationEnd, next)));
    },
    [stopPlayback, variationEnd],
  );

  const goToFirst = useCallback(() => goTo(0), [goTo]);
  const goToLast = useCallback(() => goTo(variationEnd), [goTo, variationEnd]);
  const goToPrevious = useCallback(
    () => goTo((step ?? variationEnd) - 1),
    [goTo, step, variationEnd],
  );
  const goToNext = useCallback(
    () => goTo((step === null || step === 0 ? 0 : step) + 1),
    [goTo, step],
  );

  /**
   * The arrow keys walk the line, as they do on the board and in the puzzle tab.
   *
   * Left goes back and right goes forward because that is where the two buttons
   * either side of ▶ are, and the keys follow the controls rather than the reading
   * direction. A modifier is somebody else's chord, and an arrow inside a form
   * belongs to the field.
   */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.metaKey || event.ctrlKey) return;
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        goToPrevious();
        return;
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        goToNext();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [goToNext, goToPrevious]);

  const canGoPrevious = (step ?? totalMoves) > 0;
  const canGoNext = step !== null && step < variationEnd;
  const canAutoplay = totalMoves > 0 && step !== null && step < variationEnd;

  // The autoplay. Driven by a timer rather than by an interval so the state settles
  // before the next step, and torn down the moment the reader touches anything.
  useEffect(() => {
    if (!isPlaying || step === null) return;
    if (step >= variationEnd) {
      setIsPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setStep((current) =>
        current === null ? null : Math.min(variationEnd, current + 1),
      );
    }, moveDwellMs[step] ?? AUTOPLAY_ORDINARY_MS);
    return () => window.clearTimeout(timer);
  }, [isPlaying, step, variationEnd, moveDwellMs]);

  /**
   * Clicking the board.
   *
   * Two clicks make a move: one on the piece, one on the square it can reach. Every
   * square it can reach is lit, so the second click cannot be wrong — and a click on
   * anything else is not a move either way.
   *
   * Free play is outside the recorded game, not outside the rules of chess: white and
   * black take turns, and only the side to move can be picked up — a rule `freeMoveTargets`
   * answers for, so a move that would leave a king in check cannot be made, and neither
   * can one made out of turn.
   *
   * A move made here is not a move of the game, so it is kept apart from one: the game
   * line, the tally and the mark on the chart all stay as they were, and the reader's
   * own moves are added to the chart beside the game rather than into it.
   */
  const handleSquareClick = useCallback(
    (square: Square) => {
      if (selectedSquare === square) {
        setSelectedSquare(null);
        setLegalTargets([]);
        return;
      }
      if (!boardFen) return;
      /* The board is closed while the answer is being built. A pick-up here would be
           answered by the arrow and the bar of a position the walk is about to leave,
           and the reader asked for the answer before asking for their own line — chess.com
           holds the board for the same wait. Navigation by the controls still goes, they
           step along the answer the board is showing rather than leaving it. */
      if (variationComputing) return;

      // The second click of a move, when the square it names is somewhere the piece can go.
      if (selectedSquare && legalTargets.includes(square)) {
        const from = selectedSquare;
        const applied = applyFreeMove(
          boardFen,
          from,
          square,
          promotionFor(boardFen, from, square),
        );
        setSelectedSquare(null);
        setLegalTargets([]);
        if (!applied) return;

        /* Judged by the engine before it is drawn, and drawn before it is judged: the
           reader's move goes on the board at once because they made it, and its number
           and its class arrive when the search that can answer for them does. A point
           with no number is not drawn rather than drawn at zero, which would put a
           position nobody measured on the same axis as the ones that were. */
        setPendingJudgement(true);
        if (freeMoves.length === 0) setBranchPly(currentMove?.ply ?? 0);
        const seq = ++freeSeq.current;
        /* The rows carry the number they were made with, and are stored sorted by it:
            answers arrive in no particular order, so an append of whatever landed last
            would leave the replayed line out of step with the moves the reader played. */
        const played = {
          from,
          to: square,
          promotion: promotionFor(boardFen, from, square),
        };
        const record = (row: FreeMove): void => {
          setFreeMoves((current) =>
            [...current, row].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0)),
          );
        };
        /* On the board the moment the click is read: the reader made the move, and the
            board that waits seconds for a search to confirm what already happened
            misses the move they are still looking at. The judgement below replaces
            this row in place once it exists. */
        record({
          san: applied.san,
          from,
          to: square,
          color: applied.color,
          seq,
          evaluationCp: null,
          moveClass: null,
          expectedPointsLost: null,
        });
        const judge = (row: FreeMove): void => {
          setFreeMoves((current) =>
            current.map((existing) =>
              existing.seq === seq &&
              existing.from === from &&
              existing.to === square
                ? {
                    ...existing,
                    evaluationCp: row.evaluationCp,
                    moveClass: row.moveClass,
                    expectedPointsLost: row.expectedPointsLost,
                  }
                : existing,
            ),
          );
        };
        fetchBestMove({ fen: boardFen, depth: engineAskDepth, played })
          .then((answer) => {
            if (answer?.played) {
              judge({
                ...answer.played!,
                seq,
                evaluationCp: answer.played!.evaluationCp,
                moveClass: answer.played!.moveClass,
              });
            }
            /* No judgement, and the row already stands on the board with no number:
               an answer that never arrives leaves the move played and unlabeled, which
               is the truth rather than a failure. */
          })
          .catch(() => {
            /* As above: the move was real, whether or not the engine could be asked
               about it this once. */
          })
          .finally(() => setPendingJudgement(false));
        return;
      }

      const destinations = freeMoveTargets(boardFen, square);
      // Selecting an empty square clears rather than showing nothing: a selection with
      // no highlights reads as a broken board.
      setSelectedSquare(destinations.length > 0 ? square : null);
      setLegalTargets(destinations);
    },
    [
      boardFen,
      selectedSquare,
      legalTargets,
      freeMoves.length,
      currentMove?.ply,
      engineAskDepth,
      variationComputing,
    ],
  );

  /**
   * The position the replay is showing, replayed from the start.
   *
   * The starting point of the game rather than of the review: this is a recording of
   * what was played, and the review has not started yet.
   */
  const replayFen = useMemo(() => {
    if (moves.length === 0) return "";
    try {
      const chess = new Chess();
      for (
        let index = 0;
        index < replayPly && index < moves.length;
        index += 1
      ) {
        chess.move(moves[index].san);
      }
      return chess.fen();
    } catch {
      // A move that will not replay is a stored list that disagrees with the start
      // position. The review will either succeed and replace this or fail on its own.
      return "";
    }
  }, [moves, replayPly]);

  /**
   * Where cancelling the review returns the reader.
   *
   * The same address the error screen offers: the game the review was opened from. A
   * reader who changes their mind wants their game back, not a dead end.
   */
  const backHref = gameSource
    ? `/game/${gameSource.source}/${gameSource.gameId}${
        gameSource.playedAt
          ? `?playedAt=${encodeURIComponent(gameSource.playedAt)}`
          : ""
      }`
    : roomId
      ? `/online?room=${roomId}`
      : "/";

  const cancelAnalysis = useCallback(() => {
    canceledByReader.current = true;
    abortRef.current?.abort();
  }, []);

  const cancelLink = (
    <a
      href={backHref}
      onClick={cancelAnalysis}
      className="shrink-0 rounded-[4px] border border-[#3f3b38] px-2.5 py-1 text-xs font-medium text-[#b9b5ae] transition-colors hover:border-[#5c5852] hover:bg-[#403d39] hover:text-[#f0f0f0]"
    >
      لغو تحلیل
    </a>
  );

  // One press is the whole offer: it drops to the fastest step (the plan's index
  // is the number of steps above depth eight) and the button then disappears.
  const fastButton = canGoFaster ? (
    <button
      type="button"
      onClick={() => setFastSteps(planDepthIndex < 0 ? REVIEW_DEPTHS.length - 1 : planDepthIndex)}
      data-testid="analysis-faster"
      className="shrink-0 rounded-[4px] border border-[#4a4744] px-2.5 py-1 text-xs font-medium text-[#d9d4cd] transition-colors hover:border-[#5c5852] hover:bg-[#403d39] hover:text-[#f0f0f0]"
    >
      سریع‌تر
    </button>
  ) : null;

  if (loading) {
    // With no moves to show, there is nothing to replay and a board with no pieces on it
    // would be worse than a sentence saying what is happening.
    if (!replayFen) {
      return (
        <main className="flex min-h-screen flex-col bg-[#302e2c] text-[#f0f0f0] lg:flex-row">
          <PageRail activeDestinationId="game" />
          <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4">
            <p
              className="text-sm text-[#b9b5ae]"
              data-testid="analysis-loading"
            >
              در حال تحلیل بازی.
            </p>
            <div className="flex items-center gap-2">
              {fastButton}
              {cancelLink}
            </div>
          </div>
        </main>
      );
    }

    const playedMovesInGame = Math.ceil(replayPly / 2);
    const totalMovesInGame = Math.ceil(moves.length / 2);
    const atEnd = replayPly >= moves.length;
    const finished = analysis !== null;
    const timelinePercent =
      totalMovesInGame > 0
        ? Math.round((playedMovesInGame / totalMovesInGame) * 100)
        : 0;

    return (
      <main
        className="flex min-h-screen flex-col bg-[#302e2c] py-4 text-[#f0f0f0] sm:py-5 lg:flex-row"
        data-testid="analysis-replay"
      >
        <PageRail activeDestinationId="game" />
        <div className="mx-auto flex w-full max-w-[1180px] flex-1 flex-col gap-3 px-2 sm:px-4 lg:min-w-0">
          <header className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-3">
              <h1
                className="flex min-w-0 items-baseline gap-2 text-sm font-medium text-[#b9b5ae]"
                data-testid="analysis-loading"
              >
                <span
                  className={[
                    "inline-block h-1.5 w-1.5 shrink-0 self-center rounded-full",
                    finished
                      ? "bg-[#b9ca43]"
                      : "animate-pulse bg-[#b9ca43]",
                  ].join(" ")}
                  aria-hidden="true"
                />
                <span className="truncate">
                  {finished
                    ? "تحلیل آماده شد"
                    : atEnd
                      ? "در حال بررسی نهایی"
                      : "در حال تحلیل بازی"}
                </span>
                <span className="shrink-0 text-xs text-[#7e766f]">
                  {playedMovesInGame} از {totalMovesInGame}
                </span>
              </h1>
              <div className="flex shrink-0 items-center gap-2">
                {fastButton}
                {cancelLink}
              </div>
            </div>
            {/* One thin rule under the row, which is the whole header: the bar is the
                timeline and the line above it is the status. The paragraph that used to
                sit here explained what the board was already showing. */}
            <div
              className="h-1 w-full overflow-hidden rounded-full bg-[#3f3b38]"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={totalMovesInGame}
              aria-valuenow={playedMovesInGame}
              aria-label="پیشرفت تحلیل بازی"
            >
              <div
                className="h-full rounded-full bg-[#b9ca43] transition-[width] duration-500"
                style={{ width: `${timelinePercent}%` }}
              />
            </div>
          </header>

          <section className="mx-auto w-full max-w-[min(100%,560px)]">
            {/* The move that is being played, so the board marks it the way the review
                marks every other move and the replay is legible as a game rather than
                as pieces teleporting. */}
            <ChessBoard
              fen={replayFen}
              perspective={perspective}
              lastMove={
                replayPly > 0 && replayPly <= moves.length
                  ? {
                      from: moves[replayPly - 1].from,
                      to: moves[replayPly - 1].to,
                      san: moves[replayPly - 1].san,
                    }
                  : null
              }
              selectedSquare={null}
              highlightedMoves={[]}
              onSquareClick={() => undefined}
              disabled
            />
          </section>
        </div>
      </main>
    );
  }

  if (error || !analysis) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-[#302e2c] text-[#f0f0f0] lg:flex-row">
        <PageRail activeDestinationId="game" />
        <div className="mx-4 flex max-w-md flex-1 flex-col justify-center rounded-[4px] bg-[#262421] p-5 text-center">
          <p
            className="text-sm leading-6 text-[#b9b5ae]"
            data-testid="analysis-error"
          >
            {error ?? "تحلیل بازی در دسترس نیست."}
          </p>
          {errorCode === "ENGINE_BUDGET_EXCEEDED" ? (
            <a
              href="/pricing"
              data-testid="analysis-upgrade"
              className="mt-4 inline-block rounded-[4px] border border-[#c9a86a]/60 bg-[#c9a86a]/10 px-4 py-2 text-sm font-semibold text-[#e0c690] transition-colors hover:bg-[#c9a86a]/20"
            >
              با خرید اشتراک لازم نیست منتظر بمانی
            </a>
          ) : null}
          <button
            type="button"
            data-testid="analysis-retry"
            onClick={() => setRetryNonce((current) => current + 1)}
            className="mt-4 inline-block rounded-[4px] bg-[#81b64c] px-4 py-2 text-sm font-semibold text-[#151510] transition-colors hover:bg-[#93c95c]"
          >
            تلاش دوباره
          </button>
          {gameSource ? (
            <a
              href={`/game/${gameSource.source}/${gameSource.gameId}${
                gameSource.playedAt ? `?playedAt=${encodeURIComponent(gameSource.playedAt)}` : ""
              }`}
              className="mt-4 inline-block rounded-[4px] bg-[#403d39] px-4 py-2 text-sm font-semibold text-[#f0f0f0] transition-colors hover:bg-[#4a4744]"
            >
              بازگشت به بازی
            </a>
          ) : (
            <a
              href={`/online?room=${roomId}`}
              className="mt-4 inline-block rounded-[4px] bg-[#403d39] px-4 py-2 text-sm font-semibold text-[#f0f0f0] transition-colors hover:bg-[#4a4744]"
            >
              بازگشت به اتاق
            </a>
          )}
        </div>
        {quotaNotice ? (
          <QuotaLimitDialog
            notice={quotaNotice}
            onClose={() => setQuotaNotice(null)}
          />
        ) : null}
      </main>
    );
  }

  const whiteSeat = analysis.white;
  const blackSeat = analysis.black;
  const topSeat = perspective === "white" ? blackSeat : whiteSeat;
  const bottomSeat = perspective === "white" ? whiteSeat : blackSeat;

  return (
    <main className="flex h-[100dvh] flex-col overflow-x-hidden overflow-y-auto bg-[#1E1E1E] px-0 pb-0 pt-0 text-[#f0f0f0] sm:px-0 sm:pb-0 sm:pt-0 lg:h-screen lg:flex-row lg:overflow-hidden lg:pb-2 lg:bg-[#262626]">
      <PageRail activeDestinationId="game" />
      <div className="mx-auto flex w-full max-w-none flex-1 flex-col gap-3 lg:min-h-0 lg:min-w-0 lg:flex-1 lg:overflow-hidden">
        {/* The room's own shell, taken verbatim: the board column first — in a
            right-to-left page the first grid column is the right-hand one, so the board
            sits under the rail on the right and the panel stands on the left — and the
            panel column 300px, the width the room's sidebar uses. Two pages about one
            game that measure the same parts differently read as two different games.

            `lg:h-screen lg:overflow-hidden` is the other half of that, and it is what
            makes the two pages behave alike: the room is a fixed window with the board
            sized to the height it has, and a review that grows a page-wide scrollbar
            turns the board into something the reader has to scroll back to. */}
        {/* The one-column grid is explicit here rather than left to the implicit
            `auto` track. An auto track takes its width from its contents, and the best
            move key's answer is nowrap text inside the board column: as the engine's
            line grew, its max-content width grew the track past the window. The board
            is sized as a share of that track, so it stretched with it and could be
            panned sideways — a phone reads that as a zoomed page, and it stayed that
            way until the key was switched off. `minmax(0, 1fr)` is what the wide layout
            already uses; a one-column stack needs it just as much. */}
        <section className="grid flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[auto_1fr] gap-x-4 gap-y-0 lg:min-h-0 lg:grid-cols-[minmax(0,1fr)_300px] lg:grid-rows-[minmax(0,1fr)] lg:gap-y-4">
          {/* Read top to bottom in the order the questions arrive: what happened in the
              game, then how each side did, then the list to pick a move from. A panel
              describing the selected move used to sit between the two, and it repeated
              what the board already marks and the list already names — the badge for
              the move being looked at was printed twice on the same page. */}
          {/* The one column on the page that is allowed to scroll, because it is the one with
              more in it than a window holds: the room's sidebar is a fixed box and its
              move list scrolls inside it, and this column is that box. `h-full` against
              the grid row and `min-h-0` are what make it a scroll box rather than a
              column that drags the page taller than the window.

              The ground is the page's own, so the cards inside it (still drawn in the
              panel colour) are what read as the panel and the column reads as the desk
              they sit on. The air above the first card is drawn in this column's colour
              on a narrow screen for the same reason the room draws its board column's. */}
          <div className="flex w-full flex-col gap-3 overflow-hidden bg-[#1E1E1E] pt-4 lg:order-last lg:h-full lg:min-h-0 lg:overflow-y-auto lg:pt-0">
            {/* The bar is drawn in the column's own colour and separated by one rule
                rather than a panel of its own, so the two tabs read as two views of one
                column instead of two more cards stacked on the desk. */}
            <div
              className="flex shrink-0 items-stretch gap-1 border-b border-[#3f3b38] px-1"
              role="tablist"
              aria-label="بخش‌های تحلیل"
            >
              {(
                [
                  { id: "analysis", label: "تحلیل" },
                  { id: "coach", label: "مربی" },
                  { id: "moves", label: "حرکات" },
                ] as const
              ).map((tab) => {
                const selected = sidebarTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    id={`analysis-tab-${tab.id}`}
                    aria-selected={selected}
                    aria-controls="analysis-sidebar-panel"
                    onClick={() => setSidebarTab(tab.id)}
                    className={[
                      "-mb-px border-b-2 px-3 py-2 text-sm font-semibold transition-colors",
                      selected
                        ? "border-[#81b64c] text-[#f0f0f0]"
                        : "border-transparent text-[#b9b5ae] hover:text-[#f0f0f0]",
                    ].join(" ")}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div
              id="analysis-sidebar-panel"
              role="tabpanel"
              aria-labelledby={`analysis-tab-${sidebarTab}`}
              className={[
                "flex flex-col gap-3",
                sidebarTab === "moves" ? "lg:min-h-0 lg:flex-1" : "",
              ].join(" ")}
            >
              {/* The arc of the whole game comes before the tally of it. Both summarise the
                  same game and both are read top to bottom, so the shape of what happened
                  belongs above the count of how it was played: a reader who stops after the
                  graph still knows the story, and one who wants the numbers has them next. */}
              {sidebarTab === "analysis" ? (
                <>
                  {/* The reader's own moves are a second line on the arc, branching
                      from the move they left the game at and judged by the same engine
                      and the same bands as the game's own moves. That is what makes a
                      position they set up by hand readable as an evaluation: the chart
                      answers "what was that move worth" beside the game it was tried on. */}
                  <GameArcChart
                    data={toArcData(analysis.whiteMoves, analysis.blackMoves)}
                    freeMoves={freeMoves}
                    branchPly={branchPly}
                    totalPlies={analysis.totalPlies}
                    activePly={chartActivePly}
                    onSelectPly={(ply) => goTo(ply)}
                  />

                  {analysis.available ? (
                    <AccuracyOverview
                      white={whiteSeat}
                      black={blackSeat}
                      perspective={perspective}
                    />
                  ) : (
                    <section className="rounded-[4px] bg-[#262421] p-3.5">
                      <p className="text-sm leading-6 text-[#b9b5ae]">
                        {analysis.unavailableReason}
                      </p>
                    </section>
                  )}

                  {/* The tally comes after the two figures it decomposes rather than before
                      them: the reader takes the number first and then wants to know what it
                      was made of, and the table's own header repeats the names printed above
                      it. */}
                  <AnalysisTakeaways
                    whiteMoves={analysis.whiteMoves}
                    blackMoves={analysis.blackMoves}
                    white={whiteSeat}
                    black={blackSeat}
                    perspective={perspective}
                    onSelectPly={(ply) => goTo(ply)}
                  />
                </>
              ) : sidebarTab === "coach" ? (
                <CoachPanel coachId={coachId} onChange={setCoachId} line={coachText} />
              ) : (
                <AnalysisMoveList
                  moves={allMoves}
                  /* Nothing in the game is the move being looked at while the engine's
                     answer is on the board: the position on it is not one this game ever
                     reached, so a row lit up among them would be saying the reader is
                     standing on a move of the game they are not standing on. The answer
                     is marked where it is written — beside the key. */
                  activePly={lineReady ? null : (currentMove?.ply ?? null)}
                  onSelectPly={(ply) => goTo(ply)}
                />
              )}
            </div>
          </div>

          {/* First on a phone and last on a wide screen. Stacked, the board is what the page is
              for and it is the only part of it that needs to be seen without scrolling;
              side by side there is room for both and the board takes the right, which is
              where the first grid column is in a right-to-left page.

              The frame is the room's: a darker ground behind the tags and the board, the
              one place the room draws a surface instead of the page's own. `self-start`
              for the same reason the room has it — a grid item stretches to its row, and
              this row is as tall as the analysis column beside it, so without it the
              board's ground would carry on down the page past the board. */}
          <div className="order-first flex flex-col items-center gap-3 bg-[#1e1e1e] pt-4 pb-4 lg:order-first lg:self-start">
            <div className="relative mx-auto w-full" style={PANEL_WIDTH}>
              <CoachBubble line={coachText} visible={coachEnabled} />
              <AnalysisPlayerTag
                player={topSeat}
                edge="top"
                ownColor={perspective}
                fen={boardFen}
                variationToggle={{
                  active: showBestLine,
                  onToggle: toggleVariation,
                  line: engineLine,
                  pending: variationComputing,
                  maxMoves: VARIATION_MAX_PLIES,
                  topMoves: engineTopMoves,
                  startPly: Math.max(0, (variationStart ?? 1) - 1),
                }}
              />
              {/* The evaluation bar along the board's own left edge, in a row with the
                  board rather than painted behind it. It was painted behind it so it could
                  reach the panel's edge, but a measurement drawn that wide stops being a
                  measurement of the position and becomes a slab of the panel's ground with
                  a line across it — and its width then depended on how much slack the
                  board happened to leave, so the same bar was a sliver on one window and a
                  column on the next. Beside the board at a fixed width, it is the same
                  object on every screen, and the reading on it has room to be a reading.

                  After the board in the source, which in a right-to-left row is the board's
                  left edge, so the two share an edge with nothing drawn between them. */}
              <div className="flex items-stretch">
                <div className="min-w-0 flex-1">
                  <ChessBoard
                    fen={boardFen}
                    /* Which move is washed on the board: the move the game played, or —
                       while the engine's answer is on it — the last move of the answer.
                       The wash is the only mark the answer gets on the board, so the
                       squares it washes are exactly the squares it played on and the
                       reader can watch the line move without the game's own history
                       being marked as if it were on the board. */
                    lastMove={
                      lineReady
                        ? (engineLastMove as {
                            from: Square;
                            to: Square;
                            san: string;
                          } | null)
                        : currentMove
                          ? {
                              from: currentMove.from as Square,
                              to: currentMove.to as Square,
                              san: currentMove.san,
                            }
                          : null
                    }
                    /* The class the engine gave the move being looked at, badged above
                       the piece it landed on. The same mark the move list prints on the
                       row and the arc prints on the game: three places saying one thing
                       about one move, and the board is the one the reader is already
                       looking at. Null at the starting position, which is not a move. */
                    /* The badge marks the move that was played, so it goes with the
                       arrow when the board stops showing that move — and it follows the
                       reader's own line when they play one. */
                    moveClassBadge={boardMoveBadge}
                    /* The squares the coach's sentence names, marked the way a lesson
                       marks them: the played move and the engine's alternative are
                       written in notation, so both light up as the reader reads. */
                    markedSquares={coachEnabled ? coachMarks.squares : undefined}
                    perspective={perspective}
                    selectedSquare={selectedSquare}
                    highlightedMoves={legalTargets}
                    /* The same marks the room puts on its own board: the checked king's
                       square in red wherever the walk has landed, and the crowns on both
                       kings at the position where the game ended. */
                    /* The engine's best move in the position on the board, drawn from
                       that position's own answer and from nothing else. The review's best
                       move is not used as a stand-in: it came from a shallower search of
                       the game as it was played, and setting it under a deeper search's
                       bar asks the reader to take one arrow and one number as one answer
                       when they are two. No answer yet means no arrow, which is what the
                       engine's silence means. */
                    /* The coach's suggested move wins the arrow when it has one:
                       it is the move the sentence beside the board is about, and
                       two arrows pointing at two different "best" moves would
                       make the reader choose between them. */
                    coachArrows={coachEnabled ? coachArrow : []}
                    greenArrow={
                      coachArrow.length === 0 && engineArrow?.tone === "green"
                        ? engineArrow
                        : null
                    }
                    redArrow={
                      coachArrow.length === 0 && engineArrow?.tone === "red"
                        ? engineArrow
                        : null
                    }
                    checkSquare={checkSquare}
                    checkmate={
                      matedKing
                        ? {
                            square: matedKing,
                            color: kingStateHere?.color ?? "w",
                          }
                        : null
                    }
                    winningKing={winningKing}
                    drawKings={drawnKings}
                    onSquareClick={handleSquareClick}
                  />
                </div>
                {/* `items-stretch` on the row is what makes the bar the board's height;
                    a height of its own would be measured against a row whose height the
                    board is still deciding. */}
                <EvaluationBar cp={displayedEvalCp} perspective={perspective} className="w-[20px]" />
              </div>
              <AnalysisPlayerTag
                player={bottomSeat}
                edge="bottom"
                ownColor={perspective}
                fen={boardFen}
                /* Given to both tags and placed by the one that is the reader's own
                   seat: which tag that is is a question about the board's direction, and
                   the key belongs beside the reader's own name whichever way it is
                   turned. */
                variationToggle={{
                  active: showBestLine,
                  onToggle: toggleVariation,
                  line: engineLine,
                  pending: variationComputing,
                  maxMoves: VARIATION_MAX_PLIES,
                  topMoves: engineTopMoves,
                  startPly: Math.max(0, (variationStart ?? 1) - 1),
                }}
              />
            </div>

            <div className="mx-auto w-full px-2" style={PANEL_WIDTH}>
              <MoveControls
                canGoPrevious={canGoPrevious}
                canGoNext={canGoNext}
                canAutoplay={canAutoplay}
                isPlaying={isPlaying}
                onFirst={goToFirst}
                onPrevious={goToPrevious}
                onNext={goToNext}
                onLast={goToLast}
                onTogglePlay={() => setIsPlaying((playing) => !playing)}
              />
            </div>
          </div>
        </section>
      </div>
      {quotaNotice ? (
        <QuotaLimitDialog
          notice={quotaNotice}
          onClose={() => setQuotaNotice(null)}
        />
      ) : null}
    </main>
  );
}

/**
 * Whose move it is on the board right now.
 *
 * Null at the starting position, where the board is before anybody has played, so the
 * two tags are both inactive rather than one of them claiming the move.
 */
/**
 * One seat's tag, which is the room's own player strip rather than a copy of it.
 *
 * The tag this replaced was drawn to look like the room's row and did not quite: no
 * portrait, no rating, no captures, and a badge of its own where the room has the picture.
 * A second version of a row the reader has just been looking at is a row they have to
 * read twice, so this renders the strip component itself — the same portrait, the same
 * name and rating, the same captured material under the name — and leaves out the two
 * things that make no sense once a game is over: the clock, which has stopped, and the
 * result delta, which the review states in words above it.
 *
 * The corner facing away from the board is rounded here rather than in the strip, which
 * has none because in the room it runs the full width of the window. Clipped, so the
 * strip's own background is rounded with it.
 *
 * The accuracy used to sit at the end of this row. It is printed once in the panel above,
 * as a figure the size of the portrait it belongs to, and a third copy of it beside the
 * board is one more number than the page needs.
 */
function AnalysisPlayerTag({
  player,
  edge,
  ownColor,
  fen,
  variationToggle = null,
}: {
  player: AnalysisPlayer;
  edge: "top" | "bottom";
  /** The seat the reader sat at, which is the seat the better-moves key belongs to. */
  ownColor: PlayerColor;
  /** The position being looked at, which is what the captured material is read off. */
  fen: string;
  /** The key that swaps the board between the game and the engine's line. */
  variationToggle?: {
    active: boolean;
    onToggle: () => void;
    /** The engine's moves from the pressed one on, written beside the key. */
    line?: string[];
    /** True while the first of those moves is being searched for. */
    pending?: boolean;
    /** How many moves the answer runs to at most. */
    maxMoves?: number;
    /** The engine's other answers for the position being shown. */
    topMoves?: Array<{ san: string; cp: number }>;
    /** The plies of the game played before the answer's first move, which is what
     *  numbers the answer's plies with the game's own numbering. */
    startPly?: number;
  } | null;
}) {
  return (
    <div
      className={
        edge === "top"
          ? "overflow-hidden rounded-t-[4px]"
          : "overflow-hidden rounded-b-[4px]"
      }
      data-testid={`analysis-tag-${player.color}`}
    >
      <PlayerStrip
        color={player.color}
        name={botSeatLabel(player.name)}
        playerId={player.playerId}
        rating={player.rating}
        deviation={null}
        isBot={player.isBot}
        botRating={player.botRating}
        fen={fen}
        remainingMs={0}
        activeSince={null}
        running={false}
        result={null}
        testIdPrefix={player.color === ownColor ? "own" : "opponent"}
        /* One strip and not two: it is one switch over the whole board, and two of them
           would be two things that look as though they could disagree. It goes on the
           reader's own strip beside the reader's name, whatever way the board is turned. */
        variationToggle={player.color === ownColor ? variationToggle : null}
        showClock={false}
      />
    </div>
  );
}

/**
 * One tile of the walk, drawn the way the room draws it.
 *
 * The five steps were characters (`|<`, `<`, `▶`) on a flat row, and the room moved to
 * filled tiles with the same shapes in them. Two lists of moves walked with two sets of
 * controls that do not look like each other is one of the small things that makes a
 * review feel like a different site from the room it came out of, so the tiles here are
 * the room's: the same height, the same floor width, the same gradient, the same shape
 * when it cannot be pressed.
 */
function MoveNavButton({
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
 * The five steps as shapes rather than characters: `|<` and `<` cannot be scaled or
 * aligned with the play triangle beside them, and they render at whatever weight the
 * board font happens to carry.
 */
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

function MoveControls({
  canGoPrevious,
  canGoNext,
  canAutoplay,
  isPlaying,
  onFirst,
  onPrevious,
  onNext,
  onLast,
  onTogglePlay,
}: {
  canGoPrevious: boolean;
  canGoNext: boolean;
  canAutoplay: boolean;
  isPlaying: boolean;
  onFirst: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onLast: () => void;
  onTogglePlay: () => void;
}) {
  // Left to right on purpose: first, back, play, forward, last, the same order and the
  // same direction as the room's. `dir="ltr"` is what keeps the chevrons pointing the
  // way the reader expects on a page that is otherwise right to left — the buttons that
  // take the game back are on the left and their arrows point left, the buttons that
  // take it forward are on the right and their arrows point right, and nothing about the
  // row depends on the page's own direction.
  //
  // No panel of its own: the row is the room's row, drawn on whatever surface it lands
  // on — the sidebar's colour there, the board column's here. A ground under it made the
  // controls one more card on a panel that is already a card, and the tiles have their
  // own gradient, so they read as tiles on a surface rather than needing one of their own.
  return (
    // Replay controls are made for fast repeated clicks; telemetry counting three
    // steps in a second as rage, or a board that repaints without DOM changes as a
    // dead click, would be noise about the control working as designed.
    <div
      className="flex w-full items-center justify-center gap-2"
      dir="ltr"
      data-telemetry-ignore
    >
      <MoveNavButton
        onClick={onFirst}
        disabled={!canGoPrevious}
        title="حرکت اول"
        icon={<MoveNavIcon name="first" />}
      />
      <MoveNavButton
        onClick={onPrevious}
        disabled={!canGoPrevious}
        title="حرکت قبلی"
        icon={<MoveNavIcon name="prev" />}
      />
      <MoveNavButton
        onClick={onTogglePlay}
        disabled={!canAutoplay && !isPlaying}
        title={isPlaying ? "توقف پخش خودکار" : "پخش خودکار تا آخر"}
        icon={<MoveNavIcon name={isPlaying ? "pause" : "play"} />}
        active={isPlaying}
      />
      <MoveNavButton
        onClick={onNext}
        disabled={!canGoNext}
        title="حرکت بعدی"
        icon={<MoveNavIcon name="next" />}
      />
      <MoveNavButton
        onClick={onLast}
        disabled={!canGoNext}
        title="حرکت آخر"
        icon={<MoveNavIcon name="last" />}
      />
    </div>
  );
}
/**
 * The two squares a move in the engine's notation is between.
 *
 * The engine answers in UCI — "e2e4", or with a promotion suffix — so the squares are
 * the first four characters. Spelled out here rather than imported from the engine
 * module, which spawns a process and cannot travel to a browser at all.
 */
function uciSquares(uci: string): { from: Square; to: Square } {
  const squares = uci.slice(0, 4);
  return {
    from: squares.slice(0, 2) as Square,
    to: squares.slice(2, 4) as Square,
  };
}

/**
 * The room token for this room, from where the room page keeps it.
 *
 * The analysis endpoint requires the token, so this is the only thing that decides
 * whether the page can load at all. It is read from the same key the room writes,
 * because there is nothing to negotiate with: either this browser played this game
 * or it did not, and a review of somebody else's game is not what this page is.
 */
/** Whether a position is one anybody can still play a move in. */
function fenHasMoves(fen: string): boolean {
  try {
    return new Chess(fen).moves().length > 0;
  } catch {
    return false;
  }
}

/**
 * The room token for this room, from where the room page keeps it.
 *
 * The analysis endpoint requires the token, so this is the only thing that decides
 * whether the page can load at all. It is read from the same key the room writes,
 * because there is nothing to negotiate with: either this browser played this game
 * or it did not, and a review of somebody else's game is not what this page is.
 */
function readStoredToken(roomId: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    const token = readStoredSession(roomId)?.session?.token;
    return typeof token === "string" && token.length > 0 ? token : null;
  } catch {
    // A session written by an older build, or by a browser that refuses to parse it,
    // is indistinguishable from no session as far as this page is concerned.
    return null;
  }
}
