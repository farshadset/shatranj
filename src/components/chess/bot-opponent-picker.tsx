"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { BotLevelPicker } from "@/components/chess/bot-level-picker";
import {
  QuotaLimitDialog,
  type QuotaNotice,
} from "@/components/analysis/quota-limit-dialog";
import { ChessApiError } from "@/lib/chess/api-error";
import {
  buildPlayerIdentity,
  createRoom,
  getGuestName,
} from "@/lib/chess/client";
import {
  BOT_TIME_CONTROL_INCREMENT_SECONDS,
  BOT_TIME_CONTROL_MINUTES,
  DEFAULT_BOT_TIER_ID,
  getBotTier,
  type BotTier,
} from "@/lib/chess/bot-ladder";
import {
  BOT_LEVELS,
  OFFLINE_BOT_LEVEL_STORAGE_KEY,
  OFFLINE_NEW_GAME_STORAGE_KEY,
} from "@/lib/chess/bot-levels";
import {
  rememberMaiaLevel,
  readPreferredMaiaLevel,
} from "@/lib/chess/maia/preferences";
import { PROFILE_USERNAME_STORAGE_KEY } from "@/lib/profile/constants";
import {
  clearAllStoredSessions,
  writeStoredSession,
} from "@/lib/chess/session-storage";

/**
 * The name to seat the game under.
 *
 * The signed-in name when there is one, the persisted guest name otherwise. Read
 * here rather than handed in, so the page is a link away from anywhere and does
 * not depend on the shell that linked to it having loaded an account first.
 */
function playerName(): string {
  try {
    const signedIn = window.localStorage
      .getItem(PROFILE_USERNAME_STORAGE_KEY)
      ?.trim();
    if (signedIn) return signedIn;
  } catch {
    // Storage can be unavailable; the guest name is a fine answer.
  }
  return getGuestName();
}

/** A game this browser left open, and the button that goes back to it. */
type OpenBotGame = {
  roomId: string;
  botRating: number | null;
  opponentName: string | null;
  ply: number;
  updatedAt: string;
};

/** Stars per rung, keyed by the rung's id (its rating as a string). */
type StarsByTier = Record<string, { stars: number }>;


/**
 * Choosing an opponent.
 *
 * This is a page rather than a row of buttons for the same reason the ladder is
 * forty rungs rather than five: the old picker was one line of buttons on the
 * home screen, which is what held it to five levels. A page has room for the
 * whole range, and for saying which of the two engines is playing — and it means
 * the home screen is not carrying a control nobody uses.
 *
 * There is no clock to choose. A bot game is about the opponent, and offering a
 * clock here asked a question the player did not come to answer.
 *
 * The ladder is the page. Nothing here duplicates it; this reads
 * `bot-ladder.ts` and shows what that file says.
 */
