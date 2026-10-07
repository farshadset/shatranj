"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Chess, Square } from "chess.js";
import { ChessBoard } from "./chess-board";
import { MoveList } from "./move-list";
import { PlayerStrip, PlayerStripResult } from "./player-strip";
import { suggestMaiaMove } from "@/lib/chess/maia/engine";
import { DEFAULT_MAIA_LEVEL_ID, DEFAULT_MAIA_RATING, getMaiaLevel } from "@/lib/chess/maia/levels";
import { readPreferredMaiaLevel } from "@/lib/chess/maia/preferences";
import type { RatingSummary } from "@/lib/chess/client";
import {
  createRoom,
  fetchRoom,
  fetchRoomRatings,
  getGuestName,
  joinRoom,
  makeBotMove,
  makeMove,
  offerDraw,
  offerRematch,
  acceptRematch,
  resign,
  abortFirstMove,
  subscribeToRoom,
  sendChatMessage,
  fetchMyWarning,
  acknowledgeMyWarning,
} from "@/lib/chess/client";
import {
  ChatMessage,
  PlayerColor,
  RoomSession,
  RoomSnapshot,
  RoomStatus,
} from "@/lib/chess/types";
import { ChessApiError } from "@/lib/chess/api-error";
import { applyOptimisticMove } from "@/lib/chess/optimistic-move";
import { PROFILE_USERNAME_STORAGE_KEY } from "@/lib/profile/constants";
import { CheatingWarningBanner } from "./cheating-warning-banner";
import { ReportOpponentControl } from "./report-opponent-control";

