"use client";
import { MobileTabBar } from "@/components/home/mobile-tab-bar";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Chess, Square } from "chess.js";

import { ChessBoard } from "../chess/chess-board";
import { AnalysisMoveList } from "./analysis-move-list";
import { AnalysisTakeaways, PlayerAccuracy } from "./analysis-summary";
import { EvaluationBar } from "./evaluation-bar";
import { GameArcChart, toArcData } from "./game-arc-chart";
import { MoveFeedback } from "./move-feedback";
import { fetchGameAnalysis, fetchRoom } from "@/lib/chess/client";
import type {
  AnalysisMove,
  AnalysisPlayer,
  GameAnalysis,
} from "@/lib/chess/analysis/types";
import type { MoveHistoryEntry, PlayerColor } from "@/lib/chess/types";
import { readStoredSession } from "@/lib/chess/session-storage";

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
 * Two values because the moves are not worth the same. An ordinary move is on screen
 * long enough to be read and then gone, and the game moves on; a capture, a check or the
 * last move of the game is held, because that is the moment a reader who was not watching
 * would want to catch. The replay is a progress report for a wait they did not choose, so
 * the wait itself should not become the thing being watched.
 */
const ORDINARY_DWELL_MS = 380;
const NOTABLE_DWELL_MS = 1150;

/** The step of the review's own autoplay, once the engine has answered. */
const AUTOPLAY_INTERVAL_MS = 1400;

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