export function BotOpponentPicker() {
  const router = useRouter();

  const [tierId, setTierId] = useState<string>(DEFAULT_BOT_TIER_ID);
  const [isStarting, setIsStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set when the server says this identity may not run bot games at all,
  // which is a different answer from "the game did not start".
  const [accessNotice, setAccessNotice] = useState<QuotaNotice | null>(null);
  const [openGames, setOpenGames] = useState<OpenBotGame[]>([]);
  const [starsByTier, setStarsByTier] = useState<StarsByTier>({});
  const [offline, setOffline] = useState(false);

  // Starting a game is a round trip, and a player who has just lost their
  // connection should be sent to the room that works without one instead of
  // watching a request time out.
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  // The stars this browser has earned, read once on arrival. The read is asked
  // before the ladder paints so a rung already beaten shows its badge on the
  // first paint rather than gaining stars mid-scroll.
  useEffect(() => {
    const clientId = buildPlayerIdentity(null);
    if (!clientId) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(
          `/api/chess/bot-stars?clientId=${encodeURIComponent(clientId)}`,
        );
        if (!response.ok) return;
        const body = (await response.json()) as { stars?: StarsByTier };
        if (!cancelled && body.stars) setStarsByTier(body.stars);
      } catch {
        // A picker that cannot read stars still grants opponents.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /**
   * The game this browser walked away from, if there is one.
   *
   * A bot game has no clock, so nothing has been lost by closing the tab and the
   * position is exactly where it was left. Coming back to it is therefore better
   * than starting again, and the alternative — a ladder that quietly forgets and
   * deals a new game — is the same as losing the player's place.
   *
   * Only the newest is offered. The rest are closed as history when the next game is
   * started, and listing them would be a list of things the player is not being
   * asked to choose between.
   */
  useEffect(() => {
    // The same identity `createRoom` will store, prefix included: a bare client id is
    // a different string to the one the session row holds, and a lookup that does not
    // match finds nothing.
    const clientId = buildPlayerIdentity(null);
    if (!clientId) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(
          `/api/chess/bot-games/open?clientId=${encodeURIComponent(clientId)}`,
        );
        if (!response.ok) return;
        const body = (await response.json()) as { games?: OpenBotGame[] };
        if (!cancelled) setOpenGames(body.games ?? []);
      } catch {
        // Not being able to offer a game back is no reason to hide the ladder.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Guests are allowed in, because a newcomer with nobody to play is exactly the
  // person who needs an opponent, and a bot game moves no rating for anyone. The
  // name is only needed once the game is actually created, so it is read here
  // rather than blocking the page on an account lookup.
  useEffect(() => {
    setTierId(readPreferredMaiaLevel());
  }, []);

  const tier: BotTier = useMemo(() => getBotTier(tierId), [tierId]);

  /**
   * Picks an opponent and starts the game against it.
   *
   * One step, not two. There used to be a start button below the ladder that
   * repeated the choice the player had already made by clicking a card, which
   * asked them to confirm something they had just decided — and left room to click
   * a card and then click something else and get a game against a bot they had
   * not chosen.
   *
   * The guard is what the button used to be for. `createRoom` takes a round trip
   * and a card stays clickable for the whole of it, so without this two quick
   * clicks seat two rooms and the player lands in whichever the router reached
   * last. The cards are disabled the moment this runs.
   */
  const handleSelect = useCallback(
    (nextTierId: string) => {
      if (isStarting) return;
      const next = getBotTier(nextTierId);
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        // The ladder's rungs are forty; the offline room knows five. Handing it the
        // nearest one keeps the strength the player just chose instead of resetting
        // every offline game to the default.
        const nearest = BOT_LEVELS.reduce((best, level) =>
          Math.abs(level.rating - next.rating) < Math.abs(best.rating - next.rating)
            ? level
            : best,
        );
        try {
          window.localStorage.setItem(OFFLINE_BOT_LEVEL_STORAGE_KEY, nearest.id);
          window.localStorage.setItem(OFFLINE_NEW_GAME_STORAGE_KEY, nearest.id);
        } catch {
          // The room falls back to its own remembered level.
        }
        router.push("/offline");
        return;
      }
      setTierId(next.id);
      setError(null);
      setIsStarting(true);
      void (async () => {
        try {
          const response = await createRoom({
            name: playerName(),
            timeControlMinutes: BOT_TIME_CONTROL_MINUTES,
            incrementSeconds: BOT_TIME_CONTROL_INCREMENT_SECONDS,
            botLevelId: next.id,
            ratingKey: null,
          });
          // Remembered so the waiting room's "play the bot" hands the player the
          // strength they chose here rather than asking again.
          rememberMaiaLevel(next.id);
          writeStoredSession({
            roomId: response.snapshot.roomId,
            session: response.session,
          });
          router.push(`/online?room=${response.snapshot.roomId}`);
        } catch (cause: unknown) {
          if (cause instanceof ChessApiError && cause.code === "ENGINE_REQUIRES_GOOGLE") {
            setAccessNotice({
              feature: "analysis",
              kind: "google",
              message: cause.message,
            });
            setIsStarting(false);
            return;
          }
          setError(
            cause instanceof Error
              ? cause.message
              : "شروع بازی با ربات ممکن نشد. دوباره تلاش کنید.",
          );
          // Unlocked rather than left disabled: the failure is shown above the
          // ladder, and a player who has just been told to try again needs
          // something to press.
          setIsStarting(false);
        }
      })();
    },
    [isStarting, router],
  );

  /**
   * Goes back to the game this browser left open.
   *
   * The idle sweep may have paused it while the tab was closed; waking it is a small
   * request, and it is sent before the navigation so the room opens on the game rather
   * than on the pause. A failed wake is not fatal: the room is the destination either
   * way, and an already-active game needs no wake.
   */
  const handleContinue = useCallback(
    (roomId: string) => {
      if (isStarting) return;
      setIsStarting(true);
      const clientId = buildPlayerIdentity(null);
      void (async () => {
        if (clientId) {
          const controller = new AbortController();
          const timer = window.setTimeout(() => controller.abort(), 4_000);
          try {
            await fetch("/api/chess/bot-games/reopen", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ roomId, clientId }),
              signal: controller.signal,
            });
          } catch {
            // The room is the destination whether or not the wake was needed.
          } finally {
            window.clearTimeout(timer);
          }
        }
        router.push(`/online?room=${roomId}`);
      })();
    },
    [isStarting, router],
  );

  // `max-w-3xl`, sized to the six-column grid rather than to the window, so the
  // whole page stays one narrow column however wide the window gets. The ladder
  // is the only control here and at full width it is a wall of forty faces.
  return (
    <main
      className="mx-auto w-full max-w-3xl space-y-4 px-4 py-8"
      data-testid="bot-opponent-page"
    >
      {error ? (
        <p
          className="rounded-xl bg-red-500/15 px-4 py-3 text-center text-sm font-semibold text-red-200"
          data-testid="bot-page-error"
        >
          {error}
        </p>
      ) : null}

      {accessNotice ? (
        <QuotaLimitDialog
          notice={accessNotice}
          onClose={() => setAccessNotice(null)}
        />
      ) : null}

      {offline ? (
        <p
          className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-center text-sm font-semibold text-amber-100"
          data-testid="bot-offline-notice"
        >
          اینترنت قطع است — بازی آفلاین با ربات از همان‌جا که رها کرده‌اید ادامه می‌یابد.
        </p>
      ) : null}

      {openGames[0] ? (
        <button
          type="button"
          disabled={isStarting}
          onClick={() => handleContinue(openGames[0]!.roomId)}
          className="flex w-full items-center justify-between gap-3 rounded-xl border border-[#4d5969] bg-[#36404c] px-4 py-3 text-right transition hover:border-[#5d6d7e] hover:bg-[#404c59] disabled:cursor-not-allowed disabled:opacity-60"
          data-testid="bot-continue-game"
        >
          <span className="text-sm font-semibold text-slate-100">
          ادامه با {openGames[0].opponentName ?? "ربات"}
          </span>
        </button>
      ) : null}

      <BotLevelPicker
        onSelect={handleSelect}
        selectedTierId={tier.id}
        disabled={isStarting}
        starsByTier={starsByTier}
      />

      <button
        type="button"
        onClick={() => router.push("/offline")}
        className="w-full rounded-xl border border-[#4d5969] bg-[#2f3742] px-4 py-3 text-sm font-semibold text-slate-200 transition hover:border-[#5d6d7e] hover:bg-[#36404c]"
        data-testid="bot-offline-link"
      >
        بازی آفلاین با ربات — بدون اینترنت
      </button>
    </main>
  );
}