function formatTimer(ms: number): string {
  const clampedMs = Math.max(0, Math.floor(ms));
  const totalSeconds = Math.floor(clampedMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const centiseconds = Math.floor((clampedMs % 1000) / 10);
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const minutesRemainder = minutes % 60;
    return `${String(hours).padStart(2, "0")}:${String(minutesRemainder).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  if (minutes < 1) {
    return `${String(seconds).padStart(2, "0")}.${String(centiseconds).padStart(2, "0")}`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

type PromotionPiece = "q" | "r" | "b" | "n";
type ChatComposerTab = "text" | "sticker";
type ChatStickerCategoryId = "general" | "reaction" | "chess";

interface StoredSession {
  roomId: string;
  session: RoomSession;
}

interface PendingPromotion {
  from: Square;
  to: Square;
  options: PromotionPiece[];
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

const SESSION_STORAGE_KEY = "realtime-chess-session";

/** How long the bot appears to think before it moves. */
const BOT_THINK_TIME_MS = 700;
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

const FIRST_MOVE_ABORT_REASON = "aborted: nobody made the first move"
// Set when a player gave up while the opening countdown was still running, as
// opposed to the window simply running out on its own.
const FIRST_MOVE_CONCEDED_REASON = "aborted: opening conceded"

function gameResultText(snapshot: RoomSnapshot): string {
  if (snapshot.status === "draw") {
    // Shown instead of a rating change: nobody played, so nobody won or lost.
    if (snapshot.drawReason === FIRST_MOVE_ABORT_REASON) {
      return "بازی لغو شد — هیچ‌کس حرکت اول را انجام نداد. ریتینگ تغییری نکرد.";
    }
    if (snapshot.drawReason === FIRST_MOVE_CONCEDED_REASON) {
      return "بازی لغو شد — یکی از بازیکنان انصراف داد. ریتینگ تغییری نکرد.";
    }
    return snapshot.drawReason ? `تساوی — ${snapshot.drawReason}` : "تساوی";
  }
  if (snapshot.status === "timeout") {
    return `${snapshot.winner === "white" ? "سفید" : "مشکی"} برنده شد (پایان زمان)`;
  }
  if (snapshot.status === "checkmate") {
    if (snapshot.drawReason?.includes("resigned")) {
      return snapshot.drawReason;
    }
    return `${snapshot.winner === "white" ? "سفید" : "مشکی"} با مات برنده شد`;
  }
  return "";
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
function isSeatGone(cause: unknown): boolean {
  if (!(cause instanceof ChessApiError)) return false;
  return cause.status === 401 || cause.status === 403 || cause.status === 404;
}

function formatChatMessageTime(createdAt: number): string {
  try {
    return new Intl.DateTimeFormat("fa-IR", {
      hour: "2-digit",
      minute: "2-digit",
    }).format(createdAt);
  } catch {
    return "";
  }
}

function lastChatPreview(chatMessages: ChatMessage[]): string {
  if (chatMessages.length === 0) {
    return "پیام آماده یا استیکر بفرست.";
  }
  const lastMessage = chatMessages[chatMessages.length - 1];
  const prefix = lastMessage.senderName ? `${lastMessage.senderName}: ` : "";
  return `${prefix}${lastMessage.value}`;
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
  const [isRetryingMatch, setIsRetryingMatch] = useState(false);
  const [isStartingBotGame, setIsStartingBotGame] = useState(false);
  const [botLevelId, setBotLevelId] = useState(DEFAULT_MAIA_LEVEL_ID);
  
  const [isChatPanelOpen, setIsChatPanelOpen] = useState(false);
  const [isSendingChat, setIsSendingChat] = useState(false);
  const [reviewMoveIndex, setReviewMoveIndex] = useState<number | null>(null);
  const [isAutoPlaying, setIsAutoPlaying] = useState(false);
  const [drawOfferOpen, setDrawOfferOpen] = useState(false);
  const [gameOverModalOpen, setGameOverModalOpen] = useState(false);
  const [rematchOfferOpen, setRematchOfferOpen] = useState(false);
  const [rematchReceived, setRematchReceived] = useState<{
    timeControlMs: number;
  } | null>(null);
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
  const unsubscribeRef = useRef<(() => void) | null>(null);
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
  const autoPlayerNameRef = useRef<string>("");
  const sessionRef = useRef<RoomSession | null>(null);
  /** Guards against playing the bot's move twice for one position. */
  const botTurnKeyRef = useRef<string | null>(null);
  /** Read at move time rather than captured, so a rating that arrives later is used. */
  const botRatingRef = useRef(1500);
  const playerRatingRef = useRef(1500);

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
    setReviewMoveIndex((current) => {
      const start = current === null ? moveReviewCount : current;
      return Math.max(0, start - 1);
    });
  }, [moveReviewCount, stopAutoPlay]);

  const goToNextMove = useCallback(() => {
    stopAutoPlay();
    setReviewMoveIndex((current) => {
      if (current === null) return null;
      const next = current + 1;
      return next >= moveReviewCount ? null : next;
    });
  }, [moveReviewCount, stopAutoPlay]);

  const goToLastMove = useCallback(() => {
    stopAutoPlay();
    setReviewMoveIndex(null);
  }, [stopAutoPlay]);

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
      setReviewMoveIndex((current) => {
        if (current === null) return null;
        const next = current + 1;
        if (next >= moveReviewCount) {
          setIsAutoPlaying(false);
          return null;
        }
        return next;
      });
    }, 2000);

    return () => window.clearTimeout(timer);
  }, [isAutoPlaying, moveReviewCount, reviewMoveIndex]);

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
    async (move: { from: Square; to: Square; promotion?: PromotionPiece }) => {
      if (!snapshot || !session) return;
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
        setSnapshot(response.snapshot);
        snapshotRef.current = response.snapshot;
        setError(null);
        // Selection will be cleared by useEffect on FEN change
      } catch (cause) {
        console.error("[ChessRoom] move failed", cause);
        setError(cause instanceof Error ? cause.message : "Move failed.");
        // A move can be rejected and still end the game, when the clock had already
        // expired. Adopt the finished board instead of leaving a stale position up.
        if (cause instanceof ChessApiError && cause.snapshot) {
          setSnapshot(cause.snapshot);
          snapshotRef.current = cause.snapshot;
        } else {
          // Nothing was written, so the guessed position has to go: leaving it up
          // would let the player play on from a board the server never accepted.
          setSnapshot(previousSnapshot);
          snapshotRef.current = previousSnapshot;
        }
      } finally {
        setIsMakingMove(false);
        // Nothing further can be mistaken for a stale poll once the move has
        // resolved, whether it was accepted or refused.
        pendingMoveFenRef.current = null;
        // Note: no clearSelection here - let useEffect handle it
        setPendingPromotion(null);
      }
    },
    [session, snapshot],
  );

  const persistSession = useCallback(
    (nextRoomId: string, nextSession: RoomSession) => {
      const payload: StoredSession = {
        roomId: nextRoomId,
        session: nextSession,
      };
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(payload));
    },
    [],
  );

  const clearPersistedSession = useCallback(() => {
    localStorage.removeItem(SESSION_STORAGE_KEY);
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

useEffect(() => {
  const storedProfileName =
    localStorage.getItem(PROFILE_USERNAME_STORAGE_KEY)?.trim() ?? "";
  if (!storedProfileName) {
    setRatingKey(null);
    return;
  }
  let cancelled = false;
  void (async () => {
    try {
      const response = await fetch(
        `/api/profile/rating?username=${encodeURIComponent(storedProfileName)}`,
      );
      if (!response.ok) return;
      const payload = await response.json();
      if (!cancelled && payload?.ratingKey) {
        setRatingKey(payload.ratingKey);
      }
    } catch {
      // Without the key the player is simply treated as a guest for ratings.
    }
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

        setSnapshot(nextSnapshot);
        snapshotRef.current = nextSnapshot;
        if (
          nextSnapshot.status !== "active" &&
          nextSnapshot.status !== "waiting"
        ) {
          // Only an abandonment needs explaining: it ends the game without a result
          // anybody asked for, and the player is otherwise left wondering why. A
          // normal finish is already reported on the player bar next to the rating.
          setGameOverModalOpen(
            nextSnapshot.drawReason?.startsWith("aborted:") === true
          );
        }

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
          localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(payload));
          sessionRef.current = updatedSession;
          setSession(updatedSession);
        }

        // A rematch offer from the opponent surfaces as a prompt.
        if (
          nextSnapshot.rematchOffer &&
          nextSnapshot.rematchOffer.fromPlayerId !== currentSession.playerId
        ) {
          setRematchReceived({
            timeControlMs: nextSnapshot.rematchOffer.timeControlMs,
          });
        }
      };

      unsubscribeRef.current = subscribeToRoom({
        roomId,
        token,
        version: snapshotRef.current?.version ?? 0,
        onSnapshot: applySnapshot,
        onError: setError,
      });
    },
    [disconnectEvents],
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
      setSnapshot(nextSnapshot);
      setSession(syncedSession);
      setError(null);
      setGameOverModalOpen(false);
      setRematchReceived(null);
      clearSelection();
      persistSession(nextSnapshot.roomId, syncedSession);
      connectEvents(nextSnapshot.roomId);
    },
    [clearSelection, connectEvents, persistSession, resolveSessionColor],
  );

  useEffect(() => {
    let cancelled = false;

    const bootstrapGame = async () => {
      const roomIdFromQuery = normalizeRoomId(
        new URLSearchParams(window.location.search).get("room") ?? "",
      );
      const raw = localStorage.getItem(SESSION_STORAGE_KEY);
      if (raw) {
        let parsed: StoredSession | null = null;
        try {
          parsed = JSON.parse(raw) as StoredSession;
        } catch {
          // Unreadable storage is genuinely stale, so dropping it is correct.
          clearPersistedSession();
        }

        if (parsed?.roomId && parsed?.session?.token) {
          try {
            const response = await fetchRoom(parsed.roomId, parsed.session.token);
            if (cancelled) return;
            enterGame(response.snapshot, parsed.session);
            return;
          } catch (cause) {
            // The seat is only really gone when the server says so. A dropped
            // connection or a 5xx must not throw the token away: doing so used to
            // strand the player on a full room that can no longer be joined, which
            // is exactly how a refresh lost the game. A transient failure instead
            // keeps the session and offers a retry that reads the room again.
            if (!isSeatGone(cause)) {
              if (!cancelled) {
                setError(
                  cause instanceof Error
                    ? cause.message
                    : "Could not reconnect to the game.",
                );
              }
              return;
            }
            clearPersistedSession();
          }
        }
      }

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
      } catch (cause) {
        autoBootstrapRef.current = null;
        if (!cancelled) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Could not start online game.",
          );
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
  }, [clearPersistedSession, enterGame, resolveAutoPlayerName]);

  useEffect(() => {
    return () => disconnectEvents();
  }, [disconnectEvents]);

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
    if (!isChatPanelOpen) return;
    const chatContainer = chatListRef.current;
    if (!chatContainer) return;
    chatContainer.scrollTo({
      top: chatContainer.scrollHeight,
      behavior: "smooth",
    });
  }, [chatMessages, isChatPanelOpen]);

  /**
   * The room and token to check for a warning, or null while the game is live.
   *
   * Extracted so the effect depends on exactly these values rather than on the
   * whole snapshot and session objects, which are replaced on every poll and would
   * restart the check each time.
   */
  const warningRoomId =
    hydratedSnapshot && session &&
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
    const giveUp = window.setTimeout(() => window.clearInterval(timer), 180_000);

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
    if (!snapshot || !session || !reconstructedChess) {
      console.warn("[ChessRoom] click ignored: missing state", {
        square,
        snapshot,
        session,
      });
      return;
    }
    if (
      !session.color ||
      snapshot.status !== "active" ||
      snapshot.turn !== session.color
    ) {
      console.warn("[ChessRoom] click ignored: not active turn or no color", {
        square,
        snapshotStatus: snapshot.status,
        snapshotTurn: snapshot.turn,
        sessionColor: session.color,
      });
      return;
    }
    if (pendingPromotion) {
      console.warn("[ChessRoom] click ignored: waiting for promotion", {
        square,
        pendingPromotion,
      });
      return;
    }

    if (!selectedSquare) {
      const piece = reconstructedChess.get(square);
      if (!piece || piece.color !== (session.color === "white" ? "w" : "b")) {
        console.warn("[ChessRoom] piece selection blocked", {
          square,
          piece,
          expectedColor: session.color === "white" ? "w" : "b",
        });
        return;
      }
      const legalTargets = reconstructedChess
        .moves({ square, verbose: true })
        .map((move) => move.to as Square);
      console.info("[ChessRoom] piece selected", {
        square,
        piece,
        legalTargets,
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
      const piece = reconstructedChess.get(square);
      console.warn("[ChessRoom] destination not in legal moves", {
        square,
        selectedSquare,
        moveTargets,
        piece: piece ? `${piece.color}${piece.type}` : null,
      });
      if (piece && piece.color === (session.color === "white" ? "w" : "b")) {
        console.info("[ChessRoom] selecting different piece", { square });
        setSelectedSquare(square);
        const legalTargets = reconstructedChess
          .moves({ square, verbose: true })
          .map((move) => move.to as Square);
        setMoveTargets(legalTargets);
      } else {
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
    const matchingMoves = reconstructedChess
      .moves({ square: selectedSquare, verbose: true })
      .filter((move) => move.to === square);
    const promotionOptions = matchingMoves
      .map((move) => move.promotion as PromotionPiece | undefined)
      .filter((promotion): promotion is PromotionPiece => Boolean(promotion));
    const uniquePromotionOptions = Array.from(new Set(promotionOptions));
    if (uniquePromotionOptions.length > 0) {
      setPendingPromotion({
        from: selectedSquare,
        to: square,
        options: uniquePromotionOptions,
      });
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

  const handlePromotionChoice = async (promotion: PromotionPiece) => {
    if (!pendingPromotion) return;
    await submitMove({
      from: pendingPromotion.from,
      to: pendingPromotion.to,
      promotion,
    });
  };

  const handleResign = async () => {
    if (!snapshot || !session) return;
    if (!session.color) return;
    setIsSubmitting(true);
    setError(null);
    try {
      const response = await resign({
        roomId: snapshot.roomId,
        token: session.token,
      });
      setSnapshot(response.snapshot);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not resign.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRetryMatch = async () => {
    if (
      !snapshot ||
      !session ||
      session.color !== "white" ||
      snapshot.status !== "waiting"
    ) {
      return;
    }
    setIsRetryingMatch(true);
    setError(null);
    try {
      const response = await createRoom({
        name: session.name,
        timeControlMinutes: Math.max(
          1,
          Math.round(snapshot.timeControlMs / 60_000),
        ),
        incrementSeconds: Math.max(0, Math.round(snapshot.incrementMs / 1_000)),
        quickMatch: true,
        ratingKey,
        excludeRoomId: snapshot.roomId,
        // Hand this room back instead of leaving it in the queue: without this,
        // each retry used to leave another room of ours behind for us to be
        // matched into later, which is how a guest ended up playing itself.
        abandonRoomId: snapshot.roomId,
      });
      window.history.replaceState(
        {},
        "",
        `/online?room=${response.snapshot.roomId}`,
      );
      enterGame(response.snapshot, response.session);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not retry matchmaking.",
      );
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

  const handlePlayWithBot = async () => {
    if (
      !snapshot ||
      !session ||
      session.color !== "white" ||
      snapshot.status !== "waiting"
    ) {
      return;
    }
    setIsStartingBotGame(true);
    setError(null);
    try {
      const response = await createRoom({
        name: session.name,
        timeControlMinutes: Math.max(
          1,
          Math.round(snapshot.timeControlMs / 60_000),
        ),
        incrementSeconds: Math.max(0, Math.round(snapshot.incrementMs / 1_000)),
        botLevelId: botLevelId,
        ratingKey,
        abandonRoomId: snapshot.roomId,
      });
      window.history.replaceState(
        {},
        "",
        `/online?room=${response.snapshot.roomId}`,
      );
      enterGame(response.snapshot, response.session);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not start a game against the bot.",
      );
    } finally {
      setIsStartingBotGame(false);
    }
  };

  const handleShareRoom = async () => {
    if (!hydratedSnapshot) return;
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({
          title: "Chess room",
          text: "برای بازی آنلاین شطرنج با من وارد این لینک شو.",
          url: roomShareUrl,
        });
        return;
      }
      await navigator.clipboard.writeText(roomShareUrl);
    } catch (cause) {
      const shareError = cause as { name?: string } | undefined;
      if (shareError?.name === "AbortError") {
        return;
      }
      setError("Could not share room link.");
    }
  };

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
      setSnapshot(response.snapshot);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not send chat message.",
      );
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
      setSnapshot(response.snapshot);
      setDrawOfferOpen(false);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not offer draw.",
      );
    }
  };

  const handleAcceptDraw = async () => {
    if (!snapshot || !session) return;
    try {
      const response = await offerDraw({
        roomId: snapshot.roomId,
        token: session.token,
        accept: true,
      });
      setSnapshot(response.snapshot);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not accept draw.",
      );
    }
  };

  const handleDeclineDraw = () => {
    setSnapshot((current) =>
      current ? { ...current, drawOffer: undefined } : current,
    );
  };

  const handleNewGame = async () => {
    if (!session || !snapshot) return;
    setGameOverModalOpen(false);
    setError(null);
    try {
      const response = await createRoom({
        name: session.name,
        timeControlMinutes: Math.max(
          1,
          Math.round(snapshot.timeControlMs / 60_000),
        ),
        incrementSeconds: Math.max(0, Math.round(snapshot.incrementMs / 1_000)),
        quickMatch: true,
      });
      window.history.replaceState(
        {},
        "",
        `/online?room=${response.snapshot.roomId}`,
      );
      enterGame(response.snapshot, response.session);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not start new game.",
      );
    }
  };

  const handleRematchOffer = async () => {
    if (!snapshot || !session) return;
    setRematchError(null);
    try {
      const response = await offerRematch({
        roomId: snapshot.roomId,
        token: session.token,
      });
      setSnapshot(response.snapshot);
      setRematchOfferOpen(true);
    } catch (cause) {
      const msg =
        cause instanceof Error ? cause.message : "Could not offer rematch.";
      setRematchError(msg);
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
      setError(
        cause instanceof Error ? cause.message : "Could not accept rematch.",
      );
    }
  };

  const handleDeclineRematch = () => {
    setRematchReceived(null);
  };

  const isWaitingForOpponent =
    hydratedSnapshot?.status === "waiting" && session?.color === "white";

  /**
   * The opening countdown, as chess.com shows it: once both players are seated
   * they each get a short window to make their first move, and if nobody moves
   * the game is abandoned rather than decided. It is not on the game clocks,
   * because at this point nobody is "on the clock" yet, and it stops the moment
   * the first move lands.
   *
   * Counted locally between polls and re-based on every snapshot, so the number
   * the player reads comes from the server's deadline rather than drifting with
   * however long the last request took.
   */
  const firstMoveFromServer = hydratedSnapshot?.firstMove?.msLeft ?? null;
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
  }, [firstMoveFromServer, hydratedSnapshot?.roomId, snapshot?.version]);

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

  const firstMoveSecondsTotal = hydratedSnapshot?.firstMove?.seconds ?? null;
  const showFirstMoveTimer =
    firstMoveMsLeft !== null &&
    firstMoveMsLeft > 0 &&
    firstMoveSecondsTotal !== null &&
    hydratedSnapshot?.status === "active" &&
    hydratedSnapshot?.firstMove?.aborted !== true;

  /**
   * True while a seat has still never moved.
   *
   * The countdown banner is cleared by the first move of the game, but the game
   * has not really begun until both sides have played: ply 1 is white and ply 2 is
   * black. So the give-up control outlives the banner, which is what lets black
   * abandon an opening white has already answered.
   */
  const canAbandonOpening =
    hydratedSnapshot?.status === "active" && hydratedSnapshot.moves.length < 2;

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
      setSnapshot(response.snapshot);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not abandon the opening.");
    } finally {
      setIsSubmitting(false);
    }
  };

  /**
   * How long matchmaking keeps looking before offering retry and share.
   *
   * Offering them the instant the room opens made the site give up on finding an
   * opponent, which is the opposite of what someone who just pressed "play
   * online" wants. For this long the room shows a searching state only; after it
   * the player is told nobody was found and gets the two options.
   */
  const OPPONENT_SEARCH_SECONDS = 15;
  const [searchSecondsLeft, setSearchSecondsLeft] = useState<number | null>(null);
  /** The room the running countdown belongs to, so a retry is told apart from a poll. */
  const previousRoomRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isWaitingForOpponent) {
      // Clearing the ref matters as much as clearing the seconds: it is what lets
      // the next waiting room be recognised as fresh.
      previousRoomRef.current = null;
      setSearchSecondsLeft(null);
      return;
    }
    // Start the window over on a fresh room, but let it keep running when a poll
    // re-renders the same waiting room.
    //
    // The room is compared outside the state updater on purpose. Reading the ref
    // from inside an updater does not work: React is free to run that updater after
    // the ref has already been advanced, so the two ids always matched and a retry
    // kept the exhausted zero instead of searching afresh.
    const roomId = hydratedSnapshot?.roomId ?? null;
    if (previousRoomRef.current !== roomId) {
      previousRoomRef.current = roomId;
      setSearchSecondsLeft(OPPONENT_SEARCH_SECONDS);
    }
    const interval = window.setInterval(() => {
      setSearchSecondsLeft((previous) =>
        previous === null || previous <= 1 ? 0 : previous - 1,
      );
    }, 1000);
    return () => window.clearInterval(interval);
  }, [isWaitingForOpponent, hydratedSnapshot?.roomId]);

  const isOpponentSearchOver = searchSecondsLeft === 0;
  const isBoardDisabled =
    !hydratedSnapshot || !session || hydratedSnapshot.status !== "active";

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
  const ratingsAtStart = useRef<{ white: RatingSummary | null; black: RatingSummary | null }>({
    white: null,
    black: null,
  });
  const roomId = hydratedSnapshot?.roomId ?? '';
  const roomStatus = hydratedSnapshot?.status ?? null;
  const isRoomFinished = Boolean(
    roomStatus && roomStatus !== 'active' && roomStatus !== 'waiting'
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
    const timer = window.setInterval(() => void read(), 3000);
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
    const timer = window.setInterval(() => void read(), 3000);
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
          ? "در انتظار حریف. وقتی حریف وارد شد، می‌توانید بازی را ادامه دهید."
          : "در انتظار حریف. بازی هنوز شروع نشده است.";
      }
      return null;
    }
    if (hydratedSnapshot.turn !== session.color) {
      return null;
    }
    return null;
  })();

  /**
   * The bot opponent, when this game has one.
   *
   * Returned as the colour it plays rather than the player object, because the stored
   * seat is only `{id, name}` and carries no colour of its own.
   */
  const botColor = useMemo<PlayerColor | null>(() => {
    if (!hydratedSnapshot) return null;
    const { white, black } = hydratedSnapshot.players;
    if (white?.isBot) return "white";
    if (black?.isBot) return "black";
    return null;
  }, [hydratedSnapshot]);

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
  const { botRating, playerRating } = useMemo(() => {
    if (!botColor || !session) return { botRating: DEFAULT_MAIA_RATING, playerRating: 1500 };
    const own = session.color === "white" ? ratings.white : ratings.black;
    const opponentSeat = session.color === "white" ? hydratedSnapshot?.players.black : hydratedSnapshot?.players.white;
    return {
      // Only ever read off the bot seat. A game created before strengths were
      // stored has no rating on it, and falls back to the one value those games
      // were all played at.
      botRating: opponentSeat?.botRating ?? DEFAULT_MAIA_RATING,
      // A bot game is unrated, so the human may well have no stored rating at all.
      playerRating: own?.rating ?? 1500,
    };
  }, [botColor, session, ratings, hydratedSnapshot]);

  botRatingRef.current = botRating;
  playerRatingRef.current = playerRating;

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

    // Guards against answering the same position twice. The position itself is the
    // key rather than the version number, so a poll that reports no change cannot
    // restart a turn and a reload cannot replay the bot's last move.
    const turnKey = `${hydratedSnapshot.roomId}:${hydratedSnapshot.fen}`;
    if (botTurnKeyRef.current === turnKey) return;
    botTurnKeyRef.current = turnKey;

    const roomId = hydratedSnapshot.roomId;
    const position = hydratedSnapshot.fen;
    const token = session.token;

    void (async () => {
      // A beat of delay makes the opponent feel like it is thinking rather than
      // snapping back instantly, which also gives the board time to render the move
      // the player just made.
      await new Promise((resolve) => setTimeout(resolve, BOT_THINK_TIME_MS))
      try {
        const chosen = await suggestMaiaMove({
          position,
          rating: botRatingRef.current,
          opponentRating: playerRatingRef.current,
        })
        if (!chosen) return
        await makeBotMove({
          roomId,
          token,
          from: chosen.slice(0, 2),
          to: chosen.slice(2, 4),
          promotion: (chosen.slice(4, 5) || undefined) as 'q' | 'r' | 'b' | 'n' | undefined,
        })
      } catch (error: unknown) {
        // A rejected move means the model produced something illegal, or the game
        // ended underneath it. Neither is worth interrupting the player for, and the
        // server has already refused to record it.
        console.warn("[bot] could not play the bot turn", error)
      }
    })()
  }, [botColor, session, hydratedSnapshot])

  const leaveGame = () => {
    disconnectEvents();
    clearPersistedSession();
    setSession(null);
    setSnapshot(null);
    window.location.assign("/");
  };

  if (!hydratedSnapshot || !session) {
    return (
      <main className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 px-4 py-12 text-slate-100">
        <div className="mx-auto flex w-full max-w-md flex-col gap-4">
          <section className="rounded-2xl border border-slate-700 bg-slate-900/70 p-6 text-center backdrop-blur">
            <h1 className="text-xl font-black text-slate-100">
              در حال آماده‌سازی بازی آنلاین...
            </h1>
            <p className="mt-2 text-sm text-slate-300">
              {isSubmitting
                ? "در حال ساخت یا ورود خودکار به اتاق. لطفاً کمی صبر کنید."
                : "در حال تلاش مجدد برای اتصال."}
            </p>
            {error ? (
              <p className="mt-4 rounded-lg bg-red-500/15 px-4 py-3 text-sm text-red-200">
                {error}
              </p>
            ) : null}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-4 rounded-lg border border-cyan-400/40 bg-cyan-500/10 px-4 py-2 text-sm font-semibold text-cyan-100 transition hover:bg-cyan-500/20"
            >
              تلاش مجدد
            </button>
          </section>
        </div>
      </main>
    );
  }

  const roomShareUrl = `${window.location.origin}/online?room=${hydratedSnapshot.roomId}`;

  const opponentColor: PlayerColor = playerColor === "white" ? "black" : "white";

  /**
   * What a finished game leaves on one seat's bar: the Elo change that seat actually
   * gained, or the word for a draw.
   *
   * Nothing is reported while the game runs, because a running game has no result yet
   * and a number beside a name would be a guess. When the stored rating is missing the
   * sign of the result is reported on its own, which is all that is honestly known.
   */
  const seatResult = (seatColor: PlayerColor): PlayerStripResult | null => {
    const room = hydratedSnapshot;
    if (room.status === "active" || room.status === "waiting") return null;
    if (room.status === "draw") return { label: "مساوی", tone: "draw" };
    if (room.winner === null) return null;
    const won = room.winner === seatColor;
    const current = seatColor === "white" ? ratings.white : ratings.black;
    const baseline =
      seatColor === "white"
        ? ratingsAtStart.current.white
        : ratingsAtStart.current.black;
    const change =
      current && baseline && current.rating !== baseline.rating
        ? current.rating - baseline.rating
        : null;
    const sign = change === null ? (won ? "+" : "-") : change > 0 ? "+" : "";
    const label = change === null ? sign : `${sign}${change}`;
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

  return (
    <main className="min-h-screen bg-[#1f1d1b] px-2 py-5 text-slate-100 sm:px-5 sm:py-6">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
        {error ? (
          <p className="rounded-lg bg-red-500/15 px-4 py-3 text-sm text-red-200">
            {error}
          </p>
        ) : null}

        {/* The board keeps first place in the DOM for tab order and screen readers.
            This layout is RTL, so a grid's first column sits on the right: `order`
            puts the chat and move list there and the board on the left, matching
            where a Persian reader starts. Only applied from lg up, so on a narrow
            screen the board still comes before the sidebar. */}
        <section className="grid gap-5 lg:grid-cols-[340px_minmax(0,1fr)]">
          <div className="flex flex-col items-center gap-4 lg:order-last">
            <div className="relative w-full max-w-[min(96vw,680px)]">
              {/* Opponent info bar above board */}
              <PlayerStrip
                color={opponentColor}
                name={
                  opponentColor === "black"
                    ? (hydratedSnapshot.players.black?.name ?? "Waiting...")
                    : (hydratedSnapshot.players.white?.name ?? "Waiting...")
                }
                playerId={
                  opponentColor === "black"
                    ? (hydratedSnapshot.players.black?.id ?? null)
                    : (hydratedSnapshot.players.white?.id ?? null)
                }
                rating={
                  opponentColor === "black"
                    ? (ratings.black?.rating ?? null)
                    : (ratings.white?.rating ?? null)
                }
                warningsIssued={
                  opponentColor === "black"
                    ? (ratings.black?.warningsIssued ?? 0)
                    : (ratings.white?.warningsIssued ?? 0)
                }
                isBot={botColor !== null && botColor === opponentColor}
                fen={hydratedSnapshot.fen}
                remainingMs={
                  opponentColor === "black"
                    ? hydratedSnapshot.blackTimeMs
                    : hydratedSnapshot.whiteTimeMs
                }
                activeSince={hydratedSnapshot.activeSince}
                running={seatIsRunning(opponentColor)}
                result={seatResult(opponentColor)}
                testIdPrefix="opponent"
                edge="top"
              />
              {cheatingWarning && (
                <CheatingWarningBanner
                  message={cheatingWarning}
                  onDismiss={handleDismissWarning}
                />
              )}
              <ChessBoard
                fen={reviewBoardFen}
                lastMove={
                  reviewMoveIndex === null ? hydratedSnapshot.lastMove : null
                }
                perspective={(session.color ?? "white") as PlayerColor}
                selectedSquare={selectedSquare}
                highlightedMoves={moveTargets}
                onSquareClick={handleSquareClick}
                disabled={isBoardDisabled}
              />
              {/* Current user info bar below board */}
              <PlayerStrip
                color={playerColor}
                name={
                  playerColor === "white"
                    ? (hydratedSnapshot.players.white?.name ?? "You")
                    : (hydratedSnapshot.players.black?.name ?? "You")
                }
                playerId={
                  playerColor === "white"
                    ? (hydratedSnapshot.players.white?.id ?? null)
                    : (hydratedSnapshot.players.black?.id ?? null)
                }
                rating={
                  playerColor === "white"
                    ? (ratings.white?.rating ?? null)
                    : (ratings.black?.rating ?? null)
                }
                warningsIssued={
                  playerColor === "white"
                    ? (ratings.white?.warningsIssued ?? 0)
                    : (ratings.black?.warningsIssued ?? 0)
                }
                isBot={botColor !== null && botColor === playerColor}
                fen={hydratedSnapshot.fen}
                remainingMs={
                  playerColor === "white"
                    ? hydratedSnapshot.whiteTimeMs
                    : hydratedSnapshot.blackTimeMs
                }
                activeSince={hydratedSnapshot.activeSince}
                running={seatIsRunning(playerColor)}
                result={seatResult(playerColor)}
                testIdPrefix="own"
                edge="bottom"
              />
              {boardDisabledReason && !isWaitingForOpponent ? (
                <p className="mt-2 text-sm text-[#d1d0cc]">
                  {boardDisabledReason}
                </p>
              ) : null}
              {isWaitingForOpponent ? (
                <div
                  className="absolute inset-0 z-20 flex items-center justify-center rounded-md bg-black/70 p-4"
                  data-testid="waiting-actions-panel"
                >
                  <section className="w-full max-w-sm rounded-2xl border border-[#3a3734] bg-[#262421]/95 p-5 text-center shadow-2xl">
                    {isOpponentSearchOver ? (
                      <>
                        <p
                          className="text-sm leading-6 text-[#dcd6ce]"
                          data-testid="waiting-actions-text"
                        >
                          هنوز حریفی پیدا نشد. می‌تونی دوباره تلاش کنی یا لینک اتاقت رو
                          برای دوستت بفرستی.
                        </p>
                        <p
                          className="mt-2 text-xs leading-5 text-[#a8a29a]"
                          data-testid="waiting-hint-text"
                        >
                          یا به‌جای ادامه دادن جستجو، همین حالا با ربات بازی کن.
                        </p>
                        <div className="mt-4 grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => void handleRetryMatch()}
                            disabled={isRetryingMatch || isStartingBotGame}
                            data-testid="waiting-retry-btn"
                            className="rounded-md border border-cyan-400/40 bg-cyan-500/10 px-3 py-2 text-xs font-semibold text-cyan-100 transition hover:bg-cyan-500/20 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            {isRetryingMatch ? "در حال تلاش..." : "تلاش مجدد"}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleShareRoom()}
                            disabled={isStartingBotGame}
                            data-testid="waiting-share-btn"
                            className="rounded-md border border-emerald-400/40 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-100 transition hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            اشتراک‌گذاری لینک
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handlePlayWithBot()}
                          disabled={isStartingBotGame || isRetryingMatch}
                          data-testid="waiting-bot-btn"
                          className="mt-2 w-full rounded-md border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-100 transition hover:bg-amber-500/20 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {isStartingBotGame
                            ? "در حال آماده‌سازی ربات…"
                            : `بازی با ربات (${getMaiaLevel(botLevelId).label})`}
                        </button>
                      </>
                    ) : (
                      <>
                        <p
                          className="text-sm leading-6 text-slate-100"
                          data-testid="waiting-searching-text"
                        >
                          در حال پیدا کردن حریف با ریتینگ نزدیک به شما…
                        </p>
                        <p className="mt-2 text-xs text-slate-400" data-testid="waiting-search-countdown">
                          {searchSecondsLeft} ثانیه دیگر ادامه می‌دهیم
                        </p>
                        <div
                          className="mx-auto mt-4 h-1.5 w-40 overflow-hidden rounded-full bg-[#3a3937]"
                          role="progressbar"
                          aria-valuemin={0}
                          aria-valuemax={OPPONENT_SEARCH_SECONDS}
                          aria-valuenow={searchSecondsLeft ?? 0}
                        >
                          <div
                            className="h-full rounded-full bg-cyan-400 transition-[width] duration-1000 ease-linear"
                            style={{
                              width: `${((searchSecondsLeft ?? 0) / OPPONENT_SEARCH_SECONDS) * 100}%`,
                            }}
                          />
                        </div>
                      </>
                    )}
                  </section>
                </div>
              ) : null}
            </div>
            {isWaitingForOpponent ? null : (
              <p className="text-sm text-[#bfb9b1]">
                {session.color
                  ? isPlayerTurn
                    ? isMakingMove
                      ? "در حال ارسال حرکت..."
                      : pendingPromotion
                        ? "مهره ارتقا را انتخاب کن"
                        : null
                    : null
                  : "حالت تماشاچی"}
              </p>
            )}
            {pendingPromotion ? (
              <section className="w-full max-w-[min(96vw,680px)] rounded-md border border-[#3a3734] bg-[#262421] p-3">
                <p
                  className="mb-3 text-sm font-semibold text-[#f3efe8]"
                  data-testid="promotion-picker-title"
                >
                  مهره ارتقا را انتخاب کن:
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {pendingPromotion.options.map((promotion) => {
                    return (
                      <button
                        key={promotion}
                        type="button"
                        onClick={() => void handlePromotionChoice(promotion)}
                        data-testid={`promotion-option-${promotion}`}
                        className="flex items-center justify-center rounded-md border border-cyan-400/40 bg-cyan-500/10 px-3 py-2 transition hover:bg-cyan-500/20"
                      >
                        <img
                          src={
                            PROMOTION_PIECE_IMAGE[session.color ?? "white"][
                              promotion
                            ]
                          }
                          alt=""
                          aria-hidden="true"
                          className="h-11 w-11"
                        />
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => setPendingPromotion(null)}
                  className="mt-3 rounded-md border border-slate-600 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800"
                >
                  انصراف
                </button>
              </section>
            ) : null}
          </div>

          <aside className="flex flex-col gap-4 lg:order-first">
            <section className="overflow-hidden rounded-xl border border-[#3a3734] bg-gradient-to-b from-[#2c2926] to-[#24211e] shadow-[0_18px_45px_-28px_rgba(15,23,42,0.85)]">
              <div className="flex flex-col gap-2 border-b border-[#3a3734] px-3 py-2.5">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsChatPanelOpen((prev) => !prev)}
                    data-testid="chat-toggle-btn"
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-cyan-400/35 bg-cyan-500/10 px-2.5 py-2 text-right text-xs text-cyan-100 transition hover:bg-cyan-500/20"
                  >
                    <span className="text-base leading-none">
                      <img
                        src="/icons/chat.webp"
                        alt="chat"
                        width={20}
                        height={20}
                        className="h-5 w-5"
                      />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-[11px] font-semibold sm:text-xs">
                        چت بازی
                      </span>
                      <span className="block truncate text-[10px] text-cyan-50/75 sm:text-[11px]">
                        {lastChatPreview(chatMessages)}
                      </span>
                    </span>
                  </button>
                  {hydratedSnapshot.status === "active" ||
                  hydratedSnapshot.status === "waiting" ? (
                    <>
                      <button
                        type="button"
                        disabled={
                          !session.color ||
                          hydratedSnapshot.status !== "active" ||
                          isSendingChat
                        }
                        onClick={() => setDrawOfferOpen(true)}
                        data-testid="chat-draw-btn"
                        className="rounded-lg border border-slate-500/45 bg-slate-500/10 px-2.5 py-2 text-sm font-semibold text-slate-100 transition hover:bg-slate-500/20 disabled:cursor-not-allowed disabled:opacity-60"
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
                      <button
                        type="button"
                        disabled={
                          !session.color ||
                          hydratedSnapshot.status !== "active" ||
                          isSubmitting
                        }
                        onClick={handleResign}
                        data-testid="chat-resign-btn"
                        className="rounded-lg border border-red-500/45 bg-red-500/10 px-2.5 py-2 text-sm font-semibold text-red-100 transition hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-60"
                        title="انصراف"
                      >
                        <img
                          src="/icons/enseraf.webp"
                          alt="resign"
                          width={20}
                          height={20}
                          className="h-5 w-5"
                        />
                      </button>
                      {hydratedSnapshot.status === "active" && (
                        <ReportOpponentControl
                          roomId={hydratedSnapshot.roomId}
                          token={session.token}
                          opponentIsBot={botColor !== null}
                          disabled={isSubmitting}
                        />
                      )}
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleRematchOffer()}
                        disabled={isSubmitting || rematchOfferOpen}
                        className="rounded-lg border border-emerald-400/40 bg-emerald-500/10 px-2.5 py-2 text-sm font-semibold text-emerald-100 transition hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-60"
                        title="بازی مجدد"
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
                          <polyline points="1 4 1 10 7 10" />
                          <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleNewGame()}
                        className="rounded-lg border border-cyan-400/40 bg-cyan-500/10 px-2.5 py-2 text-sm font-semibold text-cyan-100 transition hover:bg-cyan-500/20"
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
                    </>
                  )}
                </div>
                <div className="flex items-center gap-1 rounded-lg border border-slate-600 bg-slate-800/70 p-1">
                  <button
                    type="button"
                    onClick={goToFirstMove}
                    disabled={!canGoFirst}
                    title="حرکت اول"
                    className="flex flex-1 items-center justify-center rounded-md px-2 py-2 text-sm font-semibold text-slate-100 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {"|<"}
                  </button>
                  <button
                    type="button"
                    onClick={goToPreviousMove}
                    disabled={!canGoPrevious}
                    title="حرکت قبلی"
                    className="flex flex-1 items-center justify-center rounded-md px-2 py-2 text-sm font-semibold text-slate-100 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {"<"}
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleAutoPlay}
                    disabled={!canAutoPlay}
                    title={
                      isAutoPlaying ? "توقف پخش خودکار" : "پخش خودکار تا آخر"
                    }
                    className={[
                      "flex flex-1 items-center justify-center rounded-md px-2 py-2 text-sm font-semibold text-slate-100 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50",
                      isAutoPlaying ? "bg-cyan-500/20" : "bg-slate-700/30",
                    ].join(" ")}
                  >
                    {"▶"}
                  </button>
                  <button
                    type="button"
                    onClick={goToNextMove}
                    disabled={!canGoNext}
                    title="حرکت بعدی"
                    className="flex flex-1 items-center justify-center rounded-md px-2 py-2 text-sm font-semibold text-slate-100 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {">"}
                  </button>
                  <button
                    type="button"
                    onClick={goToLastMove}
                    disabled={!canGoLast}
                    title="حرکت آخر"
                    className="flex flex-1 items-center justify-center rounded-md px-2 py-2 text-sm font-semibold text-slate-100 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {">|"}
                  </button>
                </div>
              </div>
              {isChatPanelOpen ? (
                <div className="space-y-3 p-3" data-testid="chat-panel">
                  <div
                    ref={chatListRef}
                    className="h-44 space-y-2 overflow-y-auto rounded-xl border border-[#47413a] bg-[#1e1b18] p-2.5 sm:h-52"
                    data-testid="chat-message-list"
                  >
                    {chatMessages.length === 0 ? (
                      <div className="flex h-full items-center justify-center">
                        <p className="text-center text-xs text-[#9f9a93]">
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
                                "max-w-[84%] rounded-2xl px-3 py-2 shadow-sm",
                                isMine
                                  ? "rounded-br-md bg-cyan-500/16 text-cyan-50"
                                  : "rounded-bl-md bg-slate-700/35 text-slate-100",
                              ].join(" ")}
                            >
                              {!isMine ? (
                                <p className="mb-0.5 text-[10px] font-semibold text-slate-300">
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
                              <p className="mt-1 text-[10px] text-slate-300/70">
                                {formatChatMessageTime(message.createdAt)}
                              </p>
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
                            ? "bg-cyan-500/25 text-cyan-100"
                            : "text-[#bfb9b1] hover:bg-slate-700/35 hover:text-slate-100",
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
                            ? "bg-cyan-500/25 text-cyan-100"
                            : "text-[#bfb9b1] hover:bg-slate-700/35 hover:text-slate-100",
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
                          className="rounded-lg border border-cyan-400/35 bg-cyan-500/10 px-2 py-1.5 text-[11px] font-medium text-cyan-100 transition hover:bg-cyan-500/20 disabled:cursor-not-allowed disabled:opacity-60"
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
                              "shrink-0 rounded-md px-2.5 py-1 text-[11px] font-semibold transition",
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
                            className="rounded-lg border border-emerald-400/35 bg-emerald-500/10 px-1 py-1.5 text-lg text-emerald-100 transition hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            {sticker}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {isSendingChat ? (
                    <p className="text-[11px] text-cyan-100/80">
                      در حال ارسال...
                    </p>
                  ) : null}
                </div>
              ) : null}
            </section>
            {showFirstMoveTimer ? (
              <div
                className="text-center text-xs text-[#d1d0cc]"
                dir="ltr"
                data-testid="first-move-timer"
              >
                Your move. Will auto-abandon in{" "}
                <span className="font-bold tabular-nums" data-testid="first-move-countdown">
                  {formatTimer(firstMoveMsLeft ?? 0)}
                </span>
              </div>
            ) : null}
            {canAbandonOpening && session && !isSubmitting ? (
              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={handleAbortFirstMove}
                  className="rounded-md border border-[#8a3b3b] px-2 py-1 text-[11px] font-semibold text-[#e8b4b4] hover:bg-[#8a3b3b] hover:text-white"
                  data-testid="abort-first-move-btn"
                >
                  انصراف از بازی
                </button>
              </div>
            ) : null}
            <MoveList moves={hydratedSnapshot.moves} />
            {drawOfferOpen ? (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4">
                <div className="w-full max-w-sm rounded-xl border border-[#3a3734] bg-[#262421] p-6 shadow-2xl">
                  <p className="mb-4 text-center text-sm font-semibold text-[#f3efe8]">
                    درخواست مساوی را تایید میکنید؟
                  </p>
                  <div className="flex items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => void handleDrawOffer()}
                      className="rounded-lg border border-emerald-400/40 bg-emerald-500/10 px-5 py-2 text-sm font-semibold text-emerald-100 transition hover:bg-emerald-500/20"
                    >
                      بله، مساوی
                    </button>
                    <button
                      type="button"
                      onClick={() => setDrawOfferOpen(false)}
                      className="rounded-lg border border-[#57524c] bg-[#34312e] px-5 py-2 text-sm font-semibold text-[#e6e2da] transition hover:bg-[#3f3b38]"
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

      {/* Game Over Modal */}
      {gameOverModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4">
          <div className="relative w-40 rounded-xl border border-[#3a3734] bg-[#262421] p-5 shadow-2xl">
            {/* Close button */}
            <button
              type="button"
              onClick={() => setGameOverModalOpen(false)}
              className="absolute -right-2 -top-2 flex h-6 w-6 items-center justify-center rounded-full border border-[#57524c] bg-[#34312e] text-sm font-bold text-[#e6e2da] transition hover:bg-[#3f3b38]"
            >
              ✕
            </button>
            {/* A game that ended without being played says so, rather than leaving
                a bare "0" that reads like a real draw. */}
            {hydratedSnapshot &&
            hydratedSnapshot.status !== "active" &&
            hydratedSnapshot.status !== "waiting" &&
            hydratedSnapshot.drawReason?.startsWith("aborted:") ? (
              <p
                className="text-center text-xs leading-5 text-[#d1d0cc]"
                data-testid="game-abort-reason"
              >
                {gameResultText(hydratedSnapshot)}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Draw offer received modal */}
      {hydratedSnapshot.status === "active" &&
      hydratedSnapshot.drawOffer &&
      session?.color &&
      hydratedSnapshot.drawOffer.fromPlayerId !== session.playerId ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4">
          <div className="w-full max-w-sm rounded-xl border border-[#3a3734] bg-[#262421] p-6 shadow-2xl">
            <p className="mb-4 text-center text-sm font-semibold text-[#f3efe8]">
              {hydratedSnapshot.drawOffer.fromPlayerName} پیشنهاد مساوی داده
              است. می‌پذیرید؟
            </p>
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => void handleAcceptDraw()}
                className="rounded-lg border border-emerald-400/40 bg-emerald-500/10 px-5 py-2 text-sm font-semibold text-emerald-100 transition hover:bg-emerald-500/20"
              >
                بله
              </button>
              <button
                type="button"
                onClick={handleDeclineDraw}
                className="rounded-lg border border-[#57524c] bg-[#34312e] px-5 py-2 text-sm font-semibold text-[#e6e2da] transition hover:bg-[#3f3b38]"
              >
                خیر
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Rematch request received modal */}
      {rematchReceived ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4">
          <div className="w-full max-w-sm rounded-xl border border-[#3a3734] bg-[#262421] p-6 shadow-2xl">
            <p className="mb-4 text-center text-sm font-semibold text-[#f3efe8]">
              حریف درخواست بازی مجدد را دارد. می‌پذیرید؟
            </p>
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => void handleAcceptRematch()}
                className="rounded-lg border border-emerald-400/40 bg-emerald-500/10 px-5 py-2 text-sm font-semibold text-emerald-100 transition hover:bg-emerald-500/20"
              >
                بله
              </button>
              <button
                type="button"
                onClick={handleDeclineRematch}
                className="rounded-lg border border-[#57524c] bg-[#34312e] px-5 py-2 text-sm font-semibold text-[#e6e2da] transition hover:bg-[#3f3b38]"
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