export function GameAnalysisView({ roomId }: { roomId: string }) {
  const [analysis, setAnalysis] = useState<GameAnalysis | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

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
   * Walks the game from the first move while the review is being computed.
   *
   * Runs only for as long as `analysis` is null, and it stops at the last move rather
   * than looping: a replay that restarts itself is a screensaver, and the point of this
   * is to be a progress report. A game that ends sooner than the engine takes is left
   * sitting on its last position with the message beneath it.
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
    for (const move of moves) {
      let notable = false;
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
      } catch {
        // Left as an ordinary move: the review will either replace this screen or fail
        // on its own, and a wrong dwell time is not worth an error here.
      }
      dwells.push(notable ? NOTABLE_DWELL_MS : ORDINARY_DWELL_MS);
    }
    return dwells;
  }, [moves]);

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
      if (index >= dwellMs.length) return;

      const elapsed = Date.now() - startedAt;
      if (elapsed > 0 && index > 0) {
        // How much of the wait each ply is costing against how much of the game it
        // delivered. Above one means the replay is running late and needs to hurry.
        const perPly = elapsed / index;
        const wanted = dwellMs.slice(0, index).reduce((sum, ms) => sum + ms, 0) / index;
        factor = Math.min(
          MAX_SPEED_FACTOR,
          Math.max(MIN_SPEED_FACTOR, wanted / perPly),
        );
      }

      const wait = dwellMs[index] / factor;
      index += 1;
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
  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null);
  const [legalTargets, setLegalTargets] = useState<Square[]>([]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    const stored = readStoredToken(roomId);
    if (!stored) {
      // Without the token the endpoint refuses, and there is nothing to review from
      // this browser: the moves live on the server under this room's session.
      setError(
        "این بازی در این مرورگر بازی نشده است، پس تحلیل آن در دسترس نیست.",
      );
      setLoading(false);
      return;
    }

    // The cheap read first, and not awaited: it decides when the replay starts, and the
    // replay starts while the engine is still going whatever order the two resolve in.
    fetchRoom(roomId, stored)
      .then((response) => {
        if (cancelled) return;
        setMoves(response.snapshot.moves ?? []);
      })
      .catch(() => {
        // Nothing to replay, and the analysis request is still worth waiting for. The
        // loading screen it falls back to is the one this page had before.
        if (!cancelled) setMoves([]);
      });

    fetchGameAnalysis({ roomId, token: stored })
      .then((response) => {
        if (cancelled) return;
        setAnalysis(response.analysis);
        // Opened on the last move, the way a review is read: the end of the game is
        // what a player opens the page to see, and the arc is there to walk back from.
        setStep(response.analysis.totalPlies);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setError(
          cause instanceof Error ? cause.message : "تحلیل بازی در دسترس نیست.",
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [roomId]);

  /** Every move in the game, interleaved and in the order played. */
  const allMoves = useMemo<AnalysisMove[]>(() => {
    if (!analysis) return [];
    return [...analysis.whiteMoves, ...analysis.blackMoves].sort(
      (a, b) => a.ply - b.ply,
    );
  }, [analysis]);

  const totalMoves = allMoves.length;

  /**
   * The board's position.
   *
   * Replayed from the start each time rather than stepped forward, because the page
   * can jump anywhere — a takeaway card, a point on the arc, a row in the list — and
   * a forward-only cursor would have to walk back through every move in between to get
   * there. A game is short enough that the replay is not worth the complexity.
   */
  const boardFen = useMemo(() => {
    if (!analysis) return "";
    const target = step ?? 0;
    try {
      const chess = new Chess();
      for (
        let index = 0;
        index < target && index < allMoves.length;
        index += 1
      ) {
        chess.move(allMoves[index].san);
      }
      return chess.fen();
    } catch {
      // A move that cannot be replayed means the stored list and the start position
      // disagree, which is a corrupt game rather than a navigation mistake. The
      // starting position is the only honest thing to show.
      return "";
    }
  }, [allMoves, step, analysis]);

  /** The move that produced the position on the board, or null at the start. */
  const currentMove = useMemo(() => {
    if (step === null || step === 0) return null;
    return allMoves[step - 1] ?? null;
  }, [allMoves, step]);

  const currentEvalCp = currentMove ? currentMove.evalAfterCp : 0;

  const goTo = useCallback(
    (next: number) => {
      setIsPlaying(false);
      setSelectedSquare(null);
      setLegalTargets([]);
      setStep(Math.max(0, Math.min(totalMoves, next)));
    },
    [totalMoves],
  );

  const goToFirst = useCallback(() => goTo(0), [goTo]);
  const goToLast = useCallback(() => goTo(totalMoves), [goTo, totalMoves]);
  const goToPrevious = useCallback(
    () => goTo((step ?? totalMoves) - 1),
    [goTo, step, totalMoves],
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
  const canGoNext = step !== null && step < totalMoves;
  const canAutoplay = totalMoves > 0 && step !== null && step < totalMoves;

  // The autoplay. Driven by a timer rather than by an interval so the state settles
  // before the next step, and torn down the moment the reader touches anything.
  useEffect(() => {
    if (!isPlaying || step === null) return;
    if (step >= totalMoves) {
      setIsPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setStep((current) =>
        current === null ? null : Math.min(totalMoves, current + 1),
      );
    }, AUTOPLAY_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [isPlaying, step, totalMoves]);

  /**
   * Clicking the board.
   *
   * The review is read by looking at positions, so the board is still explorable
   * here: clicking a piece shows where it can go. Nothing can be moved, because
   * there is no game left to move in.
   */
  const handleSquareClick = useCallback(
    (square: Square) => {
      if (selectedSquare === square) {
        setSelectedSquare(null);
        setLegalTargets([]);
        return;
      }
      if (!boardFen) return;
      let destinations: Square[] = [];
      try {
        const chess = new Chess(boardFen);
        const piece = chess.get(square);
        if (piece)
          destinations = chess
            .moves({ square, verbose: true })
            .map((m) => m.to);
      } catch {
        destinations = [];
      }
      // Selecting an empty square clears rather than showing nothing: a selection with
      // no highlights reads as a broken board.
      setSelectedSquare(destinations.length > 0 ? square : null);
      setLegalTargets(destinations);
    },
    [boardFen, selectedSquare],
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
      for (let index = 0; index < replayPly && index < moves.length; index += 1) {
        chess.move(moves[index].san);
      }
      return chess.fen();
    } catch {
      // A move that will not replay is a stored list that disagrees with the start
      // position. The review will either succeed and replace this or fail on its own.
      return "";
    }
  }, [moves, replayPly]);

  if (loading) {
    // With no moves to show, there is nothing to replay and a board with no pieces on it
    // would be worse than a sentence saying what is happening.
    if (!replayFen) {
      return (
        <main className="flex min-h-screen flex-col items-center justify-center bg-[#302e2c] text-[#f0f0f0]">
          <p className="text-sm text-[#b9b5ae]" data-testid="analysis-loading">
            در حال تحلیل بازی با موتور… ممکن است چند ثانیه طول بکشد.
          </p>
          <MobileTabBar />
        </main>
      );
    }

    const atEnd = replayPly >= moves.length;

    return (
      <main
        className="flex min-h-screen flex-col bg-[#302e2c] px-2 py-4 text-[#f0f0f0] sm:px-4 sm:py-5"
        data-testid="analysis-replay"
      >
        <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-4">
          <header className="flex flex-col gap-2">
            <h1 className="text-base font-bold text-[#f0f0f0]">در حال تحلیل بازی</h1>
            <p className="text-sm text-[#b9b5ae]" data-testid="analysis-loading">
              موتور هنوز دارد بازی را بررسی می‌کند. بازی از اول در حال پخش است.
            </p>
            {/* The move counter, so the bar across the page moves as well as the board
                and the wait reads as progress through the game rather than as a spinner
                that has stalled. */}
            <div
              className="h-1.5 w-full overflow-hidden rounded-full bg-[#3f3b38]"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={moves.length}
              aria-valuenow={replayPly}
              aria-label="پیشرفت پخش تاریخچه بازی"
            >
              <div
                className="h-full rounded-full bg-[#b9ca43] transition-[width] duration-500"
                style={{
                  width: `${Math.round((replayPly / moves.length) * 100)}%`,
                }}
              />
            </div>
            <p className="text-xs text-[#7e766f]">
              {atEnd
                ? "بازی کامل پخش شد؛ تحلیل موتور تمام می‌شود."
                : `حرکت ${Math.ceil(replayPly / 2)} از ${Math.ceil(moves.length / 2)}`}
            </p>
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
                  ? { from: moves[replayPly - 1].from, to: moves[replayPly - 1].to, san: moves[replayPly - 1].san }
                  : null
              }
              selectedSquare={null}
              highlightedMoves={[]}
              onSquareClick={() => undefined}
              disabled
            />
          </section>
        </div>
        <MobileTabBar />
      </main>
    );
  }

  if (error || !analysis) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-[#302e2c] text-[#f0f0f0]">
        <div className="mx-4 max-w-md rounded-[4px] bg-[#262421] p-5 text-center">
          <p
            className="text-sm leading-6 text-[#b9b5ae]"
            data-testid="analysis-error"
          >
            {error ?? "تحلیل بازی در دسترس نیست."}
          </p>
          <a
            href={`/online?room=${roomId}`}
            className="mt-4 inline-block rounded-[4px] bg-[#403d39] px-4 py-2 text-sm font-semibold text-[#f0f0f0] transition-colors hover:bg-[#4a4744]"
          >
            بازگشت به بازی
          </a>
        </div>
        <MobileTabBar />
      </main>
    );
  }

  const whiteSeat = analysis.white;
  const blackSeat = analysis.black;
  const topSeat = perspective === "white" ? blackSeat : whiteSeat;
  const bottomSeat = perspective === "white" ? whiteSeat : blackSeat;
  const feedbackSeat = currentMove
    ? currentMove.color === "white"
      ? whiteSeat
      : blackSeat
    : null;

  return (
    <main className="flex min-h-screen flex-col bg-[#302e2c] px-2 py-4 text-[#f0f0f0] sm:px-4 sm:py-5">
      <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-4">
        {/* The board column and the analysis column. In RTL the first grid column is
            on the right, so the analysis sits there and the board is ordered last —
            which is also what keeps the board first for tab order and screen readers. */}
        <section className="grid gap-4 lg:grid-cols-[380px_minmax(0,1fr)]">
          {/* Read top to bottom in the order the questions arrive: what happened in the
              game, then how each side did, then the move being looked at, then the
              list to pick the next one from. The detail of the selected move used to sit
              above everything, so the page opened on an empty panel telling the reader to
              choose a move before saying anything about the game. */}
          <div className="flex flex-col gap-3">
            <AnalysisTakeaways
              whiteMoves={analysis.whiteMoves}
              blackMoves={analysis.blackMoves}
              white={whiteSeat}
              black={blackSeat}
              onSelectPly={(ply) => goTo(ply)}
            />

            {analysis.available ? (
              <>
                <PlayerAccuracy player={whiteSeat} color="white" />
                <PlayerAccuracy player={blackSeat} color="black" />
              </>
            ) : (
              <section className="rounded-[6px] border border-[#3a3734] bg-[#262421] p-3.5">
                <p className="text-sm leading-6 text-[#b9b5ae]">
                  {analysis.unavailableReason}
                </p>
              </section>
            )}

            <MoveFeedback move={currentMove} turn={feedbackSeat} />

            <AnalysisMoveList
              moves={allMoves}
              activePly={currentMove?.ply ?? null}
              onSelectPly={(ply) => goTo(ply)}
            />
          </div>

          <div className="flex flex-col items-center gap-3 lg:order-last">
            <div className="w-full max-w-[min(94vw,660px)]">
              <AnalysisPlayerTag
                player={topSeat}
                edge="top"
                running={
                  step !== null &&
                  step < totalMoves &&
                  turnColor(currentMove) === topSeat.color
                }
              />
              {/* The evaluation bar sits between the two tags, along the board's own
                  edge. Inside the board's container rather than beside it so it shares
                  the board's height exactly, which is what makes the bar readable as
                  a measurement of this position rather than of the page. */}
              <div className="flex items-stretch gap-1.5">
                <EvaluationBar cp={currentMove ? currentEvalCp : 0} />
                <div className="min-w-0 flex-1">
                  <ChessBoard
                    fen={boardFen}
                    lastMove={
                      currentMove
                        ? {
                            from: currentMove.from as Square,
                            to: currentMove.to as Square,
                            san: currentMove.san,
                          }
                        : null
                    }
                    perspective={perspective}
                    selectedSquare={selectedSquare}
                    highlightedMoves={legalTargets}
                    onSquareClick={handleSquareClick}
                  />
                </div>
              </div>
              <AnalysisPlayerTag
                player={bottomSeat}
                edge="bottom"
                running={false}
              />
            </div>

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

            <div className="w-full max-w-[min(94vw,660px)]">
              <GameArcChart
                data={toArcData(analysis.whiteMoves, analysis.blackMoves)}
                totalPlies={analysis.totalPlies}
                activePly={currentMove?.ply ?? null}
                onSelectPly={(ply) => goTo(ply)}
              />
            </div>
          </div>
        </section>
      </div>
      <MobileTabBar />
    </main>
  );
}

/**
 * Whose move it is on the board right now.
 *
 * Null at the starting position, where the board is before anybody has played, so the
 * two tags are both inactive rather than one of them claiming the move.
 */
function turnColor(move: AnalysisMove | null): PlayerColor | null {
  return move ? move.color : null;
}

/**
 * One seat's tag, as the room's tag but with an accuracy in place of the clock.
 *
 * The clock is not shown because the game is over and its clock is not running: a
 * stopped clock beside an accuracy is the one number on the page that cannot change,
 * which is the number a reader is least interested in. The captures stay, because
 * they are what the material count in the move list is checked against.
 */
function AnalysisPlayerTag({
  player,
  edge,
  running,
}: {
  player: AnalysisPlayer;
  edge: "top" | "bottom";
  running: boolean;
}) {
  const accuracy = player.accuracy;
  return (
    <div
      className={[
        "flex h-[58px] items-center gap-3 px-3",
        edge === "top" ? "rounded-t-[4px]" : "rounded-b-[4px]",
        running ? "bg-[#403d39]" : "bg-[#262421]",
      ].join(" ")}
      data-testid={`analysis-tag-${player.color}`}
    >
      <div dir="ltr" className="flex min-w-0 flex-1 items-center gap-2">
        <span className="truncate text-base font-semibold leading-tight text-[#f0f0f0]">
          {player.name}
          {player.isBot ? (
            <span className="ml-1.5 rounded bg-cyan-400/20 px-1.5 py-0.5 align-middle text-xs font-bold text-cyan-100">
              ربات
            </span>
          ) : null}
        </span>
        {player.rating === null ? null : (
          <span className="shrink-0 text-sm text-[#b9b5ae]">
            ({player.rating})
          </span>
        )}
        <span
          className="ms-auto shrink-0 font-mono text-xl font-bold tabular-nums text-[#f0f0f0]"
          title="دقت این بازی"
        >
          {accuracy === null ? "—" : `${accuracy.toFixed(1)}%`}
        </span>
      </div>
    </div>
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
  const base =
    "rounded-[4px] px-3 py-2 text-[#b9b5ae] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0] disabled:cursor-not-allowed disabled:opacity-40";
  // The same glyphs the room's own review controls use, so stepping through a game
  // means the same thing on both pages. Reusing them rather than drawing a second set
  // is also what stops the two pages from disagreeing about which button goes
  // backwards in a right-to-left layout.
  const buttons = [
    {
      key: "first",
      label: "|<",
      title: "اولین حرکت",
      onClick: onFirst,
      disabled: !canGoPrevious,
    },
    {
      key: "prev",
      label: "<",
      title: "حرکت قبلی",
      onClick: onPrevious,
      disabled: !canGoPrevious,
    },
    {
      key: "play",
      label: isPlaying ? "■" : "▶",
      title: isPlaying ? "توقف پخش خودکار" : "پخش خودکار تا آخر",
      onClick: onTogglePlay,
      disabled: !canAutoplay && !isPlaying,
      active: isPlaying,
    },
    {
      key: "next",
      label: ">",
      title: "حرکت بعدی",
      onClick: onNext,
      disabled: !canGoNext,
    },
    {
      key: "last",
      label: ">|",
      title: "آخرین حرکت",
      onClick: onLast,
      disabled: !canGoNext,
    },
  ];
  return (
    <div className="flex w-full max-w-[min(94vw,660px)] items-center gap-1 rounded-[4px] bg-[#262421] p-1.5">
      {buttons.map((button) => (
        <button
          key={button.key}
          type="button"
          onClick={button.onClick}
          disabled={button.disabled}
          title={button.title}
          className={[
            base,
            "flex-1",
            button.active ? "bg-[#403d39] text-[#f0f0f0]" : "",
          ].join(" ")}
        >
          {button.label}
        </button>
      ))}
    </div>
  );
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
