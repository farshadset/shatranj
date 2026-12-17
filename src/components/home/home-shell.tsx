"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { UserPlus } from "lucide-react";
import {
  cancelLobbyRoom,
  createRoom,
  fetchLobbyGames,
  fetchRoom,
  getGuestName,
  joinRoom,
} from "@/lib/chess/client";
import { ChessApiError } from "@/lib/chess/api-error";
import { PuzzleContent } from "@/components/puzzle/puzzle-content";
import { GoogleSignInButton } from "@/components/auth/google-sign-in-button";
import { PhoneAuthForm } from "@/components/auth/phone-auth-form";
import { useRecaptcha } from "@/components/auth/use-recaptcha";
import {
  dismissAppToast,
  showAppToast,
} from "@/components/ui/app-toast";
import { playSound } from "@/lib/sound/sound-effects";
import {
  HomeSidebar,
  SIDEBAR_DESTINATIONS,
  SIDEBAR_FOOTER_ACTIONS,
  type SidebarDestination,
} from "@/components/home/home-sidebar";
import { useIsDesktop } from "@/hooks/useIsDesktop";
import { useVisiblePoll } from "@/hooks/use-visible-poll";
import { MobileTabBar } from "@/components/home/mobile-tab-bar";
import { FoldPanel } from "@/components/ui/fold-panel";
import type { FooterTab } from "@/components/home/footer-items";
import {
  GuestLevelPrompt,
  hasAnsweredLevelQuestion,
} from "@/components/profile/guest-level-prompt";
import { GameHistoryPanel } from "@/components/profile/game-history-panel";
import { SyncPage } from "@/components/sync/sync-page";
import { ProfileAvatar } from "@/components/profile/profile-avatar";
import {
  ProfileRatingCard,
  RATING_CATEGORY_IDS,
  type RatingCategory,
  type RatingCategoryStat,
} from "@/components/profile/rating-cards";
import { toPersianDigits } from "@/lib/news/format";
import {
  formatLobbyTimeControl,
  isCorrespondenceTimeControlMs,
} from "@/lib/chess/time-control";
import type { LobbyGame, RoomSnapshot } from "@/lib/chess/types";
import { reportAutoRecovery } from "@/lib/telemetry/recovery";
import {
  PROFILE_USERNAME_STORAGE_KEY,
  USERNAME_MAX_LENGTH,
} from "@/lib/profile/constants";
import { clearClientEntitlements } from "@/lib/plans/client-entitlements";
import { fetchRatingKey } from "@/lib/profile/rating-key";
import {
  clearAllStoredSessions,
  clearStoredSession,
  listStoredSessions,
  readStoredSession,
  writeStoredSession,
} from "@/lib/chess/session-storage";

/** The four types the bottom-bar work took out with it, restored from what the store
 *  actually returns rather than from memory — `NotificationView` in particular is wider
 *  than the stored row, because the message is written here and not there. */
type FriendRelation = "none" | "friend" | "incoming" | "outgoing";

interface FriendPresenceItem {
  username: string;
  online: boolean;
}

interface NotificationItem {
  id: string;
  type: string;
  actorUsername: string;
  message: string;
  createdAt: number;
  read: boolean;
  /** Present on discount notifications, which are stored outside the profile JSON. */
  code?: string;
}

type HomePanel = "menu" | "friend-play";
type ProfileMode = "login" | "register";
type ProfilePanel = "overview" | "friends" | "games" | "sync" | "notifications" | "password" | "account";
// The password form is a section inside the account panel, not a panel of its own,
// so an address naming it has nothing to open.
const PROFILE_PANELS: ProfilePanel[] = [
  "overview",
  "friends",
  "games",
  "sync",
  "notifications",
  "account",
];
type UsernameCheckStatus = "idle" | "checking" | "available" | "taken";

interface GameInviteItem {
  id: string;
  fromUsername: string;
  roomId: string;
  timeControlMinutes: number;
  incrementSeconds: number;
  createdAt: number;
}

interface OnlineTimeControlOption {
  id: string;
  label: string;
  timeControlMinutes: number;
  incrementSeconds: number;
  category: "bullet" | "blitz" | "rapid";
  displayTime: string;
  displayIncrement: string;
}

interface ApiResponse {
  status?: string;
  persistence?: string;
  user?: { username: string };
  friends?: string[];
  friendPresence?: FriendPresenceItem[];
  incomingRequests?: string[];
  outgoingRequests?: string[];
  incomingCount?: number;
  incomingGameInvites?: GameInviteItem[];
  users?: Array<{ username: string; relation: FriendRelation }>;
  joinedAt?: number;
  /** False for a Google-created account, which has no password yet. */
  hasPassword?: boolean;
  /** The signed-in account's verified phone, masked; null when it has none. */
  phone?: string | null;
  /** The signed-in account's own stance on who may see it online. */
  presenceVisibility?: "everyone" | "friends" | "nobody";
  /** The signed-in account's stance on who may read its game history. */
  gameHistoryVisibility?: "everyone" | "friends" | "nobody";
  notifications?: NotificationItem[];
  unreadCount?: number;
  invite?: { toUsername: string; inviteId: string };
  response?: { inviteId: string; action: "accept" | "reject" };
  available?: boolean;
  suggestions?: string[];
  /** The avatar route's acceptance stamp and the copy of the new URL it hands back. */
  ok?: boolean;
  version?: number;
  avatarUrl?: string;
  error?: { code?: string; message?: string };
}

function getOrCreateChessClientId(): string {
  const storageKey = "realtime-chess-client-id";
  const existing = localStorage.getItem(storageKey)?.trim() ?? "";
  if (existing) {
    return existing;
  }
  const generated = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  localStorage.setItem(storageKey, generated);
  return generated;
}

const ONLINE_TIME_CONTROL_STORAGE_KEY = "realtime-chess-online-time-control";
const ONLINE_TIME_CONTROL_DEFAULT_ID = "3-2";
/**
 * The ring shown on the tile that was chosen.
 *
 * The wait belongs to the button the reader pressed: a spinner anywhere else — a
 * full page, a toast — asks them to look away from the thing they just decided,
 * and this answers in the same place they are already looking.
 */
function StartingSpinner({ size = "sm" }: { size?: "sm" | "lg" }) {
  const dimension =
    size === "lg" ? "h-8 w-8 border-[3px]" : "h-3.5 w-3.5 border-2";
  return (
    <span
      aria-hidden="true"
      className={`inline-block animate-spin rounded-full border-current border-t-transparent motion-reduce:animate-none ${dimension}`}
    />
  );
}

const ONLINE_TIME_CONTROL_OPTIONS: OnlineTimeControlOption[] = [
  // Bullet
  {
    id: "1-0",
    label: "1 | 0",
    timeControlMinutes: 1,
    incrementSeconds: 0,
    category: "bullet",
    displayTime: "1",
    displayIncrement: "0",
  },
  {
    id: "1-1",
    label: "1 | 1",
    timeControlMinutes: 1,
    incrementSeconds: 1,
    category: "bullet",
    displayTime: "1",
    displayIncrement: "1",
  },
  {
    id: "2-1",
    label: "2 | 1",
    timeControlMinutes: 2,
    incrementSeconds: 1,
    category: "bullet",
    displayTime: "2",
    displayIncrement: "1",
  },
  // Blitz
  {
    id: "3-0",
    label: "3 | 0",
    timeControlMinutes: 3,
    incrementSeconds: 0,
    category: "blitz",
    displayTime: "3",
    displayIncrement: "0",
  },
  {
    id: "3-2",
    label: "3 | 2",
    timeControlMinutes: 3,
    incrementSeconds: 2,
    category: "blitz",
    displayTime: "3",
    displayIncrement: "2",
  },
  {
    id: "5-0",
    label: "5 | 0",
    timeControlMinutes: 5,
    incrementSeconds: 0,
    category: "blitz",
    displayTime: "5",
    displayIncrement: "0",
  },
  // Rapid
  {
    id: "10-0",
    label: "10 | 0",
    timeControlMinutes: 10,
    incrementSeconds: 0,
    category: "rapid",
    displayTime: "10",
    displayIncrement: "0",
  },
  {
    id: "10-2",
    label: "10 | 2",
    timeControlMinutes: 10,
    incrementSeconds: 2,
    category: "rapid",
    displayTime: "10",
    displayIncrement: "2",
  },
  {
    id: "15-10",
    label: "15 | 10",
    timeControlMinutes: 15,
    incrementSeconds: 10,
    category: "rapid",
    displayTime: "15",
    displayIncrement: "10",
  },
  {
    id: "30-0",
    label: "30 | 0",
    timeControlMinutes: 30,
    incrementSeconds: 0,
    category: "rapid",
    displayTime: "30",
    displayIncrement: "0",
  },
];
const FRIEND_INVITE_TIME_OPTIONS = ONLINE_TIME_CONTROL_OPTIONS;

/**
 * The name each category is shown under on a pool tile.
 *
 * Written out rather than derived from the id, because `bullet` reads as a word and
 * the label is a name shown on its own, not a word inside a sentence.
 */
const TIME_CONTROL_CATEGORY_LABELS: Record<
  OnlineTimeControlOption["category"],
  string
> = {
  bullet: "Bullet",
  blitz: "Blitz",
  rapid: "Rapid",
};

/**
 * The three ways to find an opponent on the wide screen, as tabs rather than one list.
 *
 * Correspondence is a tab of its own rather than a fourth group of pools inside the
 * quick tab, because it is not the same kind of promise. Everything in the quick tab is
 * a game somebody could sit down in this afternoon; a correspondence game is one that has
 * been on offer for days and expects to be answered tomorrow. Keeping them on one list
 * would make the reader sort them by eye, and the sort is the whole reason they are two
 * things.
 */
type LobbyTab = "quick" | "lobby";

const LOBBY_TABS: Array<{ id: LobbyTab; label: string }> = [
  { id: "quick", label: "بازی سریع" },
  { id: "lobby", label: "لابی" },
];

interface CorrespondenceTimeControlOption {
  id: string;
  /** How many days a side gets for the whole game. */
  days: number;
}

/**
 * The correspondence pools.
 *
 * The ladder a correspondence lobby has always been drawn on — a day, then the slower
 * rungs people actually ask for. One day is the fast end of correspondence rather than
 * the slow end of blitz: a game still outlives an evening, which is what puts it in a
 * list of its own rather than at the bottom of the rapid pools.
 *
 * `days` rather than `timeControlMinutes` because the pool is a number of days and
 * nothing else. The clock it becomes is worked out where the game is created, so there
 * is one place that decides how long a day is rather than five places that each carry
 * a number of minutes and hope they agree.
 */
const CORRESPONDENCE_TIME_OPTIONS: CorrespondenceTimeControlOption[] = [
  { id: "1d", days: 1 },
  { id: "2d", days: 2 },
  { id: "3d", days: 3 },
  { id: "7d", days: 7 },
  { id: "14d", days: 14 },
];

/** The only place a day is turned into the minutes the create endpoint takes. */
const MINUTES_PER_DAY = 24 * 60;

/**
 * The presets offered beside the custom sliders.
 *
 * The usual ladder, so a player who does not want to drag anything still reaches the
 * common controls. Written as minutes and seconds rather than ids, because a preset
 * is two numbers the sliders then show.
 */
const CUSTOM_TIME_PRESETS: Array<{ minutes: number; increment: number }> = [
  // The six the wider web plays that the clock pools above do not already carry.
  // Picked against the published popularity data — chess.com's 2025 survey of
  // 19.8M games has its pool ladders as the most-played (10+0, 3+0, 1+0, 5+0,
  // then the increments 3+2 / 1+1 / 2+1 / 15+10), and its own standard card adds
  // 5|2, 5|5 and the 20-minute rapid, while lichess plays most at 2+0, 10+10 and
  // the classical 15+15 — six notches the pools skip.
  { minutes: 2, increment: 0 },
  { minutes: 5, increment: 2 },
  { minutes: 5, increment: 5 },
  { minutes: 10, increment: 10 },
  { minutes: 15, increment: 15 },
  { minutes: 20, increment: 0 },
  // The card's own defaults, kept beside the ones above.
  { minutes: 5, increment: 3 },
  { minutes: 10, increment: 5 },
  { minutes: 30, increment: 20 },
];

/** How often the open-games list is re-read while the lobby tab is showing. */
const LOBBY_REFRESH_MS = 5000;

/**
 * How often the correspondence list is re-read.
 *
 * A minute, against the five seconds the fast lobby uses. The slow rate is not a
 * concession to load — one read a minute is nothing — it is that a shorter interval
 * cannot buy anything here: a game measured in days is not going to be claimed and
 * released inside twenty seconds, and a row that does change that fast is one the
 * reader will see on their next look regardless.
 */

/** The slider ranges, matching what the server accepts for a room's clock. */
const CUSTOM_MINUTES_MIN = 1;
const CUSTOM_MINUTES_MAX = 180;
const CUSTOM_INCREMENT_MIN = 0;
const CUSTOM_INCREMENT_MAX = 30;

/**
 * The fold animation for a form the reader asked for and dismissed.
 *
 * CSS animations rather than a state-driven transition: an animation's timeline is
 * fixed at the commit, so the form can never paint at full height first and pretend
 * to open after — the mid-flight frames exist whether the browser coalesces the
 * commits or not. Opening mounts with `.fold-open`; closing flips `.fold-close`,
 * lets it play out, and then drops the content.
 */
/** The desktop presets: the three clocks chess.com's own card puts on its row —
 *  short, medium, and long — rather than every half-step the server would accept. */
/** The desktop presets, north to south: the six web-popular clocks the sites' own
 *  data rates most (see the ladder above), then the card's three defaults — nine on
 *  one column of three rows, so the ladder reads as one spread. */
const DESKTOP_PRESET_IDS = new Set([
  "2-0",
  "5-2",
  "5-3",
  "5-5",
  "10-5",
  "10-10",
  "15-15",
  "20-0",
  "30-20",
]);

/**
 * The custom game panel: two sliders and the preset ladder.
 *
 * Sliders rather than a list of every possible control, because the room the server
 * accepts is any minutes/seconds pair and a list would be unbounded. The preset row
 * is what covers the common cases without touching the sliders.
 */
function CustomGamePanel({
  minutes,
  increment,
  onMinutesChange,
  onIncrementChange,
  onStart,
  isStarting,
  /**
   * The breakpoint this copy serves, so the phone's copy carries its own testids.
   * Both copies ship in the document — the media query only hides one — and two
   * identical ids would leave a test reading whichever it meets first.
   */
  testIdPrefix = "",
  /**
   * The desktop-only preset ladder. The phone's slider row has no room for eleven
   * extra tiles, so the mobile copy asks for the presets to be left out and gets the
   * sliders alone.
   */
  showPresets = true,
  /**
   * Whether the panel draws its own border. The desktop copy floats in the card and
   * needs the box; the phone's copy already sits inside the pool box, so an inner
   * border is a frame on a frame.
   */
  boxed = true,
}: {
  minutes: number;
  increment: number;
  onMinutesChange: (value: number) => void;
  onIncrementChange: (value: number) => void;
  onStart: () => void;
  isStarting: boolean;
  testIdPrefix?: string;
  showPresets?: boolean;
  boxed?: boolean;
}) {
  const matchesPreset = (preset: { minutes: number; increment: number }) =>
    preset.minutes === minutes && preset.increment === increment;

  return (
    <div
      className={`space-y-4 rounded-2xl bg-[#1E1E1E] p-4 ${boxed ? "border border-[#2b3536]" : ""}`}
      data-testid={`${testIdPrefix}custom-game-panel`}
    >
      <div className="flex items-center justify-center gap-6">
        <label className="flex-1 text-center">
          <span className="mb-2 flex items-center justify-between text-xs text-[#d6d3ce]">
            <span
              className="rounded bg-[#283233] px-2 py-0.5 font-bold text-[#bfe0dc]"
              dir="ltr"
            >
              {increment}s
            </span>
            <span>افزایش بعد از هر حرکت</span>
          </span>
          <input
            type="range"
            min={CUSTOM_INCREMENT_MIN}
            max={CUSTOM_INCREMENT_MAX}
            step={1}
            value={increment}
            onChange={(event) => onIncrementChange(Number(event.target.value))}
            data-testid={`${testIdPrefix}custom-increment-slider`}
            className="w-full accent-[#3A7D78]"
            dir="ltr"
          />
        </label>
        <span className="pt-6 text-lg font-bold text-[#b9b5ae]">+</span>
        <label className="flex-1 text-center">
          <span className="mb-2 flex items-center justify-between text-xs text-[#d6d3ce]">
            <span
              className="rounded bg-[#283233] px-2 py-0.5 font-bold text-[#bfe0dc]"
              dir="ltr"
            >
              {minutes}m
            </span>
            <span>دقیقه برای هر بازیکن</span>
          </span>
          <input
            type="range"
            min={CUSTOM_MINUTES_MIN}
            max={CUSTOM_MINUTES_MAX}
            step={1}
            value={minutes}
            onChange={(event) => onMinutesChange(Number(event.target.value))}
            data-testid={`${testIdPrefix}custom-minutes-slider`}
            className="w-full accent-[#3A7D78]"
            dir="ltr"
          />
        </label>
      </div>
      {showPresets ? (
        <div
          className="grid grid-cols-3 gap-2"
          data-testid={`${testIdPrefix}custom-presets`}
        >
          {CUSTOM_TIME_PRESETS.filter((preset) =>
            DESKTOP_PRESET_IDS.has(`${preset.minutes}-${preset.increment}`),
          ).map((preset) => (
            <button
              key={`${preset.minutes}-${preset.increment}`}
              type="button"
              onClick={() => {
                onMinutesChange(preset.minutes);
                onIncrementChange(preset.increment);
              }}
              data-testid={`${testIdPrefix}custom-preset-${preset.minutes}-${preset.increment}`}
              className={`rounded-lg border px-2 py-1.5 text-xs font-semibold transition ${
                matchesPreset(preset)
                  ? "border-[#749bbf] bg-[rgba(116,155,191,0.22)] text-white"
                  : "border-[#4d5969] bg-[#36404c] text-[#f0f4f9] hover:border-[#5d6d7e] hover:bg-[#404c59]"
              }`}
              dir="ltr"
            >
              {preset.minutes}+{preset.increment}
            </button>
          ))}
        </div>
      ) : null}
      <button
        type="button"
        onClick={onStart}
        disabled={isStarting}
        data-testid={`${testIdPrefix}custom-game-create-btn`}
        className="w-full rounded-xl border border-[#749bbf]/50 bg-[#749bbf]/10 px-4 py-3 text-base font-semibold text-[#E8E2D4] transition hover:bg-[#749bbf]/20 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {isStarting ? (
          "در حال ساخت…"
        ) : (
          // The same writing the clock pools use: no increment reads `X min`, any
          // increment reads `X|Y` — the `+` is this page's slider label, not the way
          // a clock is announced elsewhere on the site.
          <span>
            ساخت بازی{" "}
            <span dir="ltr" className="inline-block font-bold">
              {increment > 0 ? `${minutes}|${increment}` : `${minutes} min`}
            </span>
          </span>
        )}
      </button>
    </div>
  );
}

/**
 * The open games anyone may sit down in, newest first.
 *
 * A row is the button, because the whole point of the list is that picking a game is
 * how you choose an opponent, so the click has to be the row rather than a control
 * inside it. The one exception is the viewer's own row, which carries a control inside
 * it instead: there is no opponent to choose there, only an advertisement to withdraw.
 *
 * One list for both lobbies rather than one per tab: a row is a row, and the only thing
 * that differs between a ten-minute game and a ten-day one is the number on it — which
 * `formatLobbyTimeControl` already knows how to write. `emptyMessage` is the one thing
 * that genuinely differs, because the way to get a row into this list is a different
 * button on each tab.
 */
function LobbyGameList({
  games,
  isLoading,
  isJoiningRoomId,
  cancellingRoomId,
  onJoin,
  onCancel,
  emptyMessage,
  testIdPrefix = "lobby-game",
}: {
  games: LobbyGame[];
  isLoading: boolean;
  isJoiningRoomId: string | null;
  /** The row a withdrawal is in flight for, so only that one reads as busy. */
  cancellingRoomId: string | null;
  onJoin: (roomId: string) => void;
  onCancel: (roomId: string) => void;
  emptyMessage: string;
  testIdPrefix?: string;
}) {
  return (
    <div data-testid={`${testIdPrefix}-list`}>
      {isLoading && games.length === 0 ? (
        <p className="rounded-xl border border-[#2b3536] bg-[#1E1E1E] px-3 py-6 text-center text-sm text-[#b9b5ae]">
          در حال بارگذاری بازی‌های باز…
        </p>
      ) : games.length === 0 ? (
        <p
          className="rounded-xl border border-[#2b3536] bg-[#1E1E1E] px-3 py-6 text-center text-sm text-[#b9b5ae]"
          data-testid={`${testIdPrefix}-empty`}
        >
          {emptyMessage}
        </p>
      ) : (
        <ul className="space-y-2">
          {games.map((game) => (
            <li key={game.roomId}>
              {/* The creator's own game is shown rather than hidden: it is still out
                  there waiting for somebody, and the row is the way back into the
                  room that advertises it. The button opens the creator's own seat;
                  it does not try to take the second one. */}
              {game.isOwn ? (
                <div
                  data-testid={`${testIdPrefix}-own-${game.roomId}`}
                  className="flex w-full items-center justify-between gap-3 rounded-xl border border-[#3A7D78]/40 bg-[#3A7D78]/5 px-4 py-3"
                >
                  <button
                    type="button"
                    onClick={() => onJoin(game.roomId)}
                    data-testid={`${testIdPrefix}-open-${game.roomId}`}
                    title="رفتن به اتاق این بازی"
                    className="flex min-w-0 flex-1 items-center justify-between gap-3 rounded-lg text-right transition hover:text-white"
                  >
                    <span className="truncate text-sm font-semibold text-[#bfe0dc]">
                      {game.playerName || "مهمان"}
                      <span className="ms-2 text-xs font-normal text-[#b9b5ae]">
                        بازی شما
                      </span>
                    </span>
                    <span className="shrink-0 text-base font-bold text-[#E8E2D4]">
                      {formatLobbyTimeControl(
                        game.timeControlMs,
                        game.incrementMs,
                      )}
                    </span>
                  </button>
                  {/* The withdraw lives on the row it withdraws rather than somewhere
                      else in the panel, because a player looking at this row is looking
                      at the thing the control acts on. */}
                  <button
                    type="button"
                    onClick={() => onCancel(game.roomId)}
                    disabled={cancellingRoomId !== null}
                    data-testid={`${testIdPrefix}-cancel-${game.roomId}`}
                    title="این درخواست از لابی برداشته شود"
                    className="shrink-0 rounded-lg border border-[#3c484a] px-2.5 py-1 text-xs font-semibold text-[#d6d3ce] transition hover:border-rose-400/60 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {cancellingRoomId === game.roomId
                      ? "در حال لغو…"
                      : "لغو درخواست"}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => onJoin(game.roomId)}
                  disabled={isJoiningRoomId !== null}
                  data-testid={`${testIdPrefix}-row-${game.roomId}`}
                  className="flex w-full items-center justify-between gap-3 rounded-xl border border-[#2b3536] bg-[#1E1E1E] px-4 py-3 text-right transition hover:border-[#3A7D78]/50 hover:bg-[#283233]/60 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <span className="text-sm font-semibold text-[#f0f0f0]">
                    {game.playerName || "مهمان"}
                  </span>
                  <span className="text-base font-bold text-[#e6e3de]">
                    {formatLobbyTimeControl(
                      game.timeControlMs,
                      game.incrementMs,
                    )}
                  </span>
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Correspondence: the pools above, the games on offer below.
 *
 * Both halves are on one screen rather than a picker and then a list, because in
 * correspondence nobody is waiting for a game the way they do in the quick tab. The pool
 * answers "how long have I got", the list answers "is anybody else in the same mood",
 * and a player choosing a fourteen-day game wants to know both before they commit to
 * one — not to pick a clock, come back, and find the list. The fast lobby does not need
 * this, because there a click on a pool is the end of the decision.
 *
 * The pool tiles carry no increment, which is not an omission. A correspondence clock
 * is days long, so an increment is a rounding error on it: the only thing that decides
 * a move is whether you got to it at all.
 */
function CorrespondencePanel({
  games,
  isLoading,
  isStarting,
  isJoiningRoomId,
  cancellingRoomId,
  selectedPoolId,
  onSelectPool,
  onJoin,
  onCancel,
}: {
  games: LobbyGame[];
  isLoading: boolean;
  isStarting: boolean;
  isJoiningRoomId: string | null;
  cancellingRoomId: string | null;
  selectedPoolId: string;
  onSelectPool: (optionId: string) => void;
  onJoin: (roomId: string) => void;
  onCancel: (roomId: string) => void;
}) {
  return (
    <div className="space-y-5" data-testid="correspondence-panel">
      <div
        className="grid grid-cols-3 gap-2 sm:grid-cols-5"
        data-testid="correspondence-pools"
      >
        {CORRESPONDENCE_TIME_OPTIONS.map((option) => (
          <button
            key={option.id}
            type="button"
            onClick={() => onSelectPool(option.id)}
            disabled={isStarting}
            data-testid={`correspondence-pool-${option.id}`}
            className={`flex flex-col items-center justify-center gap-1 rounded-2xl border px-3 py-5 transition disabled:cursor-not-allowed disabled:opacity-60 ${
              selectedPoolId === option.id
                ? "border-[#749bbf] bg-[rgba(116,155,191,0.22)] text-white shadow-[0_0_10px_rgba(116,155,191,0.25)]"
                : "border-[#4d5969] bg-[#36404c] text-[#f0f4f9] hover:border-[#5d6d7e] hover:bg-[#404c59]"
            }`}
          >
            <span className="text-2xl font-bold leading-tight">
              {toPersianDigits(String(option.days))}
            </span>
            <span className="text-xs font-medium uppercase tracking-wide text-[#b9b5ae]">
              روز
            </span>
          </button>
        ))}
      </div>
      <div className="border-t border-[#2b3536] pt-4">
        <h3 className="mb-3 text-center text-sm font-semibold text-[#d6d3ce]">
          بازی‌های مکاتبه‌ای که منتظر حریف هستند
        </h3>
        <LobbyGameList
          games={games}
          isLoading={isLoading}
          isJoiningRoomId={isJoiningRoomId}
          cancellingRoomId={cancellingRoomId}
          onJoin={onJoin}
          onCancel={onCancel}
          emptyMessage="بازی مکاتبه‌ای وجود ندارد"
          testIdPrefix="correspondence-game"
        />
      </div>
    </div>
  );
}

async function parseJsonSafe(response: Response): Promise<ApiResponse> {
  try {
    return (await response.json()) as ApiResponse;
  } catch {
    return {};
  }
}

/**
 * Whether the profile backend can take writes right now.
 *
 * Asked at mount and asked again at submit when the first answer has not landed
 * (or landed on a transient failure). The form used to be refused for the whole
 * page lifetime if that one mount-time request lost a race: a reader who typed
 * and submitted ahead of it was told storage was unavailable while the server
 * was healthy, and the retry that would have worked was never offered.
 */
async function profileStorageIsReady(): Promise<boolean> {
  try {
    const response = await fetch("/api/profile?action=health");
    const payload = await parseJsonSafe(response);
    return response.ok && payload.status === "ok";
  } catch {
    return false;
  }
}

/**
 * The sentence after the actor's name.
 *
 * The store builds each notification message as `actor + rest` and also sends
 * the actor separately so the name can be a profile link. Dropping the prefix
 * here keeps the name from appearing twice now that it is rendered as a button.
 */
function notificationBody(notification: NotificationItem): string {
  const prefix = `${notification.actorUsername} `;
  return notification.message.startsWith(prefix)
    ? notification.message.slice(prefix.length)
    : notification.message;
}

/** How long a username-only account has to attach Gmail or a phone. */
const ACCOUNT_LINK_DEADLINE_MS = 14 * 24 * 60 * 60 * 1000;

function accountLinkDeadline(createdAt: number): string {
  return new Date(createdAt + ACCOUNT_LINK_DEADLINE_MS).toLocaleDateString("fa-IR");
}

function AccountLinkNotificationCard({
  notification,
  onOpen,
}: {
  notification: NotificationItem;
  onOpen: () => void;
}) {
  return (
    <div
      data-testid={`notification-item-${notification.id}`}
      className="w-full rounded-xl border border-amber-300/40 bg-amber-400/[0.07] px-3 py-2 text-right text-slate-100"
    >
      <p className="text-sm leading-6">{notification.message}</p>
      <p className="mt-1 text-xs text-slate-400">
        مهلت تکمیل حساب: تا {accountLinkDeadline(notification.createdAt)}
      </p>
      <button
        type="button"
        onClick={onOpen}
        data-testid={`notification-complete-${notification.id}`}
        className="mt-2 rounded-md border border-amber-300/50 bg-amber-400/10 px-2 py-1 text-xs font-semibold text-amber-200 transition hover:bg-amber-400/20"
      >
        تکمیل حساب
      </button>
    </div>
  );
}

function AccountLinkPrompt({
  onClose,
  onBound,
}: {
  onClose: () => void;
  onBound: (maskedPhone: string) => void;
}) {
  const [phoneOpen, setPhoneOpen] = useState(false);
  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-[#13131C]/70 px-4"
      data-testid="account-link-prompt"
    >
      <div className="w-full max-w-sm space-y-4 rounded-2xl border border-[#2b3536] bg-[#13131C] p-4 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-sm font-bold text-[#f0f0f0]">تکمیل حساب کاربری</h3>
          <button
            type="button"
            onClick={onClose}
            data-testid="account-link-dismiss"
            className="rounded-md border border-[#3c484a] px-2 py-1 text-xs text-[#e8e8e8] transition hover:bg-[#283233]"
          >
            بعداً
          </button>
        </div>
        <p className="text-xs leading-6 text-slate-300">
          حساب شما هنوز به Gmail یا شماره موبایل متصل نیست. با توجه به ارتقای
          سامانه ورود، لطفاً تا پایان مهلت اعلام‌شده یکی از آن‌ها را اضافه کنید؛
          در غیر این صورت دسترسی شما به این حساب محدود می‌شود.
        </p>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <a
            href="/api/auth/google/start?intent=link&next=%2F%3Ftab%3Dprofile"
            data-testid="account-link-google"
            className="flex min-h-[42px] items-center justify-center rounded-xl border border-[#3A3A3A] bg-[#2A2A2A] px-4 text-sm font-semibold text-slate-100 transition hover:bg-[#333333]"
          >
            افزودن Gmail
          </a>
          {phoneOpen ? (
            <div className="rounded-xl border border-[#2b3536] p-3">
              <PhoneAuthForm mode="bind" onBound={onBound} submitLabel="ارسال کد تایید" />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setPhoneOpen(true)}
              data-testid="account-link-phone"
              className="flex min-h-[42px] items-center justify-center rounded-xl border border-[#3A3A3A] bg-[#2A2A2A] px-4 text-sm font-semibold text-slate-100 transition hover:bg-[#333333]"
            >
              افزودن شماره موبایل
            </button>
          )}
        </div>
        <p className="text-[11px] leading-5 text-slate-500">
          با اتصال Gmail یا شماره موبایل، ورود به حساب امن‌تر می‌شود و امکان
          بازیابی حساب وجود خواهد داشت.
        </p>
      </div>
    </div>
  );
}

function formatNotificationTime(timestamp: number): string {
  const now = Date.now();
  const diffMs = Math.max(0, now - timestamp);
  const diffMinutes = Math.floor(diffMs / 60000);
  if (diffMinutes < 1) {
    return "همین الان";
  }
  if (diffMinutes < 60) {
    return `${diffMinutes} دقیقه پیش`;
  }
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) {
    return `${diffHours} ساعت پیش`;
  }
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) {
    return `${diffDays} روز پیش`;
  }
  return new Date(timestamp).toLocaleDateString("fa-IR");
}

function PlusIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4">
      <path d="M19 11H13V5h-2v6H5v2h6v6h2v-6h6z" fill="currentColor" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4">
      <path
        d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"
        fill="currentColor"
      />
    </svg>
  );
}

function CrossIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4">
      <path
        d="m19 6.4-1.4-1.4L12 10.6 6.4 5 5 6.4l5.6 5.6L5 17.6 6.4 19l5.6-5.6 5.6 5.6 1.4-1.4-5.6-5.6z"
        fill="currentColor"
      />
    </svg>
  );
}

function HomeContent({
  onStartOnline,
  onStartOnlineAtTimeControl,
  onOpenFriendPlay,
  onOpenFriends,
  onOpenBotOpponentPicker,
  onWarmBotModel,
  onStartPersonalGame,
  onOpenInviteModal,
  onRespondGameInvite,
  onBackToMenu,
  onSelectTimeControl,
  onStartLobbyGame,
  onJoinLobbyGame,
  homePanel,
  friendPresence,
  incomingGameInvites,
  isInviteActionLoading,
  timeControlOptions,
  isStartingOnline,
  isGuestMode,
  selectedTimeControlId,
  lastMobileTileKind,
  onSelectLastTileKind: setLastMobileTileKind,
  lobbyGames,
  isLobbyLoading,
  joiningLobbyRoomId,
  cancellingLobbyRoomId,
  onCancelLobbyGame,
  selectedCorrespondencePoolId,
  onSelectCorrespondencePool,
  onStartCorrespondenceGame,
  lobbyTab,
  onSelectLobbyTab,
  isCustomGameOpen,
  onToggleCustomGame,
}: {
  onStartOnline: () => void;
  onStartOnlineAtTimeControl: (optionId: string) => void;
  onOpenFriendPlay: () => void;
  onOpenFriends: () => void;
  onOpenBotOpponentPicker: () => void;
  onWarmBotModel: () => void;
  onStartPersonalGame: () => void;
  onOpenInviteModal: (targetUsername: string) => void;
  onRespondGameInvite: (
    invite: GameInviteItem,
    action: "accept" | "reject",
  ) => void;
  onBackToMenu: () => void;
  onSelectTimeControl: (optionId: string) => void;
  onStartLobbyGame: (minutes: number, increment: number) => void;
  onJoinLobbyGame: (roomId: string) => void;
  homePanel: HomePanel;
  friendPresence: FriendPresenceItem[];
  incomingGameInvites: GameInviteItem[];
  isInviteActionLoading: boolean;
  timeControlOptions: OnlineTimeControlOption[];
  isStartingOnline: boolean;
  isGuestMode: boolean;
  selectedTimeControlId: string;
  /** The home pool's two tile families share one "alive now" lit tile; read-only here. */
  lastMobileTileKind: "quick" | "daily";
  onSelectLastTileKind: (kind: "quick" | "daily") => void;
  lobbyGames: LobbyGame[];
  isLobbyLoading: boolean;
  joiningLobbyRoomId: string | null;
  cancellingLobbyRoomId: string | null;
  onCancelLobbyGame: (roomId: string) => void;
  /** The pool whose tile is lit. Local to this panel because a pool is only a choice
   *  until it is pressed, and pressing one creates the game. */
  selectedCorrespondencePoolId: string;
  onSelectCorrespondencePool: (optionId: string) => void;
  onStartCorrespondenceGame: (minutes: number) => void;
  lobbyTab: LobbyTab;
  onSelectLobbyTab: (tab: LobbyTab) => void;
  isCustomGameOpen: boolean;
  onToggleCustomGame: () => void;
}) {
  const [customMinutes, setCustomMinutes] = useState(5);
  const [customIncrement, setCustomIncrement] = useState(3);
  const [friendPlayTab, setFriendPlayTab] = useState<"online" | "offline">(
    "online",
  );

  /**
   * The tile whose start request is in the air, by its own id.
   *
   * The remembered selections (`selectedTimeControlId`, the correspondence pool)
   * answer "what did the player pick last" and are good for lighting a tile, but a
   * spinner has to answer "which tile did THIS click land on" — otherwise a click on
   * a Daily tile runs its spinner on whichever quick control the player happened to
   * settle on days ago. Set on the click, dropped the moment the start settles.
   */
  const [busyTileId, setBusyTileId] = useState<string | null>(null);
  useEffect(() => {
    if (!isStartingOnline && busyTileId !== null) {
      setBusyTileId(null);
    }
  }, [isStartingOnline, busyTileId]);

  /**
   * The height the quick tab's panel settles at, in pixels.
   *
   * The two tabs are different lengths of list inside one card, so without this the
   * card changes size every time the tab changes and everything below it on the page
   * jumps. The quick tab is the taller of the two by a long way, so its height is the
   * one worth holding: the card keeps that height whichever tab is showing, and the
   * lobby list simply ends in white space rather than the page lurching.
   *
   * Null until the quick tab has been on screen once, which is the only way there is
   * to know its height — and a reader who opens straight onto the lobby tab has not
   * moved between tabs yet, so there is nothing to have jumped.
   */
  const quickPanelRef = useRef<HTMLDivElement | null>(null);
  const [quickPanelHeight, setQuickPanelHeight] = useState<number | null>(null);

  const measureQuickPanel = useCallback(() => {
    const node = quickPanelRef.current;
    if (!node) return;
    // Read layout, not the box: a font that has not loaded yet, or a transition
    // mid-flight, both report a height nobody would ever see the panel settle at.
    const height = node.getBoundingClientRect().height;
    setQuickPanelHeight((current) =>
      current !== null && Math.abs(current - height) < 1 ? current : height,
    );
  }, []);

  // The quick panel is the only source of the number, so it is measured whenever it
  // can change: the custom panel opening or closing changes its height by a long way,
  // and switching to it is what puts it on screen to be measured at all.
  useEffect(() => {
    if (lobbyTab === "quick") {
      measureQuickPanel();
    }
  }, [lobbyTab, isCustomGameOpen, measureQuickPanel]);

  // The phone's copy of the same trick: its quick branch (pool box and the start
  // button under it) is held as a measured height, and the lobby and
  // correspondence branches are asked to be at least that tall, so no tab
  // change drags the page's whole lower half shorter and back. The measure only
  // lands while the branch is on screen — on a desktop the phone shell is
  // display:none and a hidden node reads zero, so zero is never recorded.
  const mobileQuickRef = useRef<HTMLDivElement | null>(null);
  const [mobileQuickHeight, setMobileQuickHeight] = useState<number | null>(
    null,
  );

  const measureMobileQuick = useCallback(() => {
    const node = mobileQuickRef.current;
    if (!node) return;
    const height = node.getBoundingClientRect().height;
    if (height < 1) return;
    setMobileQuickHeight((current) =>
      current !== null && Math.abs(current - height) < 1 ? current : height,
    );
  }, []);

  useEffect(() => {
    if (lobbyTab === "quick") {
      measureMobileQuick();
    }
  }, [lobbyTab, measureMobileQuick]);

  const handleSelectLobbyTab = (tab: LobbyTab) => {
    if (tab === lobbyTab) return;
    // Measured before the state change hides it, which is the only moment it is on
    // screen and therefore the only moment it can be read.
    measureQuickPanel();
    measureMobileQuick();
    onSelectLobbyTab(tab);
  };

  const handleStartLobbyGame = () => {
    onStartLobbyGame(customMinutes, customIncrement);
  };

  const handleJoinLobbyGame = (roomId: string) => {
    onJoinLobbyGame(roomId);
  };

  const handleCancelLobbyGame = (roomId: string) => {
    onCancelLobbyGame(roomId);
  };
  if (homePanel === "friend-play") {
    const visibleFriends = friendPresence.filter((friend) =>
      friendPlayTab === "online" ? friend.online : !friend.online,
    );

    const renderFriendList = () => {
      if (friendPresence.length === 0) {
        return (
          <div
            className="rounded-lg border border-[#3A3A3A] bg-[#1E1E1E] px-3 py-6 text-center"
            data-testid="friend-play-empty"
          >
            <p className="text-sm font-semibold text-slate-100">
              هنوز دوستی نداری
            </p>
            <p className="mt-1 text-xs leading-6 text-[#b3b3b3]">
              می‌خوای دوستت رو اضافه کنی؟
            </p>
            <button
              type="button"
              onClick={onOpenFriends}
              data-testid="friend-play-empty-cta"
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-[4px] bg-[#2F6A66] px-3 py-2.5 text-sm font-semibold text-[#E8E2D4] shadow-[inset_0_1px_0_rgba(232,226,212,0.18),inset_0_-2px_3px_-2px_rgba(0,0,0,0.45),0_1px_1px_rgba(20,44,42,0.75),0_8px_18px_-10px_rgba(0,0,0,0.6)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#3A7D78] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.12),inset_0_-1px_2px_-1px_rgba(0,0,0,0.4),0_1px_2px_rgba(20,44,42,0.5)]"
            >
              <UserPlus className="h-5 w-5 shrink-0" />
              افزودن دوست
            </button>
          </div>
        );
      }

      if (visibleFriends.length === 0) {
        return (
          <p
            className="rounded-lg border border-[#3A3A3A] bg-[#1E1E1E] px-3 py-3 text-xs text-slate-400"
            data-testid="friend-play-tab-empty"
          >
            {friendPlayTab === "online"
              ? "هیچ دوستی آنلاین نیست."
              : "هیچ دوستی آفلاین نیست."}
          </p>
        );
      }

      return (
        <div className="space-y-2" data-testid="friend-play-list">
          {visibleFriends.map((friend) => (
            <div
              key={friend.username}
              data-testid={`friend-play-row-${friend.username}`}
              className="flex items-center justify-between rounded-lg border border-[#3A3A3A] bg-[#2A2A2A] px-3 py-2"
            >
              <p className="text-sm font-semibold text-slate-100">
                {friend.username}
              </p>
              <div className="inline-flex items-center gap-2 text-xs">
                <span
                  data-testid={`friend-play-status-dot-${friend.username}`}
                  className={[
                    "h-2 w-2 rounded-full",
                    friend.online ? "bg-[#80B84B]" : "bg-[#4A5758]",
                  ].join(" ")}
                />
                <span
                  className={
                    friend.online ? "text-slate-400" : "text-slate-500"
                  }
                >
                  {friend.online ? "آنلاین" : "آفلاین"}
                </span>
                {friend.online ? (
                  <button
                    type="button"
                    onClick={() => onOpenInviteModal(friend.username)}
                    data-testid={`friend-play-start-${friend.username}`}
                    className="rounded-md bg-emerald-500 px-2.5 py-1 text-xs font-bold text-slate-950 transition hover:bg-emerald-400"
                  >
                    بازی
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      );
    };

    return (
      <section
        className="w-full space-y-5 rounded-none bg-gradient-to-b from-[#242424] to-[#1B1B1B] p-5 shadow-none"
        data-testid="friend-play-panel"
      >
        <div className="flex items-center justify-between gap-3 border-b border-[#3A3A3A] pb-3">
          <h2 className="text-base font-bold text-white">
            انتخاب دوست برای بازی
          </h2>
          <button
            type="button"
            onClick={onBackToMenu}
            data-testid="friend-play-back-btn"
            className="rounded-md border border-[#3A3A3A] bg-[#2A2A2A] px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-[#4A4A4A] hover:bg-[#333333] hover:text-white"
          >
            بازگشت
          </button>
        </div>
        <p className="text-xs text-slate-400">
          وضعیت آنلاین دوستانت را اینجا می‌بینی.
        </p>
        <div
          className="flex border-b border-[#3A3A3A]"
          role="tablist"
          aria-label="وضعیت دوستان"
        >
          {(
            [
              { id: "online", label: "آنلاین" },
              { id: "offline", label: "آفلاین" },
            ] as const
          ).map((entry) => {
            const selected = friendPlayTab === entry.id;
            return (
              <button
                key={entry.id}
                type="button"
                role="tab"
                id={`friend-play-tab-${entry.id}`}
                aria-selected={selected}
                aria-controls={`friend-play-panel-${entry.id}`}
                data-testid={`friend-play-tab-${entry.id}`}
                onClick={() => setFriendPlayTab(entry.id)}
                className={[
                  "-mb-px flex-1 border-b-2 whitespace-nowrap px-1 py-2 text-xs font-semibold transition sm:px-2 sm:text-sm",
                  selected
                    ? "border-sky-300 text-white"
                    : "border-transparent text-slate-400 hover:text-slate-200",
                ].join(" ")}
              >
                {entry.label}
              </button>
            );
          })}
        </div>
        {friendPlayTab === "online" ? (
          <div
            id="friend-play-panel-online"
            role="tabpanel"
            aria-labelledby="friend-play-tab-online"
            className="space-y-5"
          >
            <div className="space-y-2">
              <p className="text-xs text-slate-200">
                درخواست‌های بازی دریافتی
              </p>
              {incomingGameInvites.length === 0 ? (
                <p
                  className="rounded-lg border border-[#3A3A3A] bg-[#1E1E1E] px-3 py-3 text-xs text-slate-400"
                  data-testid="friend-play-invite-empty"
                >
                  فعلاً درخواست بازی جدیدی نداری.
                </p>
              ) : (
                <div className="space-y-2">
                  {incomingGameInvites.map((invite) => (
                    <div
                      key={invite.id}
                      className="space-y-2 rounded-lg border border-[#3A3A3A] bg-[#2A2A2A] px-3 py-2"
                      data-testid={`friend-play-invite-row-${invite.id}`}
                    >
                      <p className="text-xs text-slate-100">
                        <span className="font-semibold text-slate-200">
                          {invite.fromUsername}
                        </span>{" "}
                        شما را به بازی{" "}
                        <span className="font-semibold text-slate-200">
                          {invite.timeControlMinutes}+{invite.incrementSeconds}
                        </span>{" "}
                        دعوت کرده است.
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onRespondGameInvite(invite, "accept")}
                          disabled={isInviteActionLoading}
                          data-testid={`friend-play-invite-accept-${invite.id}`}
                          className="rounded-md bg-emerald-500 px-2.5 py-1 text-xs font-bold text-slate-950 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          قبول
                        </button>
                        <button
                          type="button"
                          onClick={() => onRespondGameInvite(invite, "reject")}
                          disabled={isInviteActionLoading}
                          data-testid={`friend-play-invite-reject-${invite.id}`}
                          className="rounded-md bg-rose-500 px-2.5 py-1 text-xs font-bold text-slate-950 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          رد
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            {renderFriendList()}
          </div>
        ) : (
          <div
            id="friend-play-panel-offline"
            role="tabpanel"
            aria-labelledby="friend-play-tab-offline"
            className="space-y-5"
          >
            {renderFriendList()}
          </div>
        )}
      </section>
    );
  }

  /**
   * The wide-screen lobby, laid out as one flat list of pools the way a lobby is: the
   * clock large, the category name small beneath it, and the whole tile the target.
   *
   * Two grids rather than one, because the pools are not all the same shape of choice.
   * The fast pools (Bullet and Blitz) are six tiles that belong in a row of three each,
   * and the Rapid pools below them are four tiles on a longer clock, so each gets a
   * wider column that spans the same width the three above add up to. One grid could
   * not give the two groups different column counts, and the Rapid tiles end up sitting
   * directly under the Bullet and Blitz columns they belong across from.
   */
  const fastOptions = timeControlOptions.filter(
    (option) => option.category !== "rapid",
  );
  const rapidOptions = timeControlOptions.filter(
    (option) => option.category === "rapid",
  );

  const renderPool = (option: OnlineTimeControlOption) => (
    <button
      key={option.id}
      type="button"
      onClick={() => {
        setBusyTileId(option.id);
        onSelectTimeControl(option.id);
        onStartOnlineAtTimeControl(option.id);
      }}
      disabled={isStartingOnline}
      data-testid={`online-time-option-${option.id}`}
      className={`flex flex-col items-center justify-center gap-1 rounded-2xl border px-4 py-6 transition disabled:cursor-not-allowed disabled:opacity-60 ${
        selectedTimeControlId === option.id
          ? "border-[#749bbf] bg-[rgba(116,155,191,0.22)] text-white shadow-[0_0_10px_rgba(116,155,191,0.25)]"
          : "border-[#4d5969] bg-[#36404c] text-[#f0f4f9] hover:border-[#5d6d7e] hover:bg-[#404c59]"
      }`}
    >
      {isStartingOnline && busyTileId === option.id ? (
        <StartingSpinner size="lg" />
      ) : (
        <>
          <span className="text-4xl font-bold leading-tight" dir="ltr">
            {option.incrementSeconds > 0
              ? `${option.displayTime}|${option.displayIncrement}`
              : `${option.displayTime} min`}
          </span>
          <span
            className="text-base font-medium uppercase tracking-wide text-[#b9b5ae]"
            dir="ltr"
          >
            {TIME_CONTROL_CATEGORY_LABELS[option.category]}
          </span>
        </>
      )}
    </button>
  );

  const renderPlayModeButtons = (testIdPrefix: string) => (
    <>
      <button
        type="button"
        onClick={onOpenFriendPlay}
        data-testid={`${testIdPrefix}friend-play-btn`}
        className="w-full rounded-xl border border-[#749bbf]/50 bg-[#749bbf]/10 px-4 py-3 text-base font-semibold text-[#E8E2D4] transition hover:bg-[#749bbf]/20"
      >
        بازی با دوست
      </button>
      <button
        type="button"
        onClick={onOpenBotOpponentPicker}
        onPointerEnter={onWarmBotModel}
        onFocus={onWarmBotModel}
        data-testid={`${testIdPrefix}offline-play-btn`}
        className="w-full rounded-xl border border-[#749bbf]/50 bg-[#749bbf]/10 px-4 py-3 text-base font-semibold text-[#E8E2D4] transition hover:bg-[#749bbf]/20"
      >
        بازی با ربات
      </button>
      <button
        type="button"
        onClick={onStartPersonalGame}
        data-testid={`${testIdPrefix}personal-play-btn`}
        className="w-full rounded-xl border border-[#749bbf]/50 bg-[#749bbf]/10 px-4 py-3 text-base font-semibold text-[#E8E2D4] transition hover:bg-[#749bbf]/20"
      >
        بازی شخصی
      </button>
    </>
  );

  const desktopLobby = (
    <section className="mx-auto w-full max-w-3xl rounded-none p-5 shadow-none">
      {/* Centered with a shoulder of air between the labels: tighter than the
          full-width thirds, looser than the packed pair, and clear of the box's
          own edges. */}
      <div
        className="mb-5 flex justify-center gap-10 border-b border-[#3A3A3A]"
        role="tablist"
      >
        {LOBBY_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={lobbyTab === tab.id}
            onClick={() => handleSelectLobbyTab(tab.id)}
            data-testid={`lobby-tab-${tab.id}`}
            className={`-mb-px border-b-2 px-2 py-2 text-sm font-semibold transition ${
              lobbyTab === tab.id
                ? "border-sky-300 text-white"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {lobbyTab === "quick" ? (
        <div ref={quickPanelRef}>
          <div className="space-y-3" data-testid="online-time-pools">
            <div className="grid grid-cols-3 gap-3">
              {fastOptions.map(renderPool)}
            </div>
            <div className="grid grid-cols-2 gap-3">
              {rapidOptions.map(renderPool)}
            </div>
            {/* Daily below the long-clock pools: on the desktop the day tiles take
                the same shape as the minute tiles above them — the span on top and
                the category label beneath — because a lobby reads pools, not
                settings. A click opens the game at once, the way the phone's Daily
                row does, and lights the same pool the correspondence tab shows. */}
            <div className="grid grid-cols-3 gap-3">
              {CORRESPONDENCE_TIME_OPTIONS.filter(
                (pool) => pool.days === 1 || pool.days === 3 || pool.days === 7,
              ).map((pool) => (
                <button
                  key={pool.id}
                  type="button"
                  onClick={() => {
                    setLastMobileTileKind("daily");
                    setBusyTileId(pool.id);
                    onSelectCorrespondencePool(pool.id);
                    onStartCorrespondenceGame(pool.days * MINUTES_PER_DAY);
                  }}
                  disabled={isStartingOnline}
                  data-testid={`daily-option-${pool.days}d`}
                  className={`flex flex-col items-center justify-center gap-1 rounded-2xl border px-4 py-6 transition disabled:cursor-not-allowed disabled:opacity-60 ${
                    lastMobileTileKind === "daily" &&
                    selectedCorrespondencePoolId === pool.id
                      ? "border-[#749bbf] bg-[rgba(116,155,191,0.22)] text-white shadow-[0_0_10px_rgba(116,155,191,0.25)]"
                      : "border-[#4d5969] bg-[#36404c] text-[#f0f4f9] hover:border-[#5d6d7e] hover:bg-[#404c59]"
                  }`}
                >
                  {isStartingOnline && busyTileId === pool.id ? (
                    <StartingSpinner size="lg" />
                  ) : (
                    <>
                      <span
                        className="text-4xl font-bold leading-tight"
                        dir="ltr"
                      >
                        {pool.days} {pool.days === 1 ? "day" : "days"}
                      </span>
                      <span
                        className="text-base font-medium uppercase tracking-wide text-[#b9b5ae]"
                        dir="ltr"
                      >
                        Daily
                      </span>
                    </>
                  )}
                </button>
              ))}
            </div>
            {/* The desktop's own Custom runs the phone's one fold: closed, the big
              card is the invitation; open, the form and a slim close button take its
              place inside the same animated fold, so the door and the room swap in
              one motion instead of the room appearing under a door that stays. */}
            {!isCustomGameOpen ? (
              <button
                type="button"
                onClick={onToggleCustomGame}
                aria-expanded={false}
                data-testid="online-custom-toggle"
                className="flex w-full flex-col items-center justify-center gap-1 rounded-2xl border border-[#4d5969] bg-[#36404c] px-4 py-6 text-[#f0f4f9] transition hover:border-[#5d6d7e] hover:bg-[#404c59]"
              >
                <span className="text-2xl font-bold leading-tight">Custom</span>
                <span className="text-sm font-medium uppercase tracking-wide text-[#b9b5ae]">
                  Custom minutes &amp; increment
                </span>
              </button>
            ) : null}
            <FoldPanel open={isCustomGameOpen}>
              <CustomGamePanel
                minutes={customMinutes}
                increment={customIncrement}
                onMinutesChange={setCustomMinutes}
                onIncrementChange={setCustomIncrement}
                onStart={handleStartLobbyGame}
                isStarting={isStartingOnline}
              />
              <button
                type="button"
                onClick={onToggleCustomGame}
                aria-expanded={isCustomGameOpen}
                data-testid="online-custom-toggle"
                className="mt-3 flex w-full flex-col items-center justify-center gap-1 rounded-2xl border border-[#4d5969] bg-[#36404c] px-4 py-3 text-[#f0f4f9] transition hover:border-[#5d6d7e] hover:bg-[#404c59]"
              >
                <span className="text-lg font-bold leading-tight">بستن</span>
                <span className="text-xs font-medium uppercase tracking-wide text-[#b9b5ae]">
                  Custom minutes &amp; increment
                </span>
              </button>
            </FoldPanel>
          </div>
        </div>
      ) : (
        /* Held open to the quick tab's height, so the card under the tablist does
             not resize when the tabs change. Only the list inside changes. */
        <div
          style={
            quickPanelHeight === null
              ? undefined
              : { minHeight: quickPanelHeight }
          }
        >
          <LobbyGameList
            games={lobbyGames}
            isLoading={isLobbyLoading}
            isJoiningRoomId={joiningLobbyRoomId}
            cancellingRoomId={cancellingLobbyRoomId}
            onJoin={handleJoinLobbyGame}
            onCancel={handleCancelLobbyGame}
            emptyMessage="هیچ بازی‌ای یافت نشد"
          />
        </div>
      )}
      <div className="mt-4 space-y-3">{renderPlayModeButtons("")}</div>
    </section>
  );

  return (
    /* Both layouts ship in the document and the breakpoint picks one. The choice used to
       be made in JavaScript after hydration, which meant the server's guess — the phone
       — was painted first and then thrown away, and the reader watched the page rebuild
       itself once. A media query answers the same question before the first pixel, so
       there is nothing left to swap. */
    <>
      <div className="hidden w-full bg-gradient-to-b from-[#242424] to-[#1B1B1B] lg:block">
        {desktopLobby}
      </div>
      {/* The phone shell is the second DOM child, so the column's `space-y-4`
          gives it a margin the hidden desktop shell above never shows. Cancel
          it: the lobby should sit as close to the page's top as the profile. */}
      <div className="!mt-0 lg:hidden">
        <section className="w-full space-y-4 rounded-none p-5 shadow-none">
          <div className="flex justify-center py-2">
            <img
              src="/icons/logo/logo.webp"
              alt="Logo"
              width={91}
              height={112}
              className="h-28 w-auto object-contain"
            />
          </div>
          {isGuestMode ? (
            <div className="rounded-xl border border-[#3A7D78]/40 bg-[#3A7D78]/10 px-3 py-3 text-center text-sm text-[#E8E2D4]">
              شما به عنوان مهمان وارد شده‌اید. فقط بازی آنلاین قابل اجراست.
            </div>
          ) : null}
          {/* The room's three ways to play, on the phone too: the same tablist the
              desktop card has, sharing its `lobbyTab` state — the phone used to
              offer only the quick pool and had no door to the lobby or
              correspondence at all. */}
          <div
            className="flex border-b border-[#3A3A3A]"
            role="tablist"
            aria-label="انتخاب نوع بازی"
          >
            {LOBBY_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={lobbyTab === tab.id}
                onClick={() => handleSelectLobbyTab(tab.id)}
                data-testid={`mobile-lobby-tab-${tab.id}`}
                className={`-mb-px flex-1 border-b-2 px-2 py-2 text-base font-semibold transition ${
                  lobbyTab === tab.id
                    ? "border-sky-300 text-white"
                    : "border-transparent text-slate-400 hover:text-slate-200"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div className="space-y-3">
            {lobbyTab === "quick" ? (
              /* The measured branch: held whole (pool box and the start button
                 under it), so the number the other tabs are stretched to covers
                 everything this one paints. */
              <div ref={mobileQuickRef} className="space-y-3">
                <div className="space-y-3 rounded-xl border border-[#2b3536] bg-[#2A2A2A] p-3">
                  {/* Category: Bullet */}
                  <div>
                    <p
                      className="mb-2 flex items-center gap-2 text-lg font-bold text-[#E8E2D4]"
                      dir="ltr"
                    >
                      <img
                        src="/icons/time-controls/bullet.webp"
                        alt="Bullet"
                        width={32}
                        height={32}
                        className="h-8 w-8"
                      />
                      <span>Bullet</span>
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {timeControlOptions
                        .filter((o) => o.category === "bullet")
                        .map((option) => (
                          <button
                            key={option.id}
                            type="button"
                            onClick={() => {
                              setLastMobileTileKind("quick");
                              setBusyTileId(option.id);
                              onSelectTimeControl(option.id);
                              onStartOnlineAtTimeControl(option.id);
                            }}
                            data-testid={`mobile-online-time-option-${option.id}`}
                            className={`flex items-center justify-center rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
                              lastMobileTileKind === "quick" &&
                              selectedTimeControlId === option.id
                                ? "border-[#749bbf] bg-[rgba(116,155,191,0.22)] text-white shadow-[0_0_10px_rgba(116,155,191,0.25)]"
                                : "border-[#4d5969] bg-[#36404c] text-[#f0f4f9] hover:border-[#5d6d7e] hover:bg-[#404c59]"
                            }`}
                          >
                            {isStartingOnline && busyTileId === option.id ? (
                              <StartingSpinner />
                            ) : option.incrementSeconds > 0 ? (
                              <span className="text-sm font-bold">
                                <span dir="ltr">
                                  {option.displayTime}|{option.displayIncrement}
                                </span>
                              </span>
                            ) : (
                              <span className="text-sm font-bold">
                                <span dir="ltr">{option.displayTime} min</span>
                              </span>
                            )}
                          </button>
                        ))}
                    </div>
                  </div>
                  {/* Category: Blitz */}
                  <div>
                    <p
                      className="mb-2 flex items-center gap-2 text-lg font-bold text-[#E8E2D4]"
                      dir="ltr"
                    >
                      <img
                        src="/icons/time-controls/blitz.webp"
                        alt="Blitz"
                        width={32}
                        height={32}
                        className="h-8 w-8"
                      />
                      <span>Blitz</span>
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {timeControlOptions
                        .filter((o) => o.category === "blitz")
                        .map((option) => (
                          <button
                            key={option.id}
                            type="button"
                            onClick={() => {
                              setLastMobileTileKind("quick");
                              setBusyTileId(option.id);
                              onSelectTimeControl(option.id);
                              onStartOnlineAtTimeControl(option.id);
                            }}
                            data-testid={`mobile-online-time-option-${option.id}`}
                            className={`flex items-center justify-center rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
                              lastMobileTileKind === "quick" &&
                              selectedTimeControlId === option.id
                                ? "border-[#749bbf] bg-[rgba(116,155,191,0.22)] text-white shadow-[0_0_10px_rgba(116,155,191,0.25)]"
                                : "border-[#4d5969] bg-[#36404c] text-[#f0f4f9] hover:border-[#5d6d7e] hover:bg-[#404c59]"
                            }`}
                          >
                            {isStartingOnline && busyTileId === option.id ? (
                              <StartingSpinner />
                            ) : option.incrementSeconds > 0 ? (
                              <span className="text-sm font-bold">
                                <span dir="ltr">
                                  {option.displayTime}|{option.displayIncrement}
                                </span>
                              </span>
                            ) : (
                              <span className="text-sm font-bold">
                                <span dir="ltr">{option.displayTime} min</span>
                              </span>
                            )}
                          </button>
                        ))}
                    </div>
                  </div>
                  {/* Category: Rapid */}
                  <div>
                    <p
                      className="mb-2 flex items-center gap-2 text-lg font-bold text-[#E8E2D4]"
                      dir="ltr"
                    >
                      <img
                        src="/icons/time-controls/rapid.webp"
                        alt="Rapid"
                        width={32}
                        height={32}
                        className="h-8 w-8"
                      />
                      <span>Rapid</span>
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      {timeControlOptions
                        .filter((o) => o.category === "rapid")
                        .map((option) => (
                          <button
                            key={option.id}
                            type="button"
                            onClick={() => {
                              setLastMobileTileKind("quick");
                              setBusyTileId(option.id);
                              onSelectTimeControl(option.id);
                              onStartOnlineAtTimeControl(option.id);
                            }}
                            data-testid={`mobile-online-time-option-${option.id}`}
                            className={`flex items-center justify-center rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
                              lastMobileTileKind === "quick" &&
                              selectedTimeControlId === option.id
                                ? "border-[#749bbf] bg-[rgba(116,155,191,0.22)] text-white shadow-[0_0_10px_rgba(116,155,191,0.25)]"
                                : "border-[#4d5969] bg-[#36404c] text-[#f0f4f9] hover:border-[#5d6d7e] hover:bg-[#404c59]"
                            }`}
                          >
                            {isStartingOnline && busyTileId === option.id ? (
                              <StartingSpinner />
                            ) : option.incrementSeconds > 0 ? (
                              <span className="text-sm font-bold">
                                <span dir="ltr">
                                  {option.displayTime}|{option.displayIncrement}
                                </span>
                              </span>
                            ) : (
                              <span className="text-sm font-bold">
                                <span dir="ltr">{option.displayTime} min</span>
                              </span>
                            )}
                          </button>
                        ))}
                    </div>
                  </div>
                  {/* Category: Daily — chess.com's daily games are its correspondence
                  clock: the time is per move, not for the whole game, so picking a
                  tile opens the game with that many days on it — the same start
                  the correspondence tab's days row makes. The info mark rides
                  beside the label, as it does on the page they copied. */}
                  <div>
                    <p
                      className="mb-2 flex items-center gap-2 text-lg font-bold text-[#E8E2D4]"
                      dir="ltr"
                    >
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 24 24"
                        xmlns="http://www.w3.org/2000/svg"
                        className="h-7 w-7 shrink-0 text-amber-400"
                      >
                        <path
                          fill="currentColor"
                          d="m.93 11.63c3.3-1.33 3.77-2.83 1.77-5.77l-.93-1.33 1.63.5c3.4 1 4.6.1 4.63-3.43l.03-1.6 1 1.27c2.17 2.8 3.7 2.8 5.87 0l1-1.27.03 1.6c.03 3.53 1.23 4.43 4.63 3.43l1.63-.5-.93 1.33c-2 2.93-1.53 4.43 1.77 5.77l.93.37-.93.37c-3.3 1.33-3.77 2.83-1.77 5.77l.93 1.33-1.63-.5c-3.4-1-4.6-.1-4.63 3.43l-.03 1.6-1-1.27c-2.17-2.8-3.7-2.8-5.87 0l-1 1.27-.03-1.6c-.03-3.53-1.23-4.43-4.63-3.43l-1.63.5.93-1.33c2-2.93 1.53-4.43-1.77-5.77l-.93-.37zm5.07.37c0 3.19 2.86 6 6 6 3.18 0 6-2.82 6-6 0-3.14-2.81-6-6-6-3.15 0-6 2.85-6 6zm2 0c0-2.32 1.68-4 4-4 2.35 0 4 1.68 4 4 0 2.35-1.65 4-4 4-2.32 0-4-1.65-4-4zm0 0"
                        ></path>
                      </svg>
                      <span>Daily</span>
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {CORRESPONDENCE_TIME_OPTIONS.filter(
                        (d) => d.days === 1 || d.days === 3 || d.days === 7,
                      ).map((option) => (
                        <button
                          key={option.id}
                          type="button"
                          onClick={() => {
                            setLastMobileTileKind("daily");
                            setBusyTileId(option.id);
                            onSelectCorrespondencePool(option.id);
                            onStartCorrespondenceGame(
                              option.days * MINUTES_PER_DAY,
                            );
                          }}
                          disabled={isStartingOnline}
                          data-testid={`mobile-daily-option-${option.days}d`}
                          className={`flex items-center justify-center rounded-lg border px-2.5 py-2 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-60 ${
                            lastMobileTileKind === "daily" &&
                            selectedCorrespondencePoolId === option.id
                              ? "border-[#749bbf] bg-[rgba(116,155,191,0.22)] text-white shadow-[0_0_10px_rgba(116,155,191,0.25)]"
                              : "border-[#4d5969] bg-[#36404c] text-[#f0f4f9] hover:border-[#5d6d7e] hover:bg-[#404c59]"
                          }`}
                        >
                          {isStartingOnline && busyTileId === option.id ? (
                            <StartingSpinner />
                          ) : (
                            <span className="text-sm font-bold">
                              <span dir="ltr">
                                {option.days}{" "}
                                {option.days === 1 ? "day" : "days"}
                              </span>
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                  {/* بیشتر — the phone's Custom: closed, the row is the invitation; open,
                  the sliders and the build button take its place and the same control
                  sits under the build button as «بستن». One control, two names, two
                  positions — the phone keeps the form and the door to it from stacking
                  a header over the thing it opened. */}
                  {/* بیشتر — the phone's Custom: closed, the row is the invitation; open,
                  the sliders and the build button take its place with the same control
                  beneath the build button as «بستن». One folding form carries both
                  states, so the open and the close ride the same animation. */}
                  <FoldPanel open={isCustomGameOpen}>
                    <CustomGamePanel
                      minutes={customMinutes}
                      increment={customIncrement}
                      onMinutesChange={setCustomMinutes}
                      onIncrementChange={setCustomIncrement}
                      onStart={handleStartLobbyGame}
                      isStarting={isStartingOnline}
                      testIdPrefix="mobile-"
                      showPresets={false}
                      boxed={false}
                    />
                    <button
                      type="button"
                      onClick={onToggleCustomGame}
                      aria-expanded={isCustomGameOpen}
                      data-testid="mobile-custom-toggle"
                      className="mt-3 flex w-full items-center justify-center rounded-lg border border-[#4d5969] bg-[#36404c] px-2.5 py-2 text-xs font-semibold text-[#f0f4f9] transition hover:border-[#5d6d7e] hover:bg-[#404c59]"
                    >
                      بستن
                    </button>
                  </FoldPanel>
                  {!isCustomGameOpen ? (
                    <button
                      type="button"
                      onClick={onToggleCustomGame}
                      aria-expanded={isCustomGameOpen}
                      data-testid="mobile-custom-toggle"
                      className="flex w-full items-center justify-center rounded-lg border border-[#4d5969] bg-[#36404c] px-2.5 py-2 text-xs font-semibold text-[#f0f4f9] transition hover:border-[#5d6d7e] hover:bg-[#404c59]"
                    >
                      بیشتر
                    </button>
                  ) : null}
                </div>
              </div>
            ) : (
              /* The door the phone never had: the lobby list and the correspondence
                 panel live here, under the same tabs the desktop card carries, so
                 switching tabs leaves the quick pool but keeps the page's other
                 ways to play within reach below. Stretched to at least the quick
                 branch's last-measured height — on the box itself, not a wrapper
                 around it, since a wrapper that grew while its border stayed
                 message-sized left the matched height standing outside the frame
                 as bare page. */
              <div
                className="space-y-3 rounded-xl border border-[#2b3536] bg-[#2A2A2A] p-3"
                style={
                  mobileQuickHeight === null
                    ? undefined
                    : { minHeight: mobileQuickHeight }
                }
              >
                <LobbyGameList
                  games={lobbyGames}
                  isLoading={isLobbyLoading}
                  isJoiningRoomId={joiningLobbyRoomId}
                  cancellingRoomId={cancellingLobbyRoomId}
                  onJoin={handleJoinLobbyGame}
                  onCancel={handleCancelLobbyGame}
                  emptyMessage="هیچ بازی‌ای یافت نشد"
                />
              </div>
            )}
            {renderPlayModeButtons("mobile-")}
          </div>
        </section>
      </div>
    </>
  );
}

interface ProfileContentProps {
  isAuthenticated: boolean;
  mode: ProfileMode;
  onModeChange: (mode: ProfileMode) => void;
  profileName: string;
  draftName: string;
  password: string;
  confirmPassword: string;
  onDraftNameChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onConfirmPasswordChange: (value: string) => void;
  /** The register-only live check of the draft name, and the renames it can offer. */
  usernameCheckStatus: UsernameCheckStatus;
  usernameSuggestions: string[];
  onPickSuggestion: (name: string) => void;
  onSubmit: () => void;
  isSubmitting: boolean;
  currentPassword: string;
  onCurrentPasswordChange: (value: string) => void;
  newPassword: string;
  onNewPasswordChange: (value: string) => void;
  confirmNewPassword: string;
  onConfirmNewPasswordChange: (value: string) => void;
  hasPassword: boolean;
  onChangePassword: () => void;
  onSetPassword: () => void;
  friends: string[];
  incomingRequests: string[];
  outgoingRequests: string[];
  incomingRequestCount: number;
  friendSearchQuery: string;
  onFriendSearchQueryChange: (value: string) => void;
  onFriendSearchSubmit: () => void;
  friendSearchResults: Array<{ username: string; relation: FriendRelation }>;
  onSendFriendRequest: (targetUsername: string) => void;
  onRespondFriendRequest: (
    fromUsername: string,
    action: "accept" | "reject",
  ) => void;
  onCancelOutgoingRequest: (toUsername: string) => void;
  onRemoveFriend: (friendUsername: string) => void;
  activePanel: ProfilePanel;
  onPanelChange: (panel: ProfilePanel) => void;
  notifications: NotificationItem[];
  notificationUnreadCount: number;
  onMarkNotificationsRead: (notificationIds?: string[]) => void;
  onLogout: () => void;
  onPlayAsGuest: () => void;
  /** Leaves the profile for the play section without a page load. */
  onGoToPlay: () => void;
  isStartingOnline: boolean;
  friendsLoading: boolean;
  /** When the signed-in account joined, epoch ms; null while it is not known. */
  joinedAt: number | null;
  /** The per-category Elo cards under the identity row; empty while not fetched. */
  ratingCategories: RatingCategoryStat[];
  /** How many times other users have viewed this profile, as the store says. */
  viewsCount: number;
  /**
   * Opens another account's profile page, browser history included. The visit
   * that used to be a modal over the reader's own profile is now a route of its
   * own, so the reader can arrive with a link and leave with the back button.
   */
  onOpenUserProfile: (username: string) => void;
  /** The store accepted a rename; the session continues under the new name. */
  onUsernameChanged: (newName: string) => void;
  /** Upload counter that busts the avatar URL after a new picture lands. */
  avatarVersion: number;
  /** The upload route accepted a new picture; faces everywhere re-read it. */
  onAvatarUploaded: (version: number) => void;
  /** This account's own stance on who may see it online, as the store holds it. */
  presenceVisibility: "everyone" | "friends" | "nobody";
  /** Writes the presence stance and echoes the stored value back. */
  onPresenceVisibilityChange: (
    visibility: "everyone" | "friends" | "nobody",
  ) => void;
  /** This account's own stance on who may read its game history. */
  gameHistoryVisibility: "everyone" | "friends" | "nobody";
  /** Writes the game-history stance and echoes the stored value back. */
  onGameHistoryVisibilityChange: (
    visibility: "everyone" | "friends" | "nobody",
  ) => void;
  /** True when a reCAPTCHA site key is configured for this build. */
  recaptchaEnabled: boolean;
  /** A verified phone finished sign-in or signup. */
  onPhoneAuthenticated: (username: string, created: boolean) => void;
  /** The signed-in account's verified phone, masked; null when it has none. */
  maskedPhone: string | null;
  /** A phone was attached to the signed-in account. */
  onPhoneBound: (maskedPhone: string) => void;
  /** Opens the account-completion prompt (attach Gmail or a phone). */
  onOpenAccountLink: () => void;
}

function KeyIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5">
      <path
        d="M14 3a7 7 0 0 0-6.71 8.78L2 17.07V22h4.93l1-1v-2h2v-2h2l1.22-1.22A7 7 0 1 0 14 3Zm2.5 5.5a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Z"
        fill="currentColor"
      />
    </svg>
  );
}

/**
 * The management view the profile pencil lands on: the account's two changeables
 * — its name, then its password — stacked in the order a player cares about.
 * The name is checked live against the same service the registration box asks,
 * and a taken name comes back with the alternatives the server proposed. Once
 * the store accepts a rename, the account simply continues under the new name.
 */
function AccountManagementPanel({
  profileName,
  onPanelChange,
  onUsernameChanged,
  avatarVersion,
  onAvatarUploaded,
  presenceVisibility,
  onPresenceVisibilityChange,
  gameHistoryVisibility,
  onGameHistoryVisibilityChange,
  currentPassword,
  onCurrentPasswordChange,
  newPassword,
  onNewPasswordChange,
  confirmNewPassword,
  onConfirmNewPasswordChange,
  hasPassword,
  onChangePassword,
  onSetPassword,
  maskedPhone,
  onPhoneBound,
  isSubmitting,
}: {
  profileName: string;
  onPanelChange: (panel: ProfilePanel) => void;
  onUsernameChanged: (newName: string) => void;
  avatarVersion: number;
  onAvatarUploaded: (version: number) => void;
  presenceVisibility: "everyone" | "friends" | "nobody";
  onPresenceVisibilityChange: (
    visibility: "everyone" | "friends" | "nobody",
  ) => void;
  gameHistoryVisibility: "everyone" | "friends" | "nobody";
  onGameHistoryVisibilityChange: (
    visibility: "everyone" | "friends" | "nobody",
  ) => void;
  currentPassword: string;
  onCurrentPasswordChange: (value: string) => void;
  newPassword: string;
  onNewPasswordChange: (value: string) => void;
  confirmNewPassword: string;
  onConfirmNewPasswordChange: (value: string) => void;
  hasPassword: boolean;
  onChangePassword: () => void;
  onSetPassword: () => void;
  maskedPhone: string | null;
  onPhoneBound: (maskedPhone: string) => void;
  isSubmitting: boolean;
}) {
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState<UsernameCheckStatus>("idle");
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  /** One section open at a time, accordion-style: opening one closes the other. */
  const [openSection, setOpenSection] = useState<
    "name" | "password" | "phone" | "avatar" | "presence" | "history" | null
  >(
    null,
  );
  const toggleSection = (
    section: "name" | "password" | "phone" | "avatar" | "presence" | "history",
  ) => setOpenSection((current) => (current === section ? null : section));
  /** The picked file and the square preview a resizer has already drawn from it. */
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [pickedAvatar, setPickedAvatar] = useState<File | null>(null);
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState<string | null>(null);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);

  // The preview's object URL is a browser-owned resource: whenever it is
  // replaced or the panel unmounts, the old one is returned or it leaks.
  useEffect(() => {
    return () => {
      if (avatarPreviewUrl) {
        URL.revokeObjectURL(avatarPreviewUrl);
      }
    };
  }, [avatarPreviewUrl]);

  // Same availability question the registration box asks, same 450ms pause so
  // the typer is not paying for their every keystroke.
  useEffect(() => {
    const name = draft.trim().toLowerCase();
    const current = profileName.trim().toLowerCase();
    if (name.length < 3 || name === current) {
      setStatus("idle");
      setSuggestions([]);
      return;
    }
    setStatus("checking");
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const response = await fetch(
            `/api/profile?action=checkUsername&username=${encodeURIComponent(name)}`,
          );
          const payload = await parseJsonSafe(response);
          if (!response.ok) {
            setStatus("idle");
            return;
          }
          setStatus(payload.available ? "available" : "taken");
          setSuggestions(Array.isArray(payload.suggestions) ? payload.suggestions : []);
        } catch {
          setStatus("idle");
        }
      })();
    }, 450);
    return () => clearTimeout(timer);
  }, [draft, profileName]);

  const isNameAvailable = status === "available";
  const isNameSame = draft.trim().toLowerCase() === profileName.trim().toLowerCase();

  const submitRename = async () => {
    if (!isNameAvailable || isSaving) return;
    setIsSaving(true);
    try {
      const response = await fetch("/api/profile?action=update-username", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentUsername: profileName.trim(),
          newUsername: draft.trim(),
        }),
      });
      const payload = await parseJsonSafe(response);
      if (!response.ok || !payload.user?.username) {
        showAppToast(payload.error?.message ?? "تغییر نام کاربری انجام نشد.");
        return;
      }
      onUsernameChanged(payload.user.username);
    } catch {
      showAppToast("خطا در تغییر نام کاربری.");
    } finally {
      setIsSaving(false);
    }
  };

  const handlePickAvatar = (file: File | null) => {
    if (!file) {
      setPickedAvatar(null);
      setAvatarPreviewUrl(null);
      return;
    }
    if (!file.type.startsWith("image/")) {
      showAppToast("فقط فایل تصویری قابل پذیرش است.");
      return;
    }
    // The original print may be tens of megabytes; the browser check stops
    // anything the resizer would take noticeably long to decode.
    if (file.size > 10 * 1024 * 1024) {
      showAppToast("حجم فایل نباید از ۱۰ مگابایت بیشتر باشد.");
      return;
    }
    if (avatarPreviewUrl) {
      URL.revokeObjectURL(avatarPreviewUrl);
    }
    setPickedAvatar(file);
    setAvatarPreviewUrl(URL.createObjectURL(file));
  };

  /**
   * The upload itself carries a resized copy, never the original print: the
   * picked file is drawn onto an offscreen canvas, center-cropped square and
   * scaled to 512px — the size the face is ever displayed at, with two clarities
   * of retina to spare — and re-encoded as WebP, falling back to JPEG where
   * the browser declines to write WebP. A resized, re-encoded payload is also
   * the first hygiene step server-side: what arrives is a plain raster, nothing
   * that could smuggle metadata or an exotic container.
   */
  const buildAvatarPayload = async (file: File): Promise<Blob> => {
    const bitmap = await createImageBitmap(file);
    const side = 512;
    const canvas = document.createElement("canvas");
    canvas.width = side;
    canvas.height = side;
    const context = canvas.getContext("2d");
    if (!context) {
      bitmap.close();
      throw new Error("canvas");
    }
    const cropSide = Math.min(bitmap.width, bitmap.height);
    context.drawImage(
      bitmap,
      (bitmap.width - cropSide) / 2,
      (bitmap.height - cropSide) / 2,
      cropSide,
      cropSide,
      0,
      0,
      side,
      side,
    );
    bitmap.close();
    const encode = (quality: number) =>
      new Promise<Blob | null>((resolve) => {
        canvas.toBlob((blob) => resolve(blob), "image/webp", quality);
      });
    let blob = await encode(0.85);
    if (!blob) {
      blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((inner) => resolve(inner), "image/jpeg", 0.85);
      });
    }
    if (!blob) {
      throw new Error("encode");
    }
    // A noisy photo can still clear the server ceiling at 0.85; one quieter
    // step is enough because the ceiling itself is generous for a 512px face.
    if (blob.size > 400 * 1024) {
      const quieter =
        (await encode(0.6)) ??
        (await new Promise<Blob | null>((resolve) => {
          canvas.toBlob((inner) => resolve(inner), "image/jpeg", 0.6);
        }));
      if (quieter && quieter.size < blob.size) {
        blob = quieter;
      }
    }
    return blob;
  };

  const submitAvatar = async () => {
    if (!pickedAvatar || isUploadingAvatar) return;
    setIsUploadingAvatar(true);
    try {
      const payload = await buildAvatarPayload(pickedAvatar);
      const form = new FormData();
      form.append("username", profileName.trim());
      form.append("file", payload, "avatar");
      const response = await fetch("/api/profile/avatar", { method: "POST", body: form });
      const result = await parseJsonSafe(response);
      if (!response.ok || !result.ok) {
        showAppToast(result.error?.message ?? "بارگذاری تصویر انجام نشد.");
        return;
      }
      handlePickAvatar(null);
      if (avatarInputRef.current) {
        avatarInputRef.current.value = "";
      }
      onAvatarUploaded(result.version ?? Date.now());
      showAppToast("تصویر پروفایل به‌روزرسانی شد.");
    } catch {
      showAppToast("خواندن یا بارگذاری تصویر انجام نشد.");
    } finally {
      setIsUploadingAvatar(false);
    }
  };

  return (
    <section className="w-full space-y-3 rounded-xl bg-gradient-to-b from-[#242424] to-[#1B1B1B] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.02)]">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-semibold text-slate-200">مدیریت حساب کاربری</p>
        <button
          type="button"
          onClick={() => onPanelChange("overview")}
          data-testid="profile-account-back"
          className="rounded-lg border border-[#3A3A3A] bg-[#1E1E1E] px-3 py-1.5 text-xs font-semibold text-[#f0f0f0] transition hover:border-[#4d4d4d] hover:bg-[#333333]"
        >
          بازگشت
        </button>
      </div>

      {/* The rename section sits closed like the password one: a row that opens
          its form on the spot. Opening either section closes the other. */}
      <button
        type="button"
        onClick={() => toggleSection("name")}
        aria-expanded={openSection === "name"}
        data-testid="profile-account-rename"
        className="flex w-full items-center gap-3 rounded-xl border border-[#3A3A3A] bg-[#1E1E1E] px-3 py-3 text-right text-[#f0f0f0] transition hover:border-[#CBD5E1] hover:bg-[#262626]"
      >
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#2A2A2A] text-slate-300">
          <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5">
            <g fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="8" r="4" />
              <path d="M20 21a8 8 0 0 0-16 0" />
            </g>
          </svg>
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">
          تغییر نام کاربری
        </span>
      </button>

      {openSection === "name" ? (
      <div
        className="space-y-3 rounded-xl border border-[#3A3A3A] bg-[#1E1E1E] p-3"
        data-testid="profile-account-rename-form"
      >
        <p className="text-xs text-slate-400">نام کاربری فعلی</p>
        <p className="text-lg font-bold text-slate-100" dir="ltr">
          {profileName}
        </p>
        <input
          dir="ltr"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          data-testid="profile-account-new-username-input"
          maxLength={USERNAME_MAX_LENGTH}
          className="w-full rounded-lg border border-[#3A3A3A] bg-[#2A2A2A] px-3 py-2 text-right text-sm text-slate-100 outline-none transition placeholder:text-right focus:border-[#CBD5E1]"
          placeholder="نام کاربری جدید"
        />
        {status !== "idle" && !isNameSame ? (
          <div className="space-y-2" data-testid="profile-account-username-status">
            {status === "checking" ? (
              <p className="text-xs text-slate-400">در حال بررسی آزاد بودن نام…</p>
            ) : status === "available" ? (
              <p className="text-xs text-emerald-300">این نام کاربری آزاد است.</p>
            ) : (
              <div className="space-y-2">
                <p className="text-xs text-rose-300">
                  این نام کاربری قبلاً ثبت شده است. یکی از این‌ها را انتخاب کنید:
                </p>
                <div className="flex flex-wrap gap-2">
                  {suggestions.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => {
                        setDraft(suggestion);
                        setStatus("checking");
                        setSuggestions([]);
                      }}
                      data-testid={`profile-account-suggestion-${suggestion}`}
                      dir="ltr"
                      className="rounded-full border border-emerald-300/50 bg-emerald-400/10 px-3 py-1 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-400/20"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : null}
        <button
          type="button"
          onClick={() => void submitRename()}
          disabled={!isNameAvailable || isSaving}
          data-testid="profile-account-rename-submit"
          className="flex w-full items-center justify-center gap-2 rounded-[4px] bg-[#2F6A66] px-3 py-2.5 text-sm font-semibold text-[#E8E2D4] shadow-[inset_0_1px_0_rgba(232,226,212,0.18),inset_0_-2px_3px_-2px_rgba(0,0,0,0.45),0_1px_1px_rgba(20,44,42,0.75),0_8px_18px_-10px_rgba(0,0,0,0.6)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#3A7D78] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.12),inset_0_-1px_2px_-1px_rgba(0,0,0,0.4),0_1px_2px_rgba(20,44,42,0.5)] disabled:cursor-not-allowed"
        >
          {isSaving ? "در حال تغییر…" : "ثبت نام کاربری جدید"}
        </button>
      </div>
      ) : null}

      {/* The face section sits between the name and the password, following the
          order the reader cares about: who I look like, then what I am called,
          then what keeps the account mine. */}
      <button
        type="button"
        onClick={() => toggleSection("avatar")}
        aria-expanded={openSection === "avatar"}
        data-testid="profile-account-avatar"
        className="flex w-full items-center gap-3 rounded-xl border border-[#3A3A3A] bg-[#1E1E1E] px-3 py-3 text-right text-[#f0f0f0] transition hover:border-[#CBD5E1] hover:bg-[#262626]"
      >
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#2A2A2A] text-slate-300">
          <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5">
            <g fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="13" r="3.2" />
              <path d="M4 8V6.5A2.5 2.5 0 0 1 6.5 4H8M16 4h1.5A2.5 2.5 0 0 1 20 6.5V8M20 18v1.5a2.5 2.5 0 0 1-2.5 2.5H16M8 22H6.5A2.5 2.5 0 0 1 4 19.5V18" />
              <path d="M4 8.5h16v9H4z" opacity="0" />
              <rect x="4" y="8.5" width="16" height="9" rx="1.2" />
            </g>
          </svg>
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">
          تصویر پروفایل
        </span>
      </button>

      {openSection === "avatar" ? (
      <div
        className="space-y-3 rounded-xl border border-[#3A3A3A] bg-[#1E1E1E] p-3"
        data-testid="profile-account-avatar-form"
      >
        <div className="flex items-center gap-3">
          {/* The preview is what lands on the account: the square re-encode the
              upload carries, drawn from the picked file the moment it is chosen. */}
          <span className="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-lg border border-[#3A3A3A] bg-[#2A2A2A]">
            {avatarPreviewUrl ? (
              <img
                src={avatarPreviewUrl}
                alt=""
                className="h-full w-full object-cover"
                data-testid="profile-account-avatar-preview"
              />
            ) : (
              <ProfileAvatar name={profileName} size={56} version={avatarVersion} />
            )}
          </span>
          <div className="min-w-0 flex-1 space-y-1 text-xs text-slate-400">
            <p>فقط WebP، JPEG یا PNG؛ تا ۱۰ مگابایت.</p>
            <p>تصویر به‌صورت خودکار مربع و ۵۱۲×۵۱۲ می‌شود.</p>
            <p>تصاویر نامناسب به‌صورت خودکار رد می‌شوند.</p>
          </div>
        </div>
        <input
          ref={avatarInputRef}
          type="file"
          accept="image/webp,image/jpeg,image/png,image/*"
          onChange={(event) => handlePickAvatar(event.target.files?.[0] ?? null)}
          data-testid="profile-account-avatar-input"
          className="w-full cursor-pointer rounded-lg border border-[#3A3A3A] bg-[#2A2A2A] px-3 py-2 text-xs text-slate-300 file:me-3 file:rounded-md file:border-0 file:bg-[#1E1E1E] file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-[#f0f0f0]"
        />
        <button
          type="button"
          onClick={() => void submitAvatar()}
          disabled={!pickedAvatar || isUploadingAvatar}
          data-testid="profile-account-avatar-submit"
          className="flex w-full items-center justify-center gap-2 rounded-[4px] bg-[#2F6A66] px-3 py-2.5 text-sm font-semibold text-[#E8E2D4] shadow-[inset_0_1px_0_rgba(232,226,212,0.18),inset_0_-2px_3px_-2px_rgba(0,0,0,0.45),0_1px_1px_rgba(20,44,42,0.75),0_8px_18px_-10px_rgba(0,0,0,0.6)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#3A7D78] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.12),inset_0_-1px_2px_-1px_rgba(0,0,0,0.4),0_1px_2px_rgba(20,44,42,0.5)] disabled:cursor-not-allowed"
        >
          {isUploadingAvatar ? "در حال بارگذاری…" : "بارگذاری تصویر"}
        </button>
      </div>
      ) : null}

      {/* Presence sits with the face and the password: three rows that shape how
          the same account is seen from the outside. The standard name for this
          switch is presence, not "online status" — the status is one reading of
          it and the setting stretches past that one reading. */}
      <button
        type="button"
        onClick={() => toggleSection("presence")}
        aria-expanded={openSection === "presence"}
        data-testid="profile-account-presence"
        className="flex w-full items-center gap-3 rounded-xl border border-[#3A3A3A] bg-[#1E1E1E] px-3 py-3 text-right text-[#f0f0f0] transition hover:border-[#CBD5E1] hover:bg-[#262626]"
      >
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#2A2A2A] text-slate-300">
          <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5">
            <g fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
              <circle cx="12" cy="12" r="3" />
            </g>
          </svg>
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">
          وضعیت حضور
        </span>
        <span className="shrink-0 text-xs text-slate-400">
          {presenceVisibility === "everyone"
            ? "همه"
            : presenceVisibility === "friends"
              ? "دوستان"
              : "هیچکس"}
        </span>
      </button>

      {openSection === "presence" ? (
      <div
        className="space-y-2 rounded-xl border border-[#3A3A3A] bg-[#1E1E1E] p-3"
        data-testid="profile-account-presence-form"
      >
        {(
          [
            { value: "everyone", title: "همه", hint: "همه می‌توانند ببینند که آنلاین هستی." },
            { value: "friends", title: "دوستان", hint: "فقط دوستانت می‌توانند ببینند آنلاین هستی." },
            { value: "nobody", title: "هیچکس", hint: "هیچ‌کس نبیند آنلاینم." },
          ] as const
        ).map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => onPresenceVisibilityChange(option.value)}
            aria-pressed={presenceVisibility === option.value}
            data-testid={`profile-account-presence-${option.value}`}
            className={`flex w-full items-start gap-3 rounded-lg border px-3 py-2.5 text-right transition ${
              presenceVisibility === option.value
                ? "border-sky-300 bg-sky-300/10"
                : "border-[#3A3A3A] bg-[#2A2A2A] hover:border-[#CBD5E1] hover:bg-[#262626]"
            }`}
          >
            <span
              className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full border ${
                presenceVisibility === option.value
                  ? "border-sky-300"
                  : "border-slate-500"
              }`}
            >
              {presenceVisibility === option.value ? (
                <span className="h-2 w-2 rounded-full bg-sky-300" />
              ) : null}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-slate-100">
                {option.title}
              </span>
              <span className="mt-0.5 block text-xs text-slate-400">
                {option.hint}
              </span>
            </span>
          </button>
        ))}
      </div>
      ) : null}

      {/* The games are a second, independent answer to "who may see this
          account": presence is about the dot, this is about the record. */}
      <button
        type="button"
        onClick={() => toggleSection("history")}
        aria-expanded={openSection === "history"}
        data-testid="profile-account-game-history"
        className="flex w-full items-center gap-3 rounded-xl border border-[#3A3A3A] bg-[#1E1E1E] px-3 py-3 text-right text-[#f0f0f0] transition hover:border-[#CBD5E1] hover:bg-[#262626]"
      >
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#2A2A2A] text-slate-300">
          <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5">
            <g fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 12a9 9 0 1 0 3-6.7" />
              <path d="M3 4v5h5" />
              <path d="M12 7v5l3 2" />
            </g>
          </svg>
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">
          تاریخچه بازی‌ها
        </span>
        <span className="shrink-0 text-xs text-slate-400">
          {gameHistoryVisibility === "everyone"
            ? "همه"
            : gameHistoryVisibility === "friends"
              ? "دوستان"
              : "هیچکس"}
        </span>
      </button>

      {openSection === "history" ? (
        <div
          className="space-y-2 rounded-xl border border-[#3A3A3A] bg-[#1E1E1E] p-3"
          data-testid="profile-account-game-history-form"
        >
          {(
            [
              { value: "everyone", title: "همه", hint: "همه می‌توانند بازی‌هایت را ببینند." },
              { value: "friends", title: "دوستان", hint: "فقط دوستانت می‌توانند بازی‌هایت را ببینند." },
              { value: "nobody", title: "هیچکس", hint: "هیچ‌کس بازی‌هایت را نبیند." },
            ] as const
          ).map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => onGameHistoryVisibilityChange(option.value)}
              aria-pressed={gameHistoryVisibility === option.value}
              data-testid={`profile-account-game-history-${option.value}`}
              className={`flex w-full items-start gap-3 rounded-lg border px-3 py-2.5 text-right transition ${
                gameHistoryVisibility === option.value
                  ? "border-sky-300 bg-sky-300/10"
                  : "border-[#3A3A3A] bg-[#2A2A2A] hover:border-[#CBD5E1] hover:bg-[#262626]"
              }`}
            >
              <span
                className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full border ${
                  gameHistoryVisibility === option.value
                    ? "border-sky-300"
                    : "border-slate-500"
                }`}
              >
                {gameHistoryVisibility === option.value ? (
                  <span className="h-2 w-2 rounded-full bg-sky-300" />
                ) : null}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-slate-100">
                  {option.title}
                </span>
                <span className="mt-0.5 block text-xs text-slate-400">
                  {option.hint}
                </span>
              </span>
            </button>
          ))}
        </div>
      ) : null}

      <button
        type="button"
        onClick={() => toggleSection("password")}
        aria-expanded={openSection === "password"}
        data-testid="profile-account-password"
        className="flex w-full items-center gap-3 rounded-xl border border-[#3A3A3A] bg-[#1E1E1E] px-3 py-3 text-right text-[#f0f0f0] transition hover:border-[#CBD5E1] hover:bg-[#262626]"
      >
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#2A2A2A] text-slate-300">
          <KeyIcon />
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">
          {hasPassword ? "تغییر رمز عبور" : "ثبت رمز عبور"}
        </span>
      </button>

      {/* The form opens on the spot, inside the management view — no panel swap:
          the password fields and their submit under the row that asked for them.
          An account with a password gets the current-password field first; one
          created by Google has no password to confirm, so it starts with the new
          password and the row says "set" rather than "change". Every password
          field is marked dir="ltr": a password on a Persian page otherwise
          inherits the page's direction, which reverses the order the characters
          are read in and puts the caret at the wrong end of what has been typed.
          The words around a field are Persian and stay as they are; only the
          characters being typed are Latin. */}
      {openSection === "password" ? (
        <div
          className="space-y-3 rounded-xl border border-[#3A3A3A] bg-[#1E1E1E] p-3"
          data-testid="profile-account-password-form"
        >
          {hasPassword ? (
            <label className="block space-y-2">
              <span className="text-xs text-slate-400">رمز عبور فعلی</span>
              <input
                type="password"
                dir="ltr"
                value={currentPassword}
                onChange={(event) => onCurrentPasswordChange(event.target.value)}
                data-testid="profile-current-password-input"
                className="w-full rounded-lg border border-[#3A3A3A] bg-[#2A2A2A] px-3 py-2 text-left text-sm text-slate-100 outline-none transition placeholder:text-right focus:border-[#CBD5E1]"
                placeholder="رمز فعلی"
              />
            </label>
          ) : null}
          <label className="block space-y-2">
            <span className="text-xs text-slate-400">
              {hasPassword ? "رمز عبور جدید" : "رمز عبور"}
            </span>
            <input
              type="password"
              dir="ltr"
              value={newPassword}
              onChange={(event) => onNewPasswordChange(event.target.value)}
              data-testid="profile-new-password-input"
              className="w-full rounded-lg border border-[#3A3A3A] bg-[#2A2A2A] px-3 py-2 text-left text-sm text-slate-100 outline-none transition focus:border-[#CBD5E1]"
              placeholder="password"
            />
          </label>
          <label className="block space-y-2">
            <span className="text-xs text-slate-400">
              {hasPassword ? "تکرار رمز عبور جدید" : "تکرار رمز عبور"}
            </span>
            <input
              type="password"
              dir="ltr"
              value={confirmNewPassword}
              onChange={(event) =>
                onConfirmNewPasswordChange(event.target.value)
              }
              data-testid="profile-confirm-new-password-input"
              className="w-full rounded-lg border border-[#3A3A3A] bg-[#2A2A2A] px-3 py-2 text-left text-sm text-slate-100 outline-none transition focus:border-[#CBD5E1]"
              placeholder="repeatpassword"
            />
          </label>
          <button
            type="button"
            onClick={hasPassword ? onChangePassword : onSetPassword}
            disabled={isSubmitting}
            data-testid={
              hasPassword
                ? "profile-change-password-btn"
                : "profile-set-password-btn"
            }
            className="flex w-full items-center justify-center gap-2 rounded-[4px] bg-[#2F6A66] px-3 py-2.5 text-sm font-semibold text-[#E8E2D4] shadow-[inset_0_1px_0_rgba(232,226,212,0.18),inset_0_-2px_3px_-2px_rgba(0,0,0,0.45),0_1px_1px_rgba(20,44,42,0.75),0_8px_18px_-10px_rgba(0,0,0,0.6)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#3A7D78] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.12),inset_0_-1px_2px_-1px_rgba(0,0,0,0.4),0_1px_2px_rgba(20,44,42,0.5)] disabled:cursor-not-allowed"
          >
            {hasPassword ? "تغییر رمز عبور" : "ثبت رمز عبور"}
          </button>
        </div>
      ) : null}

      <button
        type="button"
        onClick={() => toggleSection("phone")}
        aria-expanded={openSection === "phone"}
        data-testid="profile-account-phone"
        className="flex w-full items-center gap-3 rounded-xl border border-[#3A3A3A] bg-[#1E1E1E] px-3 py-3 text-right text-[#f0f0f0] transition hover:border-[#CBD5E1] hover:bg-[#262626]"
      >
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#2A2A2A] text-slate-300">
          <PhoneIcon />
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">
          {maskedPhone ? `شماره موبایل: ${maskedPhone}` : "افزودن شماره موبایل"}
        </span>
      </button>
      {openSection === "phone" ? (
        <div
          className="space-y-3 rounded-xl border border-[#3A3A3A] bg-[#1E1E1E] p-3"
          data-testid="profile-account-phone-form"
        >
          <p className="text-xs leading-5 text-slate-400">
            {maskedPhone
              ? "برای جایگزینی، شماره جدید را تایید کنید."
              : "با تایید شماره موبایل می‌توانید بعداً با پیامک وارد شوید."}
          </p>
          <PhoneAuthForm mode="bind" onBound={onPhoneBound} submitLabel="ارسال کد تایید" />
        </div>
      ) : null}
    </section>
  );
}

function PhoneIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5">
      <path
        d="M7 2h10a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1Zm2 2v13h6V4H9Zm2 15.5h2v1h-2v-1Z"
        fill="currentColor"
      />
    </svg>
  );
}

function LogoutIcon({ small }: { small?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={small ? "h-3.5 w-3.5" : "h-5 w-5"}>
      <path
        d="M10 4H5.5A1.5 1.5 0 0 0 4 5.5v13A1.5 1.5 0 0 0 5.5 20H10v-2H5.5V6H10V4Zm6.2 3.2-1.4 1.4 2 2H9v2h7.8l-2 2 1.4 1.4L21 12l-4.8-4.8Z"
        fill="currentColor"
      />
    </svg>
  );
}

function ProfileContent(props: ProfileContentProps) {
  const {
    isAuthenticated,
    mode,
    onModeChange,
    profileName,
    draftName,
    password,
    onDraftNameChange,
    onPasswordChange,
    onSubmit,
    isSubmitting,
    currentPassword,
    onCurrentPasswordChange,
    newPassword,
    onNewPasswordChange,
    confirmNewPassword,
    onConfirmNewPasswordChange,
    hasPassword,
    onChangePassword,
    onSetPassword,
    friends,
    incomingRequests,
    outgoingRequests,
    incomingRequestCount,
    friendSearchQuery,
    onFriendSearchQueryChange,
    onFriendSearchSubmit,
    friendSearchResults,
    onSendFriendRequest,
    onRespondFriendRequest,
    onCancelOutgoingRequest,
    onRemoveFriend,
    activePanel,
    onPanelChange,
    notifications,
    notificationUnreadCount,
    onMarkNotificationsRead,
    onLogout,
    onPlayAsGuest,
    onGoToPlay,
    isStartingOnline,
    friendsLoading,
    joinedAt,
    ratingCategories,
    viewsCount,
    onOpenUserProfile,
    onUsernameChanged,
    avatarVersion,
    onAvatarUploaded,
    presenceVisibility,
    onPresenceVisibilityChange,
    gameHistoryVisibility,
    onGameHistoryVisibilityChange,
    recaptchaEnabled,
    onPhoneAuthenticated,
    maskedPhone,
    onPhoneBound,
    onOpenAccountLink,
  } = props;

  const isRegisterMode = mode === "register";
  // Which of the two login shapes is showing: the password form or the SMS one.
  const [phoneLoginOpen, setPhoneLoginOpen] = useState(false);
  useEffect(() => {
    setPhoneLoginOpen(false);
  }, [mode]);
  // The tabs swap content of very different heights, so the section jumps.
  // The standard cure is anchoring the pane's top and animating its bottom:
  // a wrapper keeps an explicit height measured off the pane (a ResizeObserver
  // keeps it in step — the history sub-tab's own swaps included), and the
  // height change itself gets a CSS transition, so every tab swap eases at the
  // bottom edge instead of snapping. The pane never sits inside a clipped box,
  // its popups included.
  // The pane is reached through the wrapper's first child rather than a shared
  // ref: each branch of the tab ternary owns its own pane div, and one ref
  // object handed to all of them is nulled by the leaving pane's unmount after
  // the arriving pane's mount, which pinned the height to the previous tab's
  // size. The wrapper stands through every swap, so its child is always the
  // pane that is live.
  const paneOuterRef = useRef<HTMLDivElement>(null);
  const paneHeightRef = useRef<number | null>(null);
  const paneOverflowTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [paneHeight, setPaneHeight] = useState<number | null>(null);
  const [paneOverflow, setPaneOverflow] = useState(false);
  useEffect(() => {
    const pane = paneOuterRef.current?.firstElementChild;
    if (!(pane instanceof HTMLDivElement)) {
      return;
    }
    const measure = () => {
      const next = pane.offsetHeight;
      if (paneHeightRef.current === next) {
        return;
      }
      // While the height runs its transition the content may poke out of the
      // wrapper, so the wrapper clips only for those beats — a parked popup
      // such as the history filter needs visible overflow afterwards.
      if (paneHeightRef.current !== null) {
        setPaneOverflow(true);
        if (paneOverflowTimer.current) {
          clearTimeout(paneOverflowTimer.current);
        }
        paneOverflowTimer.current = setTimeout(() => setPaneOverflow(false), 280);
      }
      paneHeightRef.current = next;
      setPaneHeight(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    return () => observer.disconnect();
  }, [activePanel]);

  // The login/register form grows when the register-only fields appear. Measure
  // the live form and ease the wrapper's height, matching the authenticated
  // pane's tab swap, so the card's bottom edge moves instead of snapping.
  const authFormRef = useRef<HTMLDivElement>(null);
  const authFormHeightRef = useRef<number | null>(null);
  const [authFormHeight, setAuthFormHeight] = useState<number | null>(null);
  useEffect(() => {
    if (isAuthenticated) {
      authFormHeightRef.current = null;
      setAuthFormHeight(null);
      return;
    }
    const form = authFormRef.current;
    if (!form) {
      return;
    }
    const measure = () => {
      const next = form.offsetHeight;
      if (authFormHeightRef.current === next) {
        return;
      }
      authFormHeightRef.current = next;
      setAuthFormHeight(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(form);
    return () => observer.disconnect();
  }, [isAuthenticated]);

  if (isAuthenticated) {
    return (
      <section className="w-full space-y-5 rounded-none bg-gradient-to-b from-[#242424] to-[#1B1B1B] p-5 shadow-none">
        {/* The identity, then the numbers, then the things that can be done. In
            that order because it is the order a player arrives with: who am I
            here, how am I doing, what can I change. */}
        {/* Identity row mirrored to the page's own reading: the picture at the left
            edge (flex-row-reverse in a right-to-left row) and the name flowing away
            from it, the way the other page frames put their picture at the left. */}
        <div className="flex flex-row-reverse items-center gap-4">
          <ProfileAvatar name={profileName} version={avatarVersion} size={96} />
          {/* A two-line identity like a chess.com profile: the name on top and
              the facts — joined, friends, views, online — riding right beneath
              it, so nothing floats between the image and its account. */}
          {/* On the phone the exit leads, the strap follows it and the name
              comes last: the column is a flex stack there, so `order` can lift
              the exit and the facts above the name, and from lg up it returns
              to plain block flow, where the name comes back on top and `order`
              no longer applies. */}
          <div className="relative min-w-0 flex-1 flex flex-col lg:block">
            {/* On the phone the exit leads the column, above the facts strap;
                from lg up it leaves the flow and sits at the name line's far
                end, where the row keeps room for it with its right padding. */}
            <button
              type="button"
              onClick={onLogout}
              data-testid="profile-logout-btn"
              aria-label="خروج از حساب"
              className="order-first mb-2 self-start flex h-6 w-6 items-center justify-center rounded-[4px] bg-[#8f3b3b] text-[#e8d3d3] shadow-[inset_0_1px_0_rgba(232,211,211,0.14),inset_0_-2px_3px_-2px_rgba(0,0,0,0.4),0_1px_1px_rgba(46,16,16,0.7),0_8px_18px_-10px_rgba(0,0,0,0.55)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#a04747] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,211,211,0.1),inset_0_-1px_2px_-1px_rgba(0,0,0,0.35),0_1px_2px_rgba(46,16,16,0.45)] lg:absolute lg:top-0 lg:right-0 lg:mb-0"
            >
              <LogoutIcon small />
            </button>
            {/* The name's own line: username at the left, the pencil at its end —
                so the edit pen lives on the same line as the name instead of
                floating across the identity block. Under the strap on the
                phone, so the four facts answer «who is this» first and the
                name introduces itself beneath them. */}
            <div
              dir="ltr"
              className="mt-4 flex items-center gap-2 lg:mt-0 lg:pr-8"
            >
              <p
                className="truncate text-base font-bold text-white"
                data-testid="profile-username-value"
              >
                {profileName}
              </p>
              <button
                type="button"
                onClick={() => onPanelChange("account")}
                data-testid="profile-pencil"
                aria-label="مدیریت حساب کاربری"
                className="shrink-0 rounded-md p-1 text-slate-300 transition hover:text-slate-100"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true" className="h-3.5 w-3.5">
                  <path
                    d="M3 17.25V21h3.75L17.8 9.94l-3.75-3.75L3 17.25ZM20.71 7.04a1 1 0 0 0 0-1.41L18.37 3.3a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.84Z"
                    fill="currentColor"
                  ></path>
                </svg>
              </button>
              {/* The phone rides «عضو از» beside the name on its line married
                  to the strap beneath: the whole identity block sits below the
                  facts now, but the name and its witnesses stay one row. From
                  lg up (the rail's breakpoint) the copy in the facts strap
                  resumes hosting it — this one disappears. */}
              <span
                dir="rtl"
                className="ml-auto flex shrink-0 items-baseline gap-1.5 whitespace-nowrap text-xs text-slate-400 lg:hidden"
              >
                عضو از{" "}
                <span className="font-semibold text-slate-200">
                  {joinedAt
                    ? new Intl.DateTimeFormat("fa-IR", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      }).format(new Date(joinedAt))
                    : "—"}
                </span>
              </span>
            </div>
            {/* The facts strap leads the column on the phone — order-first in
                the flex stack — and sits under the name from lg up, where
                plain block flow takes the column back and order falls away.
                When and how-many of the account in one quiet row, the way a
                score sheet repeats its facts. Self presence is always online —
                the reader is the proof. The gap that used to sit between the
                name area and the strap moves with the order: the name row owns
                it on the phone, the strap owns it from lg up. */}
            {/* The three live figures pinned to the row's right edge — in a
                right-to-left row justify-start is that edge — and «عضو از»
                drifting to the row's far left end only from lg up, where the
                rail makes room for it the way a score sheet puts the date away
                from the counts it qualifies. On the phone it lives on the
                name's own line instead (the copy below, hidden here), so the
                strap carries the counts alone. */}
            <div
              className="order-first mt-0 flex flex-wrap items-center justify-start gap-x-6 gap-y-2 text-xs text-slate-400 lg:mt-4"
              data-testid="profile-joined-banner"
            >
              <span className="flex items-center gap-1.5">
                <span
                  className="h-2 w-2 rounded-full bg-[#80B84B]"
                  aria-hidden="true"
                />
                آنلاین
              </span>
              <span data-testid="profile-friends-count-banner">
                <span className="font-semibold text-slate-200">
                  {friends.length}
                </span>{" "}
                دوست
              </span>
              <span data-testid="profile-views-count-banner">
                <span className="font-semibold text-slate-200">
                  {viewsCount}
                </span>{" "}
                بازدید
              </span>
              <span className="hidden lg:flex ms-auto">
                عضو از{" "}
                {/* The date keeps the page's own right-to-left flow: a Persian
                    date loses its day-month-year order inside a forced-left
                    span. The formatter already spells day, month, year. */}
                <span className="font-semibold text-slate-200">
                  {joinedAt
                    ? new Intl.DateTimeFormat("fa-IR", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      }).format(new Date(joinedAt))
                    : "—"}
                </span>
              </span>
            </div>
          </div>
        </div>

        {/* Five profile tabs, drawn like the lobby's tabs: one full-width
            rule with a heavy underline sitting on the active one. بازی‌ها is
            the game history, the chess.com-shaped table of every game read
            for this account; همگام‌سازی is the sync screen in the same pane. */}
        <div
          className="flex border-b border-[#3A3A3A]"
          role="tablist"
          aria-label="بخش‌های پروفایل"
          data-testid="profile-tabs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activePanel === "overview"}
            onClick={() => onPanelChange("overview")}
            data-testid="profile-tab-overview"
            className={
              activePanel === "overview"
                ? "-mb-px flex-1 border-b-2 whitespace-nowrap px-1 py-2 text-xs font-semibold transition sm:px-2 sm:text-sm border-sky-300 text-white"
                : "-mb-px flex-1 border-b-2 whitespace-nowrap px-1 py-2 text-xs font-semibold transition sm:px-2 sm:text-sm border-transparent text-slate-400 hover:text-slate-200"
            }
          >
            نمای کلی
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activePanel === "friends"}
            onClick={() => onPanelChange("friends")}
            data-testid="profile-tab-friends"
            className={
              activePanel === "friends"
                ? "-mb-px flex-1 border-b-2 whitespace-nowrap px-1 py-2 text-xs font-semibold transition sm:px-2 sm:text-sm border-sky-300 text-white"
                : "-mb-px flex-1 border-b-2 whitespace-nowrap px-1 py-2 text-xs font-semibold transition sm:px-2 sm:text-sm border-transparent text-slate-400 hover:text-slate-200"
            }
          >
            دوستان
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activePanel === "games"}
            onClick={() => onPanelChange("games")}
            data-testid="profile-tab-games"
            className={
              activePanel === "games"
                ? "-mb-px flex-1 border-b-2 whitespace-nowrap px-1 py-2 text-xs font-semibold transition sm:px-2 sm:text-sm border-sky-300 text-white"
                : "-mb-px flex-1 border-b-2 whitespace-nowrap px-1 py-2 text-xs font-semibold transition sm:px-2 sm:text-sm border-transparent text-slate-400 hover:text-slate-200"
            }
          >
            بازی‌ها
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activePanel === "sync"}
            onClick={() => onPanelChange("sync")}
            data-testid="profile-tab-sync"
            className={
              activePanel === "sync"
                ? "-mb-px flex-1 border-b-2 whitespace-nowrap px-1 py-2 text-xs font-semibold transition sm:px-2 sm:text-sm border-sky-300 text-white"
                : "-mb-px flex-1 border-b-2 whitespace-nowrap px-1 py-2 text-xs font-semibold transition sm:px-2 sm:text-sm border-transparent text-slate-400 hover:text-slate-200"
            }
          >
            همگام‌سازی
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activePanel === "notifications"}
            onClick={() => onPanelChange("notifications")}
            data-testid="profile-tab-notifications"
            className={
              activePanel === "notifications"
                ? "-mb-px flex-1 border-b-2 whitespace-nowrap px-1 py-2 text-xs font-semibold transition sm:px-2 sm:text-sm border-sky-300 text-white"
                : "-mb-px flex-1 border-b-2 whitespace-nowrap px-1 py-2 text-xs font-semibold transition sm:px-2 sm:text-sm border-transparent text-slate-400 hover:text-slate-200"
            }
          >
            نوتیف‌ها
          </button>
        </div>

        <div
          ref={paneOuterRef}
          className="profile-pane-outer"
          style={{
            height: paneHeight !== null ? `${paneHeight}px` : undefined,
            overflow: paneOverflow ? "hidden" : undefined,
          }}
        >
        {activePanel === "overview" ? (
        <div className="profile-tab-pane">
        {/* The Elo cards, chess.com-style: one per time-control category. Two
            across until the sidebar rail takes over — `lg` is the same
            breakpoint the mobile tab bar uses, so the cards never sit four across
            while the phone nav is still on screen. A category without games is
            still seeded at 1200 with zero played, so cards never blank out. */}
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {RATING_CATEGORY_IDS.map((category) => {
            const stat = ratingCategories.find((entry) => entry.category === category);
            return (
              <ProfileRatingCard
                key={category}
                category={category}
                rating={stat?.rating ?? 1200}
                gamesPlayed={stat?.gamesPlayed ?? 0}
                change={stat?.change ?? 0}
                history={stat?.history ?? []}
                historyDates={stat?.historyDates ?? []}
              />
            );
          })}
        </div>

        <div className="space-y-2">
          <p className="text-sm font-semibold text-slate-200">اخیر</p>
          <GameHistoryPanel limit={25} compact onGoToPlay={onGoToPlay} />
        </div>

        {/* Three password fields sitting under the fold pushed the panel's
            content off the page — the form is the management view's request, so
            it lives there now and opens inside that view. */}
        </div>
        ) : null}

        <div
          className="profile-tab-pane"
        >
        {activePanel === "games" ? <GameHistoryPanel onGoToPlay={onGoToPlay} /> : null}
        {activePanel === "sync" ? <SyncPage embedded /> : null}
        {activePanel === "friends" ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between" />

            <div className="space-y-2">
              <p className="text-xs text-slate-200">لیست دوستان</p>
              {/* A pending request belongs in the same list as an accepted
                  friend: it is the only place the receiver can answer it, and a
                  request that lives only under نوتیف‌ها reads as news rather
                  than as something waiting on them. */}
              {incomingRequests.length > 0 ? (
                <div className="space-y-1" data-testid="friends-incoming-list">
                  <p className="text-xs text-emerald-200">درخواست‌های دریافتی</p>
                  {incomingRequests.map((requester) => (
                    <div
                      key={requester}
                      className="flex items-center justify-between rounded-md border border-emerald-400/40 bg-[#1E1E1E] px-2 py-1.5"
                      data-testid={`friends-incoming-row-${requester}`}
                    >
                      <p className="min-w-0 flex-1 truncate text-sm text-slate-100">
                        درخواست{" "}
                        <button
                          type="button"
                          onClick={() => onOpenUserProfile(requester)}
                          data-testid={`friends-incoming-profile-${requester}`}
                          className="cursor-pointer underline-offset-4 transition hover:text-white hover:underline"
                        >
                          {requester}
                        </button>{" "}
                        را قبول می‌کنید؟
                      </p>
                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            onRespondFriendRequest(requester, "accept")
                          }
                          disabled={friendsLoading}
                          data-testid={`friends-accept-${requester}`}
                          className="inline-flex items-center justify-center rounded-md bg-emerald-500 p-1.5 text-slate-950 disabled:cursor-not-allowed disabled:opacity-60"
                          aria-label={`تایید درخواست ${requester}`}
                        >
                          <CheckIcon />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onRespondFriendRequest(requester, "reject")
                          }
                          disabled={friendsLoading}
                          data-testid={`friends-reject-${requester}`}
                          className="inline-flex items-center justify-center rounded-md bg-rose-500 p-1.5 text-slate-950 disabled:cursor-not-allowed disabled:opacity-60"
                          aria-label={`رد درخواست ${requester}`}
                        >
                          <CrossIcon />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
              {friends.length === 0 && incomingRequests.length === 0 ? (
                <p
                  className="text-xs text-slate-300"
                  data-testid="friends-list-empty"
                >
                  هنوز دوستی اضافه نشده است.
                </p>
              ) : null}
              {friends.length > 0 ? (
                <div className="space-y-1" data-testid="friends-list">
                  {friends.map((friend) => (
                    <div
                      key={friend}
                      className="flex flex-row-reverse items-center justify-between rounded-lg border border-[#3A3A3A] bg-[#2A2A2A] px-2 py-1.5"
                      data-testid={`friends-list-row-${friend}`}
                    >
                      <button
                        type="button"
                        onClick={() => onOpenUserProfile(friend)}
                        data-testid={`friends-list-profile-${friend}`}
                        className="min-w-0 flex-1 cursor-pointer truncate text-end text-sm text-slate-100 underline-offset-4 transition hover:text-white hover:underline"
                      >
                        {friend}
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveFriend(friend)}
                        disabled={friendsLoading}
                        data-testid={`friends-remove-${friend}`}
                        className="rounded-md border border-rose-400/60 px-2 py-1 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/10 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        حذف دوست
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>

            <label className="block max-w-full space-y-2 sm:max-w-xs">
              <span className="text-xs text-slate-200">جستجوی کاربران</span>
              {/* The width was the panel's: `w-full` filled every column it sat in.
                  Capped at one short column's worth from sm up, and the magnifier
                  rides the physical left edge the placeholder text starts beside —
                  and it is a submit button: Enter or the lens both send the query
                  now. On the phone no cap: the box lines up with the friend rows
                  beneath it, which run the full column. */}
              <form
                onSubmit={(event) => {
                  event.preventDefault()
                  onFriendSearchSubmit()
                }}
              >
                <div className="relative w-full">
                  <button
                    type="submit"
                    aria-label="جستجو"
                    data-testid="friends-search-submit"
                    className="absolute inset-y-0 left-3 flex items-center text-slate-500 transition hover:text-slate-300"
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4">
                      <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
                      <path d="m16.5 16.5 4 4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                    </svg>
                  </button>
                  <input
                    value={friendSearchQuery}
                    onChange={(event) =>
                      onFriendSearchQueryChange(event.target.value)
                    }
                    data-testid="friends-search-input"
                    className="w-full rounded-lg border border-[#3A3A3A] bg-[#2A2A2A] px-3 py-2 pl-9 text-sm text-slate-100 outline-none ring-[#b3b3b3] transition placeholder:text-slate-500 focus:ring-2"
                    placeholder="نام کاربری دوستت را جستجو کن"
                  />
                </div>
              </form>
            </label>

            {outgoingRequests.length > 0 ? (
              <div className="space-y-2">
                <p className="text-xs text-slate-400">درخواست‌های ارسالی شما</p>
                <div className="space-y-1">
                  {outgoingRequests.map((target) => (
                    <div
                      key={target}
                      className="flex items-center justify-between rounded-lg border border-[#3A3A3A] bg-[#2A2A2A] px-2 py-1.5"
                      data-testid={`friends-outgoing-row-${target}`}
                    >
                      <p className="text-xs text-slate-300">{target}</p>
                      <button
                        type="button"
                        onClick={() => onCancelOutgoingRequest(target)}
                        disabled={friendsLoading}
                        data-testid={`friends-cancel-request-${target}`}
                        className="rounded-md border border-[#3A3A3A] bg-[#2A2A2A] px-2 py-1 text-xs text-slate-200 transition hover:border-[#4d4d4d] hover:bg-[#3A3835] disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        لغو
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {friendSearchQuery.trim().length >= 2 ? (
              <div className="space-y-2 rounded-xl border border-[#3A3A3A] bg-[#2A2A2A] p-2">
                {friendSearchResults.length === 0 ? (
                   <p
                     className="text-xs text-slate-200"
                     data-testid="friends-search-empty"
                   >

                    کاربری پیدا نشد.
                  </p>
                ) : (
                  friendSearchResults.map((result) => (
                    <div
                      key={result.username}
                      className="flex flex-row-reverse items-center justify-between rounded-lg border border-[#3A3A3A] bg-[#2A2A2A] px-2 py-1.5"
                      data-testid={`friends-search-row-${result.username}`}
                    >
                      <button
                        type="button"
                        onClick={() => onOpenUserProfile(result.username)}
                        data-testid={`friends-search-profile-${result.username}`}
                        className="min-w-0 flex-1 cursor-pointer truncate text-end text-sm text-slate-100 underline-offset-4 transition hover:text-white hover:underline"
                      >
                        {result.username}
                      </button>
                      {result.relation === "none" ? (
                        <button
                          type="button"
                          onClick={() => onSendFriendRequest(result.username)}
                          disabled={friendsLoading}
                          data-testid={`friends-send-request-${result.username}`}
                          className="inline-flex items-center justify-center rounded-md bg-emerald-500 p-1.5 text-slate-950 disabled:cursor-not-allowed disabled:opacity-60"
                          aria-label={`ارسال درخواست دوستی برای ${result.username}`}
                        >
                          <PlusIcon />
                        </button>
                      ) : result.relation === "incoming" ? (
                        /* A stranger found by search who has already asked to be
                           friends shows the same two answers the requests list
                           does, because the question is the same question — the
                           label "request from them" described it and left the
                           reader to go find where answering actually happens. */
                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              onRespondFriendRequest(result.username, "accept")
                            }
                            disabled={friendsLoading}
                            data-testid={`friends-accept-${result.username}`}
                            className="inline-flex items-center justify-center rounded-md bg-emerald-500 p-1.5 text-slate-950 disabled:cursor-not-allowed disabled:opacity-60"
                            aria-label={`تایید درخواست ${result.username}`}
                          >
                            <CheckIcon />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onRespondFriendRequest(result.username, "reject")
                            }
                            disabled={friendsLoading}
                            data-testid={`friends-reject-${result.username}`}
                            className="inline-flex items-center justify-center rounded-md bg-rose-500 p-1.5 text-slate-950 disabled:cursor-not-allowed disabled:opacity-60"
                            aria-label={`رد درخواست ${result.username}`}
                          >
                            <CrossIcon />
                          </button>
                        </div>
                      ) : (
                        <span
                          className={[
                            "text-xs",
                            result.relation === "friend"
                              ? "rounded-full border border-emerald-400/50 bg-emerald-400/10 px-3 py-1 font-semibold text-emerald-200"
                              : "text-slate-300",
                          ].join(" ")}
                        >
                          {result.relation === "friend"
                            ? "دوست"
                            : "درخواست ارسال شده"}
                        </span>
                      )}
                    </div>
                  ))
                )}
              </div>
            ) : null}


          </div>
        ) : activePanel === "notifications" ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold text-slate-200">نوتیف‌ها</p>
              <button
                type="button"
                onClick={() => onMarkNotificationsRead()}
                disabled={friendsLoading || notifications.length === 0}
                data-testid="notifications-mark-all-read"
                className="rounded-md border border-[#3A3A3A] bg-[#2A2A2A] px-2 py-1 text-xs text-slate-200 transition hover:border-[#4d4d4d] hover:bg-[#3A3835] disabled:cursor-not-allowed disabled:opacity-60"
              >
                علامت خوانده‌شده برای همه
              </button>
            </div>
            {notifications.length === 0 ? (
              <p
                className="text-xs text-slate-500"
                data-testid="notifications-empty"
              >
                هنوز نوتیفی وجود ندارد.
              </p>
            ) : (
              <div className="space-y-2" data-testid="notifications-list">
                {notifications.map((notification) =>
                  notification.type === "account_link_required" ? (
                    <AccountLinkNotificationCard
                      key={notification.id}
                      notification={notification}
                      onOpen={onOpenAccountLink}
                    />
                  ) : (
                  <div
                    key={notification.id}
                    onClick={() => {
                      if (!notification.read) {
                        onMarkNotificationsRead([notification.id]);
                      }
                    }}
                    data-testid={`notification-item-${notification.id}`}
                    className={[
                      "w-full cursor-pointer rounded-xl border px-3 py-2 text-right transition",
                      notification.read
                        ? "border-[#3A3A3A] bg-[#2A2A2A] text-slate-300"
                        : "border-[#b3b3b3]/40 bg-[#3A3835] text-slate-100",
                    ].join(" ")}
                  >
                    <p className="text-sm">
                      {notification.type === "discount_code" ? null : notification.actorUsername === "کاربر ناشناس" ? (
                        <span className="font-semibold">
                          {notification.actorUsername}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            if (!notification.read) {
                              onMarkNotificationsRead([notification.id]);
                            }
                            onOpenUserProfile(notification.actorUsername);
                          }}
                          data-testid={`notification-profile-${notification.id}`}
                          className="cursor-pointer font-semibold underline-offset-4 transition hover:text-white hover:underline"
                        >
                          {notification.actorUsername}
                        </button>
                      )}{" "}
                      {notificationBody(notification)}
                    </p>
                    {notification.code ? (
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <code
                          dir="ltr"
                          className="rounded-md border border-[#b3b3b3]/30 bg-[#1f1f1f] px-2 py-1 font-mono text-xs text-[#f3c34f]"
                        >
                          {notification.code}
                        </code>
                        <button
                          type="button"
                          onClick={async (event) => {
                            event.stopPropagation();
                            if (!notification.read) {
                              onMarkNotificationsRead([notification.id]);
                            }
                            try {
                              await navigator.clipboard.writeText(
                                notification.code ?? "",
                              );
                              showAppToast(`کد ${notification.code} کپی شد.`);
                            } catch {
                              showAppToast("مرورگر اجازهٔ کپی نداد.");
                            }
                          }}
                          data-testid={`notification-copy-${notification.id}`}
                          className="rounded-md border border-[#3A3A3A] bg-[#2A2A2A] px-2 py-1 text-xs text-slate-200 transition hover:border-[#4d4d4d] hover:bg-[#3A3835]"
                        >
                          کپی کد
                        </button>
                      </div>
                    ) : null}
                    <p className="mt-1 text-xs text-slate-400">
                      {formatNotificationTime(notification.createdAt)}
                    </p>
                  </div>
                ))}
              </div>
             )}
            </div>
          ) : activePanel === "account" ? (
            <AccountManagementPanel
              profileName={profileName}
              onPanelChange={onPanelChange}
              onUsernameChanged={onUsernameChanged}
              avatarVersion={avatarVersion}
              onAvatarUploaded={onAvatarUploaded}
              presenceVisibility={presenceVisibility}
              onPresenceVisibilityChange={onPresenceVisibilityChange}
              gameHistoryVisibility={gameHistoryVisibility}
              onGameHistoryVisibilityChange={onGameHistoryVisibilityChange}
              currentPassword={currentPassword}
              onCurrentPasswordChange={onCurrentPasswordChange}
              newPassword={newPassword}
              onNewPasswordChange={onNewPasswordChange}
              confirmNewPassword={confirmNewPassword}
              onConfirmNewPasswordChange={onConfirmNewPasswordChange}
              hasPassword={hasPassword}
              onChangePassword={onChangePassword}
              onSetPassword={onSetPassword}
              maskedPhone={maskedPhone}
              onPhoneBound={onPhoneBound}
              isSubmitting={isSubmitting}
            />
            ) : null}
         </div>
         </div>
       </section>
      );
    }

  return (
    <section className="mx-auto w-full max-w-md rounded-2xl border border-[#3A3A3A] bg-gradient-to-b from-[#242424] to-[#1B1B1B] p-5 shadow-lg">
      <div
        className="-mx-[3px] overflow-hidden px-[3px] transition-[height] duration-300 ease-out motion-reduce:transition-none"
        style={{ height: authFormHeight ?? undefined }}
      >
        <div ref={authFormRef} className="space-y-4">
      <div className="grid grid-cols-2 gap-2 rounded-xl bg-[#2A2A2A] p-1">
        <button
          type="button"
          onClick={() => onModeChange("login")}
          data-testid="profile-mode-login"
          className={[
            "rounded-lg px-3 py-2 text-sm font-semibold transition",
            !isRegisterMode
              ? "bg-sky-300/15 text-sky-100 ring-1 ring-inset ring-sky-300/30"
              : "text-slate-400 hover:bg-[#333333]/60 hover:text-slate-200",
          ].join(" ")}
        >
          ورود
        </button>
        <button
          type="button"
          onClick={() => onModeChange("register")}
          data-testid="profile-mode-register"
          className={[
            "rounded-lg px-3 py-2 text-sm font-semibold transition",
            isRegisterMode
              ? "bg-sky-300/15 text-sky-100 ring-1 ring-inset ring-sky-300/30"
              : "text-slate-400 hover:bg-[#333333]/60 hover:text-slate-200",
          ].join(" ")}
        >
          ثبت‌نام
        </button>
      </div>
      {isRegisterMode ? (
        <PhoneAuthForm mode="register" onAuthenticated={onPhoneAuthenticated} />
      ) : phoneLoginOpen ? (
        <PhoneAuthForm
          mode="login"
          onAuthenticated={onPhoneAuthenticated}
          onCancel={() => setPhoneLoginOpen(false)}
        />
      ) : (
        <>
          <label className="block space-y-2">
            <span className="text-sm text-slate-300">نام کاربری</span>
            <input
              value={draftName}
              onChange={(event) => onDraftNameChange(event.target.value)}
              data-testid="profile-name-input"
              maxLength={USERNAME_MAX_LENGTH}
              className="w-full rounded-xl border border-[#3A3A3A] bg-[#2A2A2A] px-4 py-3 text-sm text-slate-100 outline-none ring-sky-300/60 transition placeholder:text-slate-100/40 focus:ring-2"
              placeholder="username"
              dir="ltr"
            />
          </label>
          <label className="block space-y-2">
            <span className="text-sm text-slate-300">رمز عبور</span>
            <input
              type="password"
              dir="ltr"
              value={password}
              onChange={(event) => onPasswordChange(event.target.value)}
              data-testid="profile-password-input"
              className="w-full rounded-xl border border-[#3A3A3A] bg-[#2A2A2A] px-4 py-3 text-left text-sm text-slate-100 outline-none ring-sky-300/60 transition placeholder:text-slate-100/40 focus:ring-2"
              placeholder="password"
            />
          </label>
          <button
            type="button"
            onClick={onSubmit}
            disabled={isSubmitting}
            data-testid="profile-login-btn"
            className="flex min-h-[48px] w-full items-center justify-center rounded-[13px] border border-[#67e8f9]/40 bg-[linear-gradient(145deg,#22d3ee,#0e7490)] px-4 text-[14px] font-semibold text-slate-950 shadow-[inset_0_1px_rgba(255,255,255,0.22),0_5px_18px_rgba(8,145,178,0.35)] transition hover:-translate-y-0.5 hover:brightness-[1.12] disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0 disabled:hover:brightness-100"
          >
            {isSubmitting ? "در حال پردازش…" : "ورود"}
          </button>
          <button
            type="button"
            onClick={() => setPhoneLoginOpen(true)}
            data-testid="profile-phone-login-btn"
            className="w-full text-center text-xs text-slate-400 underline-offset-4 transition hover:text-slate-200 hover:underline"
          >
            ورود با پیامک
          </button>
        </>
      )}
      <div className="flex items-center gap-3 py-1" aria-hidden="true">
        <span className="h-px flex-1 bg-[#3A3A3A]" />
        <span className="text-xs text-slate-500">یا</span>
        <span className="h-px flex-1 bg-[#3A3A3A]" />
      </div>
      <GoogleSignInButton />
      <p className="text-center text-[11px] leading-5 text-slate-500">
        با ادامه،{" "}
        <Link href="/terms" className="text-slate-400 underline-offset-2 hover:underline">
          شرایط خرید
        </Link>{" "}
        و{" "}
        <Link href="/privacy" className="text-slate-400 underline-offset-2 hover:underline">
          حریم خصوصی
        </Link>{" "}
        را می‌پذیری.
      </p>
      {recaptchaEnabled ? (
        <p className="text-center text-[11px] leading-5 text-slate-500">
          این فرم با reCAPTCHA محافظت می‌شود؛{" "}
          <a
            href="https://policies.google.com/privacy"
            target="_blank"
            rel="noreferrer"
            className="text-slate-400 underline-offset-2 hover:underline"
          >
            حریم خصوصی
          </a>{" "}
          و{" "}
          <a
            href="https://policies.google.com/terms"
            target="_blank"
            rel="noreferrer"
            className="text-slate-400 underline-offset-2 hover:underline"
          >
            شرایط
          </a>{" "}
          گوگل اعمال می‌شود.
        </p>
      ) : null}
      <button
        type="button"
        onClick={onPlayAsGuest}
        disabled={isStartingOnline}
        data-testid="profile-guest-btn"
        className="w-full rounded-xl border border-[#3A3A3A] bg-[#2A2A2A] px-4 py-3 text-sm font-semibold text-slate-200 transition hover:bg-[#333333] hover:text-white disabled:cursor-not-allowed disabled:opacity-60"
      >
        {isStartingOnline
          ? "در حال ادامه به عنوان مهمان…"
          : "ادامه به عنوان مهمان"}
      </button>
      {profileName ? (
        <p
          className="rounded-lg bg-emerald-500/15 px-3 py-2 text-center text-sm text-emerald-200"
          data-testid="profile-current-name"
        >
          نام ذخیره شده: {profileName}
        </p>
      ) : null}
        </div>
      </div>
    </section>
  );
}

function PlaceholderContent({ title }: { title: string }) {
  return (
    <section className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900/70 p-6 text-center">
      <h2 className="text-xl font-bold text-slate-100">{title}</h2>
      <p className="mt-2 text-sm text-slate-400">
        این بخش در مرحله بعدی تکمیل می‌شود.
      </p>
    </section>
  );
}

const GOOGLE_AUTH_ERROR_MESSAGES: Record<string, string> = {
  google_not_configured: "ورود با گوگل هنوز پیکربندی نشده است.",
  google_denied: "ورود با گوگل لغو شد.",
  google_state: "درخواست ورود منقضی شده است. دوباره تلاش کنید.",
  google_token: "گوگل ورود را تأیید نکرد. دوباره تلاش کنید.",
  google_email_unverified: "ایمیل حساب گوگل تأیید نشده است.",
  google_profile: "ساخت پروفایل با گوگل انجام نشد.",
  google_persistence: "ذخیره اطلاعات ورود انجام نشد. کمی بعد دوباره تلاش کنید.",
  google_session: "نشست ورود ساخته نشد. دوباره تلاش کنید.",
  google_failed: "ورود با گوگل انجام نشد. دوباره تلاش کنید.",
  google_already_linked: "این حساب گوگل به حساب کاربری دیگری وصل است.",
  google_profile_has_link: "برای این حساب قبلاً یک گوگل ثبت شده است.",
};

export function HomeShell({
  initialDestinationId,
  initialAuthMode,
}: {
  /**
   * The section a route of its own opens, for the pages that are a section of this
   * shell rather than a tab of it. `/login` and `/signup` are the two: their path
   * already names the form, so the state is seeded from it on the first render and
   * the mount effect leaves the query alone.
   */
  initialDestinationId?: string;
  /** The form an auth route opens on. Only meaningful with the profile section. */
  initialAuthMode?: ProfileMode;
} = {}) {
  const router = useRouter();
  const isDesktop = useIsDesktop();
  const { isConfigured: recaptchaEnabled, execute: executeRecaptcha } =
    useRecaptcha();
  const initialDestination =
    initialDestinationId !== undefined
      ? [...SIDEBAR_DESTINATIONS, ...SIDEBAR_FOOTER_ACTIONS].find(
          (item) => item.id === initialDestinationId,
        )
      : undefined;
  const [activeTab, setActiveTab] = useState<FooterTab>(
    initialDestination?.tab ?? "home",
  );
  // Which sidebar row is highlighted. Kept rather than derived from `activeTab` and
  // `activePanel`, because those two do not identify a destination on their own: the
  // profile section is reached by two of the rows and they differ only by panel.
  const [activeSidebarDestinationId, setActiveSidebarDestinationId] = useState(
    initialDestination?.id ?? SIDEBAR_DESTINATIONS[0].id,
  );
  const [profileMode, setProfileMode] = useState<ProfileMode>(
    initialAuthMode ?? "login",
  );
  const [activePanel, setActivePanel] = useState<ProfilePanel>(
    initialDestination?.panel ?? "overview",
  );
  const [homePanel, setHomePanel] = useState<HomePanel>("menu");
  const [profileName, setProfileName] = useState("");
  // Permanent per-account Elo key. Null for guests, who are keyed by their browser.
  const [ratingKey, setRatingKey] = useState<string | null>(null);
  // One Elo per time-control category (bullet/blitz/rapid/daily), as chess.com
  // shows them on the profile; empty until the ratings fetch answers.
  const [ratingCategories, setRatingCategories] = useState<RatingCategoryStat[]>([]);
  /**
   * False until the ratings fetch has answered at all, once: the distinction the
   * new-account test below needs. An untouched list is indistinguishable from a
   * failed read, and asking an established player "how strong are you" on the
   * strength of a missing network answer would be worse than not asking.
   */
  const [ratingSummaryLoaded, setRatingSummaryLoaded] = useState(false);
  /** How many times other users have visited the signed-in player's profile. */
  const [profileViewCount, setProfileViewCount] = useState(0);
  /**
   * Counts the re-reads of the summary above, so it can be read again without the
   * sign-in state or the name changing — a game scored in another tab, or a room
   * that settled after its player had already left it, moves the numbers in the
   * database while this page sits on the answer it took at mount.
   */
  const [ratingSummaryRefreshTick, setRatingSummaryRefreshTick] = useState(0);
  /** When the last re-read was asked for: one arrival at the page is one read. */
  const ratingSummaryRefreshedAt = useRef(0);
  // The uploaded-avatar counter. The store keeps the picture behind one
  // deterministic URL, so only the cache-busting stamp that follows an upload
  // needs to live here; every face on the page reads the same URL.
  const [avatarVersion, setAvatarVersion] = useState(0);
  // The name this browser plays under: the account's own, or the guest name that
  // was generated and persisted the first time it needed one. Read after mount,
  // because a name read during the server render would not match the one the
  // client then reads and the row would not survive hydration.
  const [guestName, setGuestName] = useState("");
  const [isLevelPromptOpen, setIsLevelPromptOpen] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isGuestMode, setIsGuestMode] = useState(false);
  const [draftName, setDraftName] = useState("");
  /**
   * The live answer to "is this name free?", asked for the register tab only.
   *
   * Idle until the name clears three characters, because less than that is a length
   * error the submit handler would raise anyway. Taken carries the three renames the
   * server proposes, and picking one replaces the draft and re-checks it.
   */
  const [usernameCheckStatus, setUsernameCheckStatus] =
    useState<UsernameCheckStatus>("idle");
  const [usernameSuggestions, setUsernameSuggestions] = useState<string[]>([]);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  /** A Google-created account has no password yet, so the same row offers to set one. */
  const [hasPassword, setHasPassword] = useState(true);
  /** The signed-in account's verified phone, masked; null when it has none. */
  const [maskedPhone, setMaskedPhone] = useState<string | null>(null);
  /** The attach-Gmail-or-phone prompt, opened from a notice or a notification. */
  const [accountLinkOpen, setAccountLinkOpen] = useState(false);
  const [friends, setFriends] = useState<string[]>([]);
  // When the signed-in account joined. Read with the friends overview, which is the
  // response already carrying the account's own facts home.
  const [joinedAt, setJoinedAt] = useState<number | null>(null);
  // Who may see this account's online dot, as the profile store holds it. The
  // friends overview carries the stored stance home, so the panel reads what is
  // saved rather than what this browser last wrote.
  const [presenceVisibility, setPresenceVisibility] = useState<
    "everyone" | "friends" | "nobody"
  >("everyone");
  // Who may read this account's games, stored beside presence but answered by
  // the history route rather than the online dot.
  const [gameHistoryVisibility, setGameHistoryVisibility] = useState<
    "everyone" | "friends" | "nobody"
  >("everyone");
  const [incomingRequests, setIncomingRequests] = useState<string[]>([]);
  const [outgoingRequests, setOutgoingRequests] = useState<string[]>([]);
  const [incomingRequestCount, setIncomingRequestCount] = useState(0);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [notificationUnreadCount, setNotificationUnreadCount] = useState(0);
  const seenNotificationIds = useRef<Set<string> | null>(null);
  const [friendPresence, setFriendPresence] = useState<FriendPresenceItem[]>(
    [],
  );
  const [incomingGameInvites, setIncomingGameInvites] = useState<
    GameInviteItem[]
  >([]);
  const [friendSearchQuery, setFriendSearchQuery] = useState("");  const [friendSearchResults, setFriendSearchResults] = useState<
    Array<{ username: string; relation: FriendRelation }>
  >([]);
  const [friendsLoading, setFriendsLoading] = useState(false);
  const [isInviteActionLoading, setIsInviteActionLoading] = useState(false);
  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const [selectedInviteFriendUsername, setSelectedInviteFriendUsername] =
    useState("");
  const [selectedInviteTimeControlId, setSelectedInviteTimeControlId] =
    useState<string>(FRIEND_INVITE_TIME_OPTIONS[0]?.id ?? "10-2");
  const [isStartingOnline, setIsStartingOnline] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [storageReady, setStorageReady] = useState(false);
  const [selectedTimeControlId, setSelectedTimeControlId] = useState<string>(
    ONLINE_TIME_CONTROL_DEFAULT_ID,
  );
  // Which family of tiles a phone's pool picked last. The pool row holds two
  // families — the clock pools and the Daily days — and lit tiles from both at
  // once said nothing; only the one the clicker just picked is alive. (`quick`
  // also seeds the mount, where the default control starts lit.)
  const [lastMobileTileKind, setLastMobileTileKind] = useState<
    "quick" | "daily"
  >("quick");
  const [isTimeControlOptionsOpen, setIsTimeControlOptionsOpen] =
    useState(false);
  /**
   * The tile pressed while the strength question may be open, so the game that starts
   * once the question is answered is the one that was chosen. Null when no tile is
   * waiting on the question.
   */
  const [pendingTimeControlId, setPendingTimeControlId] = useState<
    string | null
  >(null);
  /**
   * The custom clock waiting on the strength question, for the same reason as the tile
   * id above: the question interrupts the click, and what comes after it must be the
   * game that was clicked rather than the last quick pool.
   */
  const [pendingLobbyTimeControl, setPendingLobbyTimeControl] = useState<{
    minutes: number;
    increment: number;
    /**
     * Which lobby the game that was interrupted belongs in, held with the clock so the
     * question resuming afterwards still opens the game that was asked for. The clock
     * alone would not say: a three-day control is only ever a correspondence game, but
     * a one-day custom game is not, and a custom game chosen on the quick tab has to
     * land in the fast lobby.
     */
    correspondence?: boolean;
  } | null>(null);
  /**
   * Which of the three ways to find an opponent is showing.
   *
   * Held here rather than inside the lobby panel because the polling loop is here and
   * must not read a list that is off screen. Tabs that could each own their own list
   * would keep answering for the other one's data.
   */
  const [lobbyTab, setLobbyTab] = useState<LobbyTab>("quick");
  /**
   * Whether the custom sliders are showing, held here because creating a game closes
   * them: the game lands in the lobby tab, so leaving the panel open behind it would
   * hide a control that no longer has anything in front of it.
   */
  const [isCustomGameOpen, setIsCustomGameOpen] = useState(false);
  const [lobbyGames, setLobbyGames] = useState<LobbyGame[]>([]);
  /**
   * One lobby list for everything: the ten-minute games waiting for somebody at a
   * board tonight and the ten-day games waiting for somebody to come back. The reader
   * we lost used to split them across two tabs; the reader kept merged them, because
   * the daily request somebody posts from the quick tab should be findable under the
   * same tab everything else waits in.
   */
  const [isLobbyLoading, setIsLobbyLoading] = useState(false);
  /**
   * The correspondence pool whose tile is lit. Local, because a pool is only a choice
   * until it is pressed and pressing it creates the game, so there is no moment where
   * "the pool I picked" is a fact worth keeping between visits.
   */
  const [selectedCorrespondencePoolId, setSelectedCorrespondencePoolId] =
    useState(CORRESPONDENCE_TIME_OPTIONS[2].id);
  /** The row a join is in flight for, so only that row reads as busy. */
  const [joiningLobbyRoomId, setJoiningLobbyRoomId] = useState<string | null>(
    null,
  );
  /** The row a withdrawal is in flight for, for the same reason. */
  const [cancellingLobbyRoomId, setCancellingLobbyRoomId] = useState<
    string | null
  >(null);

  const clearAuthState = useCallback((message?: string) => {
    clearClientEntitlements();
    localStorage.removeItem(PROFILE_USERNAME_STORAGE_KEY);
    clearAllStoredSessions();
    void fetch("/api/auth/session", { method: "DELETE" }).catch(() => {});
    setIsAuthenticated(false);
    setProfileName("");
    setDraftName("");
    setFriends([]);
    setJoinedAt(null);
    setPresenceVisibility("everyone");
    setGameHistoryVisibility("everyone");
    setHasPassword(true);
    setMaskedPhone(null);
    setAccountLinkOpen(false);
    setIncomingRequests([]);
    setOutgoingRequests([]);
    setIncomingRequestCount(0);
    setFriendPresence([]);
    setIncomingGameInvites([]);
    setIsInviteModalOpen(false);
    setSelectedInviteFriendUsername("");
    setNotifications([]);
    setNotificationUnreadCount(0);
    setHomePanel("menu");
    setActivePanel("overview");
    setFriendSearchQuery("");
    setFriendSearchResults([]);
    setIsGuestMode(false);
    if (message) {
      showAppToast(message);
    }
  }, []);

  const loadFriendsOverview = useCallback(
    async (username: string, silent = false): Promise<boolean> => {
      const normalized = username.trim();
      if (!normalized) {
        return false;
      }

      try {
        const response = await fetch(
          `/api/profile?action=friendsOverview&username=${encodeURIComponent(normalized)}`,
        );
        const payload = await parseJsonSafe(response);
        if (!response.ok) {
          if (payload.error?.code === "USER_NOT_FOUND") {
            clearAuthState("برای ادامه دوباره وارد حساب کاربری شوید.");
            return false;
          }
          if (!silent) {
            showAppToast(
              payload.error?.message ?? "دریافت لیست دوستان انجام نشد.",
            );
          }
          return false;
        }

        setFriends(payload.friends ?? []);
        const fallbackPresence = (payload.friends ?? []).map((username) => ({
          username,
          online: false,
        }));
        setFriendPresence(payload.friendPresence ?? fallbackPresence);
        setIncomingRequests(payload.incomingRequests ?? []);
        setOutgoingRequests(payload.outgoingRequests ?? []);
        setIncomingGameInvites(payload.incomingGameInvites ?? []);
        setIncomingRequestCount(payload.incomingCount ?? 0);
        setJoinedAt(
          typeof payload.joinedAt === "number" ? payload.joinedAt : null,
        );
        if (typeof payload.hasPassword === "boolean") {
          setHasPassword(payload.hasPassword);
        }
        setMaskedPhone(typeof payload.phone === "string" ? payload.phone : null);
        if (
          payload.presenceVisibility === "everyone" ||
          payload.presenceVisibility === "friends" ||
          payload.presenceVisibility === "nobody"
        ) {
          setPresenceVisibility(payload.presenceVisibility);
        }
        if (
          payload.gameHistoryVisibility === "everyone" ||
          payload.gameHistoryVisibility === "friends" ||
          payload.gameHistoryVisibility === "nobody"
        ) {
          setGameHistoryVisibility(payload.gameHistoryVisibility);
        }
        return true;
      } catch {
        if (!silent) {
          showAppToast("خطا در دریافت اطلاعات دوستان.");
        }
        return false;
      }
    },
    [clearAuthState],
  );

  const loadNotifications = useCallback(
    async (username: string, silent = false): Promise<boolean> => {
      const normalized = username.trim();
      if (!normalized) {
        return false;
      }

      try {
        const response = await fetch(
          `/api/profile?action=notifications&username=${encodeURIComponent(normalized)}`,
        );
        const payload = await parseJsonSafe(response);
        if (!response.ok) {
          // The notifications route answers 401 only when there is no player
          // session behind the stored username. Left alone, a tab whose session
          // expired keeps asking with that stale name — the old three-second
          // poll did exactly that for as long as the tab stayed open. Clearing
          // the local account is both the honest answer and what stops it.
          if (response.status === 401 || payload.error?.code === "USER_NOT_FOUND") {
            clearAuthState("برای ادامه دوباره وارد حساب کاربری شوید.");
            return false;
          }
          if (!silent) {
            showAppToast(
              payload.error?.message ?? "دریافت نوتیف‌ها انجام نشد.",
            );
          }
          return false;
        }

        const nextNotifications: NotificationItem[] =
          payload.notifications ?? [];
        const seen = seenNotificationIds.current;
        if (seen !== null) {
          const fresh = nextNotifications.filter(
            (notification) => !notification.read && !seen.has(notification.id),
          );
          if (fresh.length > 0) {
            // One chime for the poll, however many notifications landed in it: a
            // burst of three sounds would read as an error.
            playSound("notification");
            const freshRequest = fresh.find(
              (notification) =>
                notification.type === "friend_request_received",
            );
            if (freshRequest) {
              showAppToast(freshRequest.message, "info");
            }
          }
        }
        seenNotificationIds.current = new Set(
          nextNotifications.map((notification) => notification.id),
        );
        setNotifications(nextNotifications);
        setNotificationUnreadCount(payload.unreadCount ?? 0);

        // The account-completion prompt shows once per session, on the first
        // poll that finds the notice unread; the notice itself stays in the
        // list until Gmail or a phone is attached.
        const needsLink = nextNotifications.some(
          (notification) =>
            notification.type === "account_link_required" && !notification.read,
        );
        if (needsLink) {
          const promptKey = `account-link-prompt:${normalized.toLowerCase()}`;
          let alreadyShown = false;
          try {
            alreadyShown = sessionStorage.getItem(promptKey) === "1";
          } catch {
            // Storage can be denied; showing the prompt every poll would be
            // worse than showing it once too often, so treat it as shown.
            alreadyShown = true;
          }
          if (!alreadyShown) {
            try {
              sessionStorage.setItem(promptKey, "1");
            } catch {
              // ignored, as above
            }
            setAccountLinkOpen(true);
          }
        }
        return true;
      } catch {
        if (!silent) {
          showAppToast("خطا در دریافت نوتیف‌ها.");
        }
        return false;
      }
    },
    [clearAuthState],
  );

  const searchUsers = useCallback(
    async (
      username: string,
      query: string,
      signal?: AbortSignal,
    ): Promise<boolean> => {
      const normalizedUsername = username.trim();
      const normalizedQuery = query.trim();
      if (!normalizedUsername || normalizedQuery.length < 2) {
        setFriendSearchResults([]);
        return false;
      }

      try {
        const response = await fetch(
          `/api/profile?action=searchUsers&username=${encodeURIComponent(normalizedUsername)}&query=${encodeURIComponent(normalizedQuery)}`,
          { signal },
        );
        const payload = await parseJsonSafe(response);
        if (!response.ok) {
          showAppToast(
            payload.error?.message ?? "جستجوی کاربران انجام نشد.",
          );
          return false;
        }

        setFriendSearchResults(payload.users ?? []);
        return true;
      } catch {
        return false;
      }
    },
    [],
  );

  /**
   * Opens the section named in the address.
   *
   * The rail appears on more than one page now, and the pages other than this one hold
   * none of the state it needs. Rather than duplicate the section switching, the rail
   * over there navigates here with `?tab=`, and this reads it. Read once on mount from
   * `window.location` rather than through `useSearchParams`, because that hook forces
   * this page into a Suspense boundary to be rendered at all, and the address only ever
   * changes by arriving here afresh.
   */
  useEffect(() => {
    // `/login` and `/signup` are pages of their own: their path already names the
    // form, and the state was seeded from that before the first paint. Reading the
    // query here would let a stale `?tab=` from a copied link pull the reader off
    // the form the route promised.
    if (initialDestinationId !== undefined) {
      return;
    }

    const params = new URLSearchParams(window.location.search);
    const tab = params.get("tab");
    const panel = params.get("panel");
    const auth = params.get("auth");

    // The footer's own destinations are not in the rail's list, but they arrive
    // through the same address (`?tab=notifications`) when the rail on another page
    // sends the reader here, so both lists answer the lookup.
    const allDestinations = [...SIDEBAR_DESTINATIONS, ...SIDEBAR_FOOTER_ACTIONS];
    const destination = allDestinations.find((item) => item.id === tab);
    if (destination) {
      setActiveSidebarDestinationId(destination.id);
      setActiveTab(destination.tab);
      if (destination.tab === "profile") {
        // A panel in the address is how a link opens one particular view of the
        // profile — the settings page's «مدیریت حساب» is one. Only the profile tab
        // takes it: the bell carries its own panel, and a stale `panel` left in the
        // address must not reopen the account form over it. It is checked against
        // the real panels rather than trusted: the address is editable.
        const requested =
          destination.id === "profile" &&
          panel &&
          PROFILE_PANELS.includes(panel as ProfilePanel)
            ? (panel as ProfilePanel)
            : destination.panel ?? "overview";
        setActivePanel(requested);
        try {
          localStorage.setItem("chill-home-panel", requested);
        } catch {}
      }
      try {
        localStorage.setItem("chill-home-destination", destination.id);
      } catch {}
    } else {
      // Refresh on a section that never made it into the address (or one reached
      // without a tab param) still lands where the reader was, not on home.
      try {
        const storedDestination = localStorage.getItem("chill-home-destination");
        const storedPanel = localStorage.getItem("chill-home-panel");
        const fallback = allDestinations.find(
          (item) => item.id === storedDestination,
        );
        if (fallback) {
          setActiveSidebarDestinationId(fallback.id);
          setActiveTab(fallback.tab);
          if (fallback.tab === "profile") {
            setActivePanel((storedPanel as ProfilePanel) ?? fallback.panel ?? "overview");
          }
        }
      } catch {}
    }

    // Which form the sign-in box opens on. Only meaningful with the profile section,
    // where the form lives; anywhere else there is no form to open.
    if (auth === "register" || auth === "login") {
      setProfileMode(auth);
      setPassword("");
      setConfirmPassword("");
    }
  }, [initialDestinationId]);

  useEffect(() => {
    const stored =
      localStorage.getItem(PROFILE_USERNAME_STORAGE_KEY)?.trim() ?? "";
    if (!stored) {
      return;
    }
    setProfileName(stored);
    setDraftName(stored);
    setIsAuthenticated(true);
  }, []);

  /**
   * An account that is already signed in has nothing to do on an auth form.
   *
   * `/login` and `/signup` are for arriving, so a signed-in visitor is sent back to
   * the local `next` the link asked for, or to the profile tab. The check is by path
   * rather than by the `auth` query: the same form is also a panel of the home page,
   * and a signed-in reader is allowed to be there.
   */
  useEffect(() => {
    if (!isAuthenticated) {
      return;
    }
    const path = window.location.pathname.replace(/\/+$/, "");
    if (path === "/login" || path === "/signup") {
      const requested = new URLSearchParams(window.location.search).get("next");
      // A local path only: a login link must not become an open redirect.
      const next =
        requested && requested.startsWith("/") && !requested.startsWith("//")
          ? requested
          : null;
      router.replace(next ?? "/?tab=profile");
    }
  }, [isAuthenticated, router]);

  /**
   * The tail of a Google sign-in.
   *
   * The callback redirects here with `auth=google` and the session cookie set; the
   * name is read back from the server rather than put in the URL, so a copied link
   * cannot sign anyone in. The error branch is the same redirect shape with
   * `auth_error`, and both are removed from the address once handled.
   */
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const auth = params.get("auth");
    const authError = params.get("auth_error");

    if (authError) {
      setActiveTab("profile");
      setActivePanel("overview");
      showAppToast(
        GOOGLE_AUTH_ERROR_MESSAGES[authError] ??
          "ورود با گوگل انجام نشد. دوباره تلاش کنید.",
      );
      params.delete("auth_error");
      const query = params.toString();
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
      );
      return;
    }

    if (auth === "google-linked") {
      // The Google identity was attached to the account already signed in;
      // the session did not change, only the account's links did.
      showAppToast("Gmail به حساب شما اضافه شد.");
      const linkedName = localStorage.getItem(PROFILE_USERNAME_STORAGE_KEY) ?? "";
      if (linkedName) {
        void loadNotifications(linkedName, true);
      }
      params.delete("auth");
      const query = params.toString();
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
      );
      return;
    }

    if (auth !== "google") {
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/auth/session", { cache: "no-store" });
        if (!response.ok) {
          if (!cancelled) {
            showAppToast("نشست ورود پیدا نشد. دوباره با گوگل وارد شوید.");
          }
          return;
        }
        const payload = (await response.json()) as { username?: unknown };
        const username =
          typeof payload.username === "string" ? payload.username.trim() : "";
        if (!username || cancelled) {
          return;
        }

        clearClientEntitlements();
        localStorage.setItem(PROFILE_USERNAME_STORAGE_KEY, username);
        setProfileName(username);
        setDraftName(username);
        setIsAuthenticated(true);
        setIsGuestMode(false);
        setPassword("");
        setConfirmPassword("");
        setActiveTab("profile");
        setActivePanel("overview");
        const destination = SIDEBAR_DESTINATIONS.find(
          (item) =>
            item.tab === "profile" && (item.panel ?? "overview") === "overview",
        );
        if (destination) {
          setActiveSidebarDestinationId(destination.id);
        }
        await Promise.all([
          loadFriendsOverview(username, true),
          loadNotifications(username, true),
        ]);
        if (!cancelled) {
          showAppToast("با موفقیت با گوگل وارد شدید.");
        }
      } catch {
        if (!cancelled) {
          showAppToast("خطا در دریافت نشست ورود.");
        }
      } finally {
        if (!cancelled) {
          params.delete("auth");
          const query = params.toString();
          window.history.replaceState(
            null,
            "",
            `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [loadFriendsOverview, loadNotifications]);

  useEffect(() => {
    setGuestName(getGuestName());
  }, []);

  /**
   * Asks for the summary behind the Elo cards again.
   *
   * The read below runs on sign-in and on the name, and on nothing else — so a
   * game scored while this page was open, or a room whose clock settled after its
   * player had already left it, left the cards on the number they carried at
   * mount. Coming back to the tab and opening the profile panel are the two
   * moments a player looks at them. One read per arrival rather than per event:
   * focus and visibilitychange both fire for the same switch, and a bfcache
   * restore answers pageshow as well.
   */
  const refreshRatingSummary = useCallback(() => {
    const now = Date.now();
    if (now - ratingSummaryRefreshedAt.current < 1500) return;
    ratingSummaryRefreshedAt.current = now;
    setRatingSummaryRefreshTick((tick) => tick + 1);
  }, []);

  // Fetch the signed-in player's rating key. The username is the only identity
  // the profile layer exposes, so the key is looked up from it; it is stable
  // across renames, unlike the username itself.
  useEffect(() => {
    // Stamped here so the first read of a page is also the arrival it counts:
    // without it the panel effect below would pay for a second identical round
    // trip the moment the shell mounts already sitting on the profile tab.
    ratingSummaryRefreshedAt.current = Date.now();
    const username = profileName.trim();
    if (!isAuthenticated || !username) {
      setRatingKey(null);
      setRatingCategories([]);
      setRatingSummaryLoaded(false);
      setProfileViewCount(0);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(
          `/api/profile/rating?username=${encodeURIComponent(username)}`,
        );
        if (!response.ok) {
          console.warn(
            "[ratings] profile summary answered",
            response.status,
            username,
          );
          return;
        }
        const payload = await response.json();
        if (cancelled) return;
        if (payload?.ratingKey) {
          setRatingKey(payload.ratingKey);
        } else {
          // A signed-in profile without a key is what turns every game played
          // from here into a guest's: the cards stay seeded and the seat does too.
          console.warn(
            "[ratings] signed-in profile answered with no rating key:",
            username,
          );
        }
        setProfileViewCount(Number(payload?.views) || 0);
        if (Array.isArray(payload?.categories)) {
          setRatingCategories(
            payload.categories.filter((entry: { category?: unknown }) =>
              RATING_CATEGORY_IDS.includes(entry?.category as RatingCategory),
            ),
          );
        }
        // The answer landmark, seen or minus: either way the not-new test can
        // now be trusted rather than guessed at.
        setRatingSummaryLoaded(true);
      } catch (cause) {
        // Ratings are optional: without the key the player is simply keyed as a guest.
        console.warn("[ratings] profile summary read errored:", cause);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, profileName, ratingSummaryRefreshTick]);

  // The same read again whenever the player comes back to this document — a tab
  // switch, a window focus, or the history navigation that restores the page from
  // the bfcache with all of its state, and therefore all of its staleness, intact.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshRatingSummary();
    };
    window.addEventListener("focus", refreshRatingSummary);
    window.addEventListener("pageshow", refreshRatingSummary);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", refreshRatingSummary);
      window.removeEventListener("pageshow", refreshRatingSummary);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refreshRatingSummary]);

  // And when the panel the cards live in is the one being looked at, which is the
  // only place a stale number is ever noticed.
  useEffect(() => {
    if (activeTab !== "profile") return;
    refreshRatingSummary();
  }, [activeTab, refreshRatingSummary]);

  /**
   * The account's Elo key, fetched on demand rather than read from state.
   *
   * `isAuthenticated` turns true from localStorage the moment the shell mounts,
   * while the key only arrives over the lookup above. A signed-in player who starts
   * a game inside that window would have their seat recorded under the browser's
   * guest id — which is a history only their own browser can see, silently blank on
   * their public profile. Every room-writing action below awaits this instead of
   * trusting the state: it returns instantly once the key is known, and pays one
   * round trip only when the click beat the lookup.
   */
  const ensureRatingKey = useCallback(async (): Promise<string | null> => {
    if (!isAuthenticated) {
      // The shell thinks it is signed out while the browser still holds a name:
      // a tab that was open when another one logged out, or a session entered as
      // a guest with the account's own name in the box. The game about to start
      // is then filed under the browser id, which no profile of theirs will read.
      if (localStorage.getItem(PROFILE_USERNAME_STORAGE_KEY)?.trim()) {
        console.warn(
          "[ratings] signed out with a stored profile name; this game will be seated as a guest",
        );
      }
      return null;
    }
    const username = profileName.trim();
    if (!username) return null;
    if (ratingKey) return ratingKey;
    const fetched = await fetchRatingKey(username);
    if (fetched) {
      // Keep the state in step: the strength prompt reads its key from state, so
      // a key fetched only for this room write would still seed the answer as a
      // guest if the prompt opened before the summary read had landed.
      setRatingKey(fetched);
    }
    return fetched;
  }, [isAuthenticated, profileName, ratingKey]);

  /**
   * Opens the strength question once the answer has somewhere to land.
   *
   * A freshly registered account can reach the first clock before the rating
   * summary read has returned the key, and the prompt seeds whichever player it
   * is given. Asking for the key first is what makes that seed the account's
   * rather than the browser's guest id.
   */
  const openLevelPrompt = useCallback(async () => {
    if (isAuthenticated) {
      const key = ratingKey ?? (await ensureRatingKey());
      if (!key) {
        // The prompt seeds the answer against whoever it is given. Without the
        // account's key it would seed the browser's guest id and the account would
        // still start at the default rating, so the question is not asked at all
        // rather than asked against the wrong player.
        showAppToast("شناسهٔ حساب دریافت نشد. دوباره تلاش کنید.");
        return;
      }
    }
    setIsLevelPromptOpen(true);
  }, [ensureRatingKey, isAuthenticated, ratingKey]);

  /**
   * Reads the rating summary now and says whether the account has any rated games.
   *
   * The mount-time read can still be in flight when a player who just logged in
   * presses a clock. Waiting for it here is what keeps the first game of a
   * zero-game account from skipping the strength question; `null` means the read
   * failed, and an established player is not interrogated on a missing answer.
   */
  const fetchRatingSummaryNow = useCallback(async (): Promise<boolean | null> => {
    const username = profileName.trim();
    if (!isAuthenticated || !username) return null;
    try {
      const response = await fetch(
        `/api/profile/rating?username=${encodeURIComponent(username)}`,
      );
      if (!response.ok) return null;
      const payload = await response.json();
      if (payload?.ratingKey) {
        setRatingKey(payload.ratingKey);
      }
      setProfileViewCount(Number(payload?.views) || 0);
      const categories = Array.isArray(payload?.categories)
        ? payload.categories.filter((entry: { category?: unknown }) =>
            RATING_CATEGORY_IDS.includes(entry?.category as RatingCategory),
          )
        : [];
      setRatingCategories(categories);
      setRatingSummaryLoaded(true);
      return categories.some(
        (entry: RatingCategoryStat) => entry.gamesPlayed > 0,
      );
    } catch {
      return null;
    }
  }, [isAuthenticated, profileName]);

  const handleUsernameChanged = useCallback(
    (newName: string) => {
      localStorage.setItem(PROFILE_USERNAME_STORAGE_KEY, newName);
      setProfileName(newName);
      setDraftName(newName);
      setActivePanel("overview");
      void loadFriendsOverview(newName, true);
      void loadNotifications(newName, true);
      showAppToast(`نام کاربری به «${newName}» تغییر کرد.`);
    },
    [loadFriendsOverview, loadNotifications],
  );

  /**
   * Writes the presence stance through the same action-dispatch the rest of the
   * profile writes use, then keeps the value the server echoed back — the shown
   * state is what the store holds, not what the click asked for.
   */
  const handlePresenceVisibilityChange = useCallback(
    async (visibility: "everyone" | "friends" | "nobody") => {
      setPresenceVisibility(visibility);
      try {
        const response = await fetch("/api/profile?action=update-presence", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            username: profileName.trim(),
            visibility,
          }),
        });
        const payload = await parseJsonSafe(response) as {
          user?: {
            username: string;
            presenceVisibility?: "everyone" | "friends" | "nobody";
          };
          error?: { code?: string; message?: string };
        };
        if (!response.ok) {
          showAppToast(payload.error?.message ?? "ثبت وضعیت حضور انجام نشد.");
          setPresenceVisibility((current) =>
            current === visibility ? visibility : current,
          );
          return;
        }
        if (
          payload.user?.presenceVisibility === "everyone" ||
          payload.user?.presenceVisibility === "friends" ||
          payload.user?.presenceVisibility === "nobody"
        ) {
          setPresenceVisibility(payload.user.presenceVisibility);
        }
        showAppToast("وضعیت حضور به‌روزرسانی شد.");
      } catch {
        showAppToast("خطا در ثبت وضعیت حضور.");
      }
    },
    [profileName],
  );

  /**
   * Writes the game-history stance through the profile action dispatch and
   * keeps the server's echo, the same way the presence row does.
   */
  const handleGameHistoryVisibilityChange = useCallback(
    async (visibility: "everyone" | "friends" | "nobody") => {
      const previous = gameHistoryVisibility;
      setGameHistoryVisibility(visibility);
      try {
        const response = await fetch(
          "/api/profile?action=update-game-history-visibility",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              username: profileName.trim(),
              visibility,
            }),
          },
        );
        const payload = (await parseJsonSafe(response)) as {
          user?: {
            username: string;
            gameHistoryVisibility?: "everyone" | "friends" | "nobody";
          };
          error?: { code?: string; message?: string };
        };
        if (!response.ok) {
          showAppToast(
            payload.error?.message ?? "ثبت وضعیت تاریخچه بازی‌ها انجام نشد.",
          );
          setGameHistoryVisibility(previous);
          return;
        }
        if (
          payload.user?.gameHistoryVisibility === "everyone" ||
          payload.user?.gameHistoryVisibility === "friends" ||
          payload.user?.gameHistoryVisibility === "nobody"
        ) {
          setGameHistoryVisibility(payload.user.gameHistoryVisibility);
        }
        showAppToast("وضعیت تاریخچه بازی‌ها به‌روزرسانی شد.");
      } catch {
        setGameHistoryVisibility(previous);
        showAppToast("خطا در ثبت وضعیت تاریخچه بازی‌ها.");
      }
    },
    [gameHistoryVisibility, profileName],
  );

  useEffect(() => {
    let cancelled = false;

    void profileStorageIsReady().then((ready) => {
      if (!cancelled) {
        setStorageReady(ready);
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isAuthenticated || !profileName.trim()) {
      setFriends([]);
      setFriendPresence([]);
      setIncomingRequests([]);
      setOutgoingRequests([]);
      setIncomingRequestCount(0);
      setIncomingGameInvites([]);
      setNotifications([]);
      setNotificationUnreadCount(0);
      seenNotificationIds.current = null;
      setIsInviteModalOpen(false);
      setSelectedInviteFriendUsername("");
      setHomePanel("menu");
      return;
    }
    void loadFriendsOverview(profileName, true);
    void loadNotifications(profileName, true);
  }, [isAuthenticated, loadFriendsOverview, loadNotifications, profileName]);

  // The reads that used to run every three seconds, now every ten and only while
  // the tab is on screen. Ten keeps an invite or a friend request prompt without
  // the old rate; the effect above fills the panel on mount, and the return to
  // the tab is where a hidden spell is paid for rather than every interval during
  // it.
  useVisiblePoll(
    () =>
      Promise.all([
        loadFriendsOverview(profileName, true),
        loadNotifications(profileName, true),
      ]),
    10_000,
    { enabled: isAuthenticated && Boolean(profileName.trim()) },
  );

  useEffect(() => {
    if (
      !isAuthenticated ||
      !profileName.trim() ||
      friendSearchQuery.trim().length < 2
    ) {
      setFriendSearchResults([]);
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => {
      void searchUsers(profileName, friendSearchQuery, controller.signal);
    }, 250);

    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [friendSearchQuery, isAuthenticated, profileName, searchUsers]);

  /** The typed query already fetches itself on a delay; Enter or the lens asks
      for it immediately, without waiting for that 250 ms to run out. */
  const submitFriendSearch = useCallback(() => {
    const query = friendSearchQuery.trim();
    if (!isAuthenticated || !profileName.trim() || query.length < 2) {
      return;
    }
    void searchUsers(profileName, query);
  }, [friendSearchQuery, isAuthenticated, profileName, searchUsers]);

  useEffect(() => {
    if (activeTab !== "home") {
      setHomePanel("menu");
      setIsTimeControlOptionsOpen(false);
    }
  }, [activeTab]);

  useEffect(() => {
    const saved =
      localStorage.getItem(ONLINE_TIME_CONTROL_STORAGE_KEY)?.trim() ?? "";
    if (!saved) {
      setSelectedTimeControlId(ONLINE_TIME_CONTROL_DEFAULT_ID);
      return;
    }
    const exists = ONLINE_TIME_CONTROL_OPTIONS.some(
      (option) => option.id === saved,
    );
    if (exists) {
      setSelectedTimeControlId(saved);
    } else {
      setSelectedTimeControlId(ONLINE_TIME_CONTROL_DEFAULT_ID);
    }
  }, []);

  /**
   * Opens a quick match at a time control.
   *
   * The time control is passed in rather than read from state, because the tile that
   * was just pressed is the choice, and the state it writes to has not been committed
   * yet on this render. A blank argument falls back to the remembered choice, which is
   * what the level prompt path does once it resumes.
   */
  /**
   * A refusal that names the game already open.
   *
   * The same answer the stored-seat check gives before a request, but from the
   * server, so it also catches a seat this browser never stored (another
   * device, cleared storage). Returns true when it has handled the error.
   */
  const followOpenGame = (error: unknown): boolean => {
    if (!(error instanceof ChessApiError) || error.code !== "ALREADY_IN_GAME") return false;
    const roomId = typeof error.details?.roomId === "string" ? error.details.roomId : null;
    showAppToast("شما از قبل یک بازی باز داشتید؛ به همان بازی برگشتید.");
    if (roomId) router.push(`/online?room=${roomId}`);
    return true;
  };

  const startOnlineGame = async (timeControlId?: string) => {
    const selectedTimeControl =
      ONLINE_TIME_CONTROL_OPTIONS.find(
        (option) =>
          option.id ===
          (timeControlId ?? pendingTimeControlId ?? selectedTimeControlId),
      ) ?? ONLINE_TIME_CONTROL_OPTIONS[0];
    // A guest with no chosen name still needs to look like a distinct person in
    // the player bar, so they get the persisted "Guest-XXXXXX" identity rather than
    // a bare "Guest" that every other guest also shows.
    const preferredName = profileName.trim() || getGuestName();
    setIsStartingOnline(true);
    dismissAppToast();
    try {
      // A running game comes first. Opening a second search while it still
      // runs would leave it waiting on a player who walked away from it. The
      // server refuses that authoritatively with ALREADY_IN_GAME and names the room
      // (`followOpenGame` resumes it below); deciding it here from a snapshot
      // raced with the game finishing between the check and the create, which
      // sent the player into an old finished game instead of a new search.
      // A waiting room is not kept: the new search supersedes it on the server,
      // and this click is the player choosing to start again.
      // Only the newest few are checked: old keys whose room is gone are
      // cleared as they are found, and a storage full of dead seats must not
      // turn one click into a dozen requests.
      for (const stored of listStoredSessions().slice(0, 5)) {
        try {
          const { snapshot } = await fetchRoom(stored.roomId, stored.session.token);
          const botGame = Boolean(
            snapshot.players.white?.isBot || snapshot.players.black?.isBot,
          );
          if (botGame) continue;
          if (snapshot.status === "active" || snapshot.status === "waiting") continue;
          clearStoredSession(stored.roomId);
        } catch (error: unknown) {
          // A room the server says is gone will never be resumed, and a refused
          // token will keep being refused; a network failure might not, so it is
          // the only answer that leaves the seat in storage.
          if (
            error instanceof ChessApiError &&
            (error.status === 401 ||
              error.status === 404 ||
              error.status === 410)
          ) {
            clearStoredSession(stored.roomId);
            if (error.status === 401) {
              reportAutoRecovery("stale-seat-token", {
                roomId: stored.roomId,
                detail: { status: 401, context: "home-online" },
              });
            }
          }
        }
      }

      const response = await createRoom({
        name: preferredName,
        timeControlMinutes: selectedTimeControl.timeControlMinutes,
        incrementSeconds: selectedTimeControl.incrementSeconds,
        quickMatch: true,
        ratingKey: await ensureRatingKey(),
      });
      writeStoredSession({
        roomId: response.snapshot.roomId,
        session: response.session,
      });

      // The room page already owns the waiting state (share, retry, opponent
      // joining), so entering it immediately keeps one code path and avoids
      // stranding the player on a "finding opponent" overlay that never ends
      // when nobody else is online.
      router.push(`/online?room=${response.snapshot.roomId}`);
    } catch (error: unknown) {
      if (followOpenGame(error)) return;
      const message =
        error instanceof Error ? error.message : "شروع بازی آنلاین ممکن نشد.";
      showAppToast(message);
    } finally {
      setIsStartingOnline(false);
    }
  };

  /**
   * Opens a game at a clock the player chose, listed publicly in one of the lobbies.
   *
   * Not a quick match: this room is published rather than queued, so it is entered by
   * somebody who picks it out of the list instead of being seated automatically.
   *
   * The creator goes straight into the room and waits at the board. Staying on the
   * list used to mean the advertiser never saw the black seat fill: the claim starts
   * the clock and the opening window in the room they were no longer looking at, and
   * by the time the row disappeared they had no URL to follow it to. The room page is
   * the only place that watches for that arrival. Closing its waiting panel hides the
   * panel without withdrawing the advertisement, and the own row stays in the lobby
   * as a way back.
   *
   * The row only stays that long, though: it is withdrawn after
   * `LOBBY_REQUEST_TTL_SECONDS` — or, for a correspondence game, a window scaled to
   * the length of the game — because a request nobody answers in three minutes is not
   * the same thing as a request nobody answers in a fortnight.
   *
   * Asking again replaces the previous row rather than adding a second one, which the
   * server does before this call returns — within the same list, so a fast game
   * somebody is still waiting for is not withdrawn by asking for a correspondence one.
   */
  const startLobbyGame = async (
    clock: { minutes: number; increment: number },
    correspondence = false,
  ) => {
    const preferredName = profileName.trim() || getGuestName();
    setIsStartingOnline(true);
    dismissAppToast();
    try {
      const response = await createRoom({
        name: preferredName,
        timeControlMinutes: clock.minutes,
        incrementSeconds: clock.increment,
        lobbyOpen: true,
        correspondence,
        ratingKey: await ensureRatingKey(),
      });
      // Stored so a reload does not lose the seat, and so the own lobby row can
      // take the creator back to the room it advertises.
      writeStoredSession({
        roomId: response.snapshot.roomId,
        session: response.session,
      });
      setIsCustomGameOpen(false);
      // The room page is where the arrival of an opponent is announced; the lobby
      // list cannot see the row turn active because it only lists waiting games.
      router.push(`/online?room=${response.snapshot.roomId}`);
    } catch (error: unknown) {
      if (followOpenGame(error)) return;
      const message =
        error instanceof Error ? error.message : "ساخت بازی لابی ممکن نشد.";
      showAppToast(message);
    } finally {
      setIsStartingOnline(false);
    }
  };

  /**
   * Re-reads the open-games list.
   *
   * Best effort by design: the list is a convenience, and a lobby that fails to load
   * should show nothing rather than an error the player has to dismiss. A failed
   * refresh keeps whatever was already on screen, because stale rows are still the
   * best information available.
   */
  const refreshLobbyGames = useCallback(async () => {
    setIsLobbyLoading(true);
    try {
      setLobbyGames(await fetchLobbyGames(isAuthenticated ? ratingKey : null));
    } catch {
      // Nothing to do: the previous list stands.
    } finally {
      setIsLobbyLoading(false);
    }
  }, [isAuthenticated, ratingKey]);

  /**
   * Re-reads the open-games list after an action whose result belongs to it — a join
   * that was refused, a withdrawal, the same refresh the tab polls run.
   */
  const refreshVisibleLobbyGames = useCallback(
    () => refreshLobbyGames(),
    [refreshLobbyGames],
  );

  /**
   * Whether the one-off strength question still owes this player an answer.
   *
   * Two shapes of first-timer stand in front of it: the guest who has never
   * answered, and the signed-in account that has registered but has yet to play
   * a rated game — an account age says nothing about who is behind it, so the
   * latter rests on the games the ratings fetch says it played, never on how
   * long ago the row was made.
   *
   * A summary that has not arrived yet is read now rather than treated as
   * "established": a login can carry a zero-game account to a clock before the
   * mount-time read answers, and starting the game there would skip the one
   * question that player is owed. A failed read still errs on the side of not
   * interrogating somebody who may have played for months.
   */
  const shouldAskStrengthQuestion = useCallback(async (): Promise<boolean> => {
    if (!isAuthenticated) {
      return !hasAnsweredLevelQuestion();
    }
    if (ratingSummaryLoaded) {
      return !ratingCategories.some((stat) => stat.gamesPlayed > 0);
    }
    const hasGames = await fetchRatingSummaryNow();
    return hasGames === null ? false : !hasGames;
  }, [
    fetchRatingSummaryNow,
    isAuthenticated,
    ratingCategories,
    ratingSummaryLoaded,
  ]);

  /**
   * Starts a quick match at the remembered time control.
   *
   * The phone's menu keeps its own "بازی آنلاین" button, so the choice is whatever the
   * player last picked there rather than the tile they pressed on the desktop lobby.
   */
  const handleStartOnline = async () => {
    if (await shouldAskStrengthQuestion()) {
      setPendingTimeControlId(null);
      await openLevelPrompt();
      return;
    }
    await startOnlineGame();
  };

  /**
   * A guest is asked their strength the first time they go online, which is what
   * their starting Elo rating is based on. Asking on this click rather than on
   * page load keeps the question where it is relevant and leaves the rest of the
   * menu usable for someone who only wants to look around.
   *
   * The test is "not signed in" rather than the guest-mode flag, because that
   * flag is only set once somebody presses the explicit play-as-guest button.
   *
   * The chosen tile is held in `pendingTimeControlId` while the question is open, so
   * the game the player ends up in is the one whose tile they pressed rather than
   * whatever was remembered from last time.
   */
  const handleStartOnlineAtTimeControl = async (optionId: string) => {
    setPendingTimeControlId(optionId);
    if (await shouldAskStrengthQuestion()) {
      await openLevelPrompt();
      return;
    }
    await startOnlineGame(optionId);
  };

  /**
   * Keeps the lobby list current while it is on screen.
   *
   * Gated on the tab because the list is a polling read of other people's waiting
   * games: refreshing while the quick tab is open would ask for data nobody on this
   * screen can use. The merged list carries the day-long rows too, so the same
   * five-second interval serves every row on it — while the document is visible;
   * the list is not a clock, so a hidden tab goes quiet and reads once on return.
   */
  useVisiblePoll(() => refreshLobbyGames(), LOBBY_REFRESH_MS, {
    enabled:
      isDesktop &&
      activeTab === "home" &&
      homePanel === "menu" &&
      lobbyTab !== "quick",
    runOnStart: true,
  });

  /**
   * Opens a game the creator chose the clock for, and lists it in the lobby so
   * somebody can take the second seat.
   *
   * The same guest strength question stands in front of this as in front of the quick
   * pools, because it is the same rating being recorded; the clock is held alongside
   * the tile id so the question resuming afterwards still opens the game that was
   * asked for rather than the quick pool's.
   */
  const handleStartLobbyGame = async (minutes: number, increment: number) => {
    setPendingLobbyTimeControl({ minutes, increment });
    if (await shouldAskStrengthQuestion()) {
      await openLevelPrompt();
      return;
    }
    await startLobbyGame({ minutes, increment });
  };

  /**
   * Opens a correspondence game at one of the day pools.
   *
   * A pool and a click are the same thing here, so there is no separate "which pool"
   * question to answer before the game is made — unlike the fast tab, where the
   * sliders let a player build a clock they have not chosen yet. The guest question is
   * the same one as everywhere else, and it holds the same clock for the same reason.
   *
   * No increment, because the control is days: an increment would be a rounding error
   * on it, and a player reading `+2` next to `7 روز` would be reading a number that
   * does not mean anything.
   */
  const handleStartCorrespondenceGame = async (minutes: number) => {
    setPendingLobbyTimeControl({ minutes, increment: 0, correspondence: true });
    if (await shouldAskStrengthQuestion()) {
      await openLevelPrompt();
      return;
    }
    await startLobbyGame({ minutes, increment: 0 }, true);
  };

  /**
   * Takes the second seat in a listed game.
   *
   * Seating is what settles whether the seat was still free: the row was read some
   * time ago and somebody else may have taken it in between, in which case the join
   * refuses and the message says so rather than silently opening the room as a
   * spectator.
   *
   * A creator cannot join their own game as the opponent, but their own row is the
   * way back to it: the seat token is the one this browser stored when it made the
   * room, so the click re-enters the room instead of trying to take the black seat.
   * Without that token the room cannot be entered at all, so the orphan row is
   * withdrawn and the same clock opens a fresh search instead of asking the player
   * to refresh a page that has nothing to recover from.
   */
  const handleJoinLobbyGame = async (roomId: string) => {
    const ownGame = lobbyGames.find((game) => game.roomId === roomId);
    if (ownGame?.isOwn) {
      if (!readStoredSession(roomId)) {
        clearStoredSession(roomId);
        let cancelFailed = false;
        try {
          await cancelLobbyRoom({
            roomId,
            ratingKey: await ensureRatingKey(),
          });
        } catch {
          // The replacement below withdraws whatever waiting room this browser
          // still owns before it creates the new one; a failed explicit cancel
          // must not strand the player on a row that can never be opened.
          cancelFailed = true;
        }
        reportAutoRecovery("own-lobby-seat-missing", {
          roomId,
          detail: {
            timeControlMs: ownGame.timeControlMs,
            incrementMs: ownGame.incrementMs,
            correspondence: isCorrespondenceTimeControlMs(ownGame.timeControlMs),
            cancelFailed,
          },
        });
        await startLobbyGame(
          {
            minutes: Math.max(
              1,
              Math.round(ownGame.timeControlMs / 60_000),
            ),
            increment: Math.max(
              0,
              Math.round(ownGame.incrementMs / 1_000),
            ),
          },
          isCorrespondenceTimeControlMs(ownGame.timeControlMs),
        );
        void refreshVisibleLobbyGames();
        return;
      }
      router.push(`/online?room=${roomId}`);
      return;
    }
    setJoiningLobbyRoomId(roomId);
    dismissAppToast();
    try {
      const preferredName = profileName.trim() || getGuestName();
      const response = await joinRoom({
        roomId,
        name: preferredName,
        ratingKey: await ensureRatingKey(),
      });
      writeStoredSession({ roomId, session: response.session });
      router.push(`/online?room=${roomId}`);
    } catch (error: unknown) {
      showAppToast(
        error instanceof Error
          ? error.message
          : "ورود به این بازی ممکن نشد. شاید بازی پر شده باشد.",
      );
      void refreshVisibleLobbyGames();
    } finally {
      setJoiningLobbyRoomId(null);
    }
  };

  /**
   * Takes this player's own waiting game back out of the lobby.
   *
   * The list is re-read afterwards either way, and it is re-read rather than the row
   * removed locally because a withdrawal that lost the race to somebody clicking the
   * row has still done what was asked: the row is not in the lobby to be clicked.
   */
  const handleCancelLobbyGame = async (roomId: string) => {
    setCancellingLobbyRoomId(roomId);
    dismissAppToast();
    try {
      await cancelLobbyRoom({
        roomId,
        ratingKey: await ensureRatingKey(),
      });
    } catch (error: unknown) {
      showAppToast(
        error instanceof Error ? error.message : "لغو درخواست ممکن نشد.",
      );
    } finally {
      setCancellingLobbyRoomId(null);
      await refreshVisibleLobbyGames();
    }
  };

  const handleLevelPromptDone = () => {
    setIsLevelPromptOpen(false);
    if (pendingLobbyTimeControl) {
      const lobbyClock = pendingLobbyTimeControl;
      setPendingLobbyTimeControl(null);
      void startLobbyGame(
        { minutes: lobbyClock.minutes, increment: lobbyClock.increment },
        lobbyClock.correspondence === true,
      );
      return;
    }
    void startOnlineGame(pendingTimeControlId ?? undefined);
  };

  const handlePlayAsGuest = () => {
    const preferredName = draftName.trim() || getGuestName();
    if (draftName.trim().length > 0 && draftName.trim().length < 3) {
      showAppToast("نام مهمان باید حداقل ۳ کاراکتر باشد.");
      return;
    }

    setIsGuestMode(true);
    setProfileName(preferredName);
    setDraftName(preferredName);
    showAppToast("شما به عنوان مهمان وارد شدید.");
    setActiveTab("home");
    setHomePanel("menu");
    setIsTimeControlOptionsOpen(false);
  };

  /**
   * Starts fetching the Maia model once a bot control is pointed at or focused.
   *
   * The model is 44MB and the ONNX Runtime is 11MB on top of it. Pointing at a bot
   * button is a reliable signal that the player is about to want one, and by the time
   * they click, the download has had those few hundred milliseconds of head start.
   * Idle players never pay for it, and the click itself still works without this.
   */
  const warmBotModel = useCallback(() => {
    // The ladder page is its own route, and the button that opens it is a
    // `router.push` rather than a prefetched Link. Pointing at the button is the
    // same signal as pointing at a Link, so the page is already in flight by the
    // time the click lands and the click does not look dead on a slow connection.
    router.prefetch("/bot");
    // Imported here rather than at the top of the file on purpose: a static import
    // would pull the engine and the chess client into the home page's initial bundle,
    // costing every visitor ~19KB to serve a hint that most of them never act on.
    void import("@/lib/chess/maia/engine")
      .then((engine) => engine.preloadMaia())
      .catch(() => {
        // Nothing to do. The model loads on demand if the game needs it.
      });
  }, [router]);

  /**
   * Opens the bot opponent page, where the ladder is.
   *
   * A push rather than a state change on this page, because the ladder is forty
   * rungs and a control of that size does not belong in the column of ways to start
   * a game. The page is also the only place the rung and the clock are chosen
   * together, and it is reachable from the rail, which the old inline row was not.
   */
  const handleOpenBotOpponentPicker = () => {
    router.push("/bot");
  };

  const handleStartPersonalGame = () => {
    if (isGuestMode) {
      showAppToast("برای ادامه باید وارد حساب کاربری شوید.");
      setProfileMode("login");
      setActiveTab("profile");
      return;
    }

    router.push("/personal/setup");
  };

  const handleOpenFriendPlay = () => {
    if (isGuestMode) {
      showAppToast(
        "برای استفاده از بازی با دوست باید وارد حساب کاربری شوید.",
      );
      setProfileMode("login");
      setActiveTab("profile");
      return;
    }

    if (!isAuthenticated || !profileName.trim()) {
      showAppToast("برای دیدن لیست دوستان اول وارد حساب کاربری شوید.");
      setActiveTab("profile");
      return;
    }
    setHomePanel("friend-play");
    void loadFriendsOverview(profileName, true);
  };

  const handleOpenInviteModal = (targetUsername: string) => {
    const normalized = targetUsername.trim();
    if (!normalized) {
      return;
    }
    setSelectedInviteFriendUsername(normalized);
    const defaultOption =
      FRIEND_INVITE_TIME_OPTIONS.find((option) => option.id === "10-2") ??
      FRIEND_INVITE_TIME_OPTIONS[0];
    if (defaultOption) {
      setSelectedInviteTimeControlId(defaultOption.id);
    }
    setIsInviteModalOpen(true);
  };

  const handleCloseInviteModal = () => {
    setIsInviteModalOpen(false);
    setSelectedInviteFriendUsername("");
  };

  const handleSelectInviteTimeControl = (optionId: string) => {
    const selectedOption = FRIEND_INVITE_TIME_OPTIONS.find(
      (option) => option.id === optionId,
    );
    if (!selectedOption) {
      return;
    }
    setSelectedInviteTimeControlId(selectedOption.id);
  };

  const handleSendGameInvite = async () => {
    const fromUsername = profileName.trim();
    const toUsername = selectedInviteFriendUsername.trim();
    const selectedTimeControl =
      FRIEND_INVITE_TIME_OPTIONS.find(
        (option) => option.id === selectedInviteTimeControlId,
      ) ?? FRIEND_INVITE_TIME_OPTIONS[0];
    if (!fromUsername || !toUsername || !selectedTimeControl) {
      showAppToast("ارسال دعوت بازی ممکن نیست.");
      return;
    }

    setIsInviteActionLoading(true);
    dismissAppToast();
    try {
      const createResponse = await createRoom({
        name: fromUsername,
        timeControlMinutes: selectedTimeControl.timeControlMinutes,
        incrementSeconds: selectedTimeControl.incrementSeconds,
        ratingKey: await ensureRatingKey(),
      });
      const roomId = createResponse.snapshot.roomId;

      const inviteResponse = await fetch("/api/profile?action=gameInviteSend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fromUsername,
          toUsername,
          roomId,
          timeControlMinutes: selectedTimeControl.timeControlMinutes,
          incrementSeconds: selectedTimeControl.incrementSeconds,
        }),
      });
      const invitePayload = await parseJsonSafe(inviteResponse);
      if (!inviteResponse.ok) {
        showAppToast(
          invitePayload.error?.message ?? "ارسال دعوت بازی انجام نشد.",
        );
        return;
      }

      writeStoredSession({ roomId, session: createResponse.session });
      handleCloseInviteModal();
      await loadFriendsOverview(fromUsername, true);
      await loadNotifications(fromUsername, true);
      showAppToast(
        `دعوت بازی ${selectedTimeControl.timeControlMinutes}+${selectedTimeControl.incrementSeconds} برای ${toUsername} ارسال شد.`,
      );
      router.push(`/online?room=${roomId}`);
    } catch {
      showAppToast("خطا در ارسال دعوت بازی.");
    } finally {
      setIsInviteActionLoading(false);
    }
  };

  const handleRespondGameInvite = async (
    invite: GameInviteItem,
    action: "accept" | "reject",
  ) => {
    const username = profileName.trim();
    if (!username) {
      showAppToast("ابتدا وارد حساب کاربری شوید.");
      return;
    }

    setIsInviteActionLoading(true);
    dismissAppToast();
    try {
      const response = await fetch("/api/profile?action=gameInviteRespond", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username,
          inviteId: invite.id,
          action,
        }),
      });
      const payload = await parseJsonSafe(response);
      if (!response.ok) {
        showAppToast(
          payload.error?.message ?? "پاسخ به دعوت بازی انجام نشد.",
        );
        return;
      }

      await loadFriendsOverview(username, true);
      await loadNotifications(username, true);

      if (action === "accept") {
        const joinResponse = await joinRoom({
          roomId: invite.roomId,
          name: username,
          ratingKey: await ensureRatingKey(),
        });
        writeStoredSession({
          roomId: invite.roomId,
          session: joinResponse.session,
        });
        showAppToast(`دعوت بازی ${invite.fromUsername} را قبول کردی.`);
        router.push(`/online?room=${invite.roomId}`);
      } else {
        showAppToast(`دعوت بازی ${invite.fromUsername} رد شد.`);
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "خطا در پاسخ به دعوت بازی.";
      showAppToast(message);
    } finally {
      setIsInviteActionLoading(false);
    }
  };

  const handleBackToHomeMenu = () => {
    setHomePanel("menu");
  };

  const handleToggleTimeControlOptions = () => {
    setIsTimeControlOptionsOpen((previous) => !previous);
  };

  const handleSelectTimeControl = (optionId: string) => {
    const selectedOption = ONLINE_TIME_CONTROL_OPTIONS.find(
      (option) => option.id === optionId,
    );
    if (!selectedOption) {
      return;
    }
    setSelectedTimeControlId(selectedOption.id);
    localStorage.setItem(ONLINE_TIME_CONTROL_STORAGE_KEY, selectedOption.id);
    setIsTimeControlOptionsOpen(false);
    dismissAppToast();
  };

  const selectedTimeControlLabel =
    ONLINE_TIME_CONTROL_OPTIONS.find(
      (option) => option.id === selectedTimeControlId,
    )?.label ?? "Rapid • 10+2";

  /**
   * Asks the server about one name and records the answer, shared by the debounced
   * typing check and the register submit's 409 fallback — the latter exists because
   * a name can be taken in the seconds between "free" and the create click, and the
   * form should still respond with three alternatives rather than a dead end.
   */
  const checkUsernameNow = useCallback(async (name: string) => {
    const normalized = name.trim();
    if (normalized.length < 3) {
      setUsernameCheckStatus("idle");
      setUsernameSuggestions([]);
      return;
    }
    try {
      const response = await fetch(
        `/api/profile?action=checkUsername&username=${encodeURIComponent(
          normalized,
        )}`,
      );
      const payload = await parseJsonSafe(response);
      if (!response.ok) {
        const msg = payload.error?.message ?? "";
        if (msg) {
          showAppToast(msg);
        }
        setUsernameCheckStatus("idle");
        return;
      }
      if (payload.available) {
        setUsernameCheckStatus("available");
        setUsernameSuggestions([]);
      } else {
        setUsernameCheckStatus("taken");
        setUsernameSuggestions(
          Array.isArray(payload.suggestions) ? payload.suggestions : [],
        );
      }
    } catch {
      // A network miss says nothing about the name; the submit handler is the
      // authority that still runs when the preview failed.
      setUsernameCheckStatus("idle");
    }
  }, []);

  useEffect(() => {
    if (activeTab !== "profile" || profileMode !== "register") {
      setUsernameCheckStatus("idle");
      setUsernameSuggestions([]);
      return;
    }
    const name = draftName.trim();
    if (name.length < 3) {
      setUsernameCheckStatus("idle");
      setUsernameSuggestions([]);
      return;
    }
    setUsernameCheckStatus("checking");
    // Debounced: the pause exists because the question is one per keystroke worth
    // of work on the shared store, and the typer needs the answer at the word, not
    // at each of its letters.
    const timer = setTimeout(() => {
      void checkUsernameNow(name);
    }, 450);
    return () => clearTimeout(timer);
  }, [activeTab, profileMode, draftName, checkUsernameNow]);

  const handlePickSuggestion = useCallback((name: string) => {
    setDraftName(name);
    setUsernameCheckStatus("checking");
    setUsernameSuggestions([]);
  }, []);

  /**
   * Everything that happens once a session exists, whichever door it came
   * through: password login, SMS login or a phone signup.
   */
  const completeAuthSuccess = async (
    savedName: string,
    options: { created: boolean; viaPhone: boolean },
  ) => {
    clearClientEntitlements();
    localStorage.setItem(PROFILE_USERNAME_STORAGE_KEY, savedName);
    setProfileName(savedName);
    setDraftName(savedName);
    setIsGuestMode(false);
    setIsAuthenticated(true);
    if (options.created) {
      // A just-made account has no rated games by construction. Saying so now
      // closes the window where a click on a clock started a game before the
      // summary read answered, which skipped the strength question the first
      // game is supposed to ask.
      setRatingCategories([]);
      setRatingSummaryLoaded(true);
    }
    // A phone-created account has no password; the friends overview that
    // follows reads the true value back for every account.
    if (!options.viaPhone) {
      setHasPassword(true);
    }
    setActiveTab("profile");
    setPassword("");
    setConfirmPassword("");
    // The form is gone once the account is in: leaving `auth=login` in the
    // address would make a refresh reopen a form that has already been answered.
    const address = new URL(window.location.href);
    if (address.searchParams.has("auth")) {
      address.searchParams.delete("auth");
      window.history.replaceState(null, "", address);
    }
    setFriendSearchQuery("");
    setFriendSearchResults([]);
    await loadFriendsOverview(savedName, true);
    showAppToast(
      options.created ? "ثبت نام با موفقیت انجام شد." : "ورود با موفقیت انجام شد.",
    );
  };

  const handleSubmitAuth = async () => {
    const normalized = draftName.trim();
    if (normalized.length < 3) {
      showAppToast("نام کاربری باید حداقل ۳ کاراکتر باشد.");
      return;
    }
    if (password.length < 6) {
      showAppToast("رمز عبور باید حداقل ۶ کاراکتر باشد.");
      return;
    }
    if (profileMode === "register" && password !== confirmPassword) {
      showAppToast("تکرار رمز عبور با رمز عبور یکسان نیست.");
      return;
    }

    setIsSubmitting(true);
    dismissAppToast();
    try {
      // The mount-time health answer can still be in flight when someone submits
      // at once. Ask again here rather than refusing a backend that is up; the
      // form stays enabled while the answer to the first ask was a transient miss.
      let ready = storageReady;
      if (!ready) {
        ready = await profileStorageIsReady();
        setStorageReady(ready);
      }
      if (!ready) {
        showAppToast(
          "ذخیره‌سازی پایدار حساب کاربری روی سرور فعال نیست. لطفاً به ادمین اطلاع دهید.",
        );
        return;
      }

      let captchaToken: string | null = null;
      if (recaptchaEnabled) {
        captchaToken = await executeRecaptcha(
          profileMode === "register" ? "register" : "login",
        );
        if (!captchaToken) {
          showAppToast(
            "تأیید امنیتی انجام نشد. اتصال خود را بررسی کنید و دوباره تلاش کنید.",
          );
          return;
        }
      }

      const response = await fetch(
        `/api/profile?action=${profileMode === "register" ? "register" : "login"}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(profileMode === "register"
              ? { username: normalized, password, confirmPassword }
              : { username: normalized, password }),
            ...(captchaToken ? { captchaToken } : {}),
          }),
        },
      );
      const payload = await parseJsonSafe(response);
      if (!response.ok) {
        showAppToast(payload.error?.message ?? "عملیات پروفایل انجام نشد.");
        if (
          profileMode === "register" &&
          payload.error?.code === "USERNAME_TAKEN"
        ) {
          // The check that was clean at 450ms may have lost the race by submit.
          // Re-ask now so the three alternatives arrive with the failure.
          await checkUsernameNow(normalized);
        }
        return;
      }

      const savedName = payload.user?.username ?? normalized;
      await completeAuthSuccess(savedName, {
        created: profileMode === "register",
        viaPhone: false,
      });
    } catch {
      showAppToast("خطا در ارتباط با سرور پروفایل.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePhoneAuthenticated = (username: string, created: boolean) => {
    void completeAuthSuccess(username, { created, viaPhone: true });
  };

  const handlePhoneBound = (masked: string) => {
    setMaskedPhone(masked);
    setAccountLinkOpen(false);
    showAppToast("شماره موبایل به حساب شما اضافه شد.");
    if (profileName.trim()) {
      void loadNotifications(profileName.trim(), true);
    }
  };

  const handleOpenAccountLink = () => setAccountLinkOpen(true);

  const handleChangePassword = async () => {
    if (!profileName.trim()) {
      showAppToast("ابتدا وارد حساب کاربری شوید.");
      return;
    }
    if (!currentPassword) {
      showAppToast("رمز عبور فعلی را وارد کنید.");
      return;
    }
    if (newPassword.length < 6) {
      showAppToast("رمز عبور جدید باید حداقل ۶ کاراکتر باشد.");
      return;
    }
    if (newPassword !== confirmNewPassword) {
      showAppToast("تکرار رمز عبور جدید با هم یکسان نیست.");
      return;
    }

    setIsSubmitting(true);
    dismissAppToast();
    try {
      const response = await fetch("/api/profile?action=changePassword", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: profileName.trim(),
          currentPassword,
          newPassword,
          confirmNewPassword,
        }),
      });
      const payload = await parseJsonSafe(response);
      if (!response.ok) {
        showAppToast(payload.error?.message ?? "تغییر رمز عبور انجام نشد.");
        return;
      }

      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      showAppToast("رمز عبور با موفقیت تغییر کرد.");
    } catch {
      showAppToast("خطا در ارتباط با سرور پروفایل.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSetPassword = async () => {
    if (!profileName.trim()) {
      showAppToast("ابتدا وارد حساب کاربری شوید.");
      return;
    }
    if (newPassword.length < 6) {
      showAppToast("رمز عبور باید حداقل ۶ کاراکتر باشد.");
      return;
    }
    if (newPassword !== confirmNewPassword) {
      showAppToast("تکرار رمز عبور با رمز عبور یکسان نیست.");
      return;
    }

    setIsSubmitting(true);
    dismissAppToast();
    try {
      const response = await fetch("/api/profile?action=setPassword", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: profileName.trim(),
          newPassword,
          confirmNewPassword,
        }),
      });
      const payload = await parseJsonSafe(response);
      if (!response.ok) {
        showAppToast(payload.error?.message ?? "ثبت رمز عبور انجام نشد.");
        return;
      }

      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      setHasPassword(true);
      showAppToast("رمز عبور با موفقیت ثبت شد. از این پس می‌توانی با آن وارد شوی.");
    } catch {
      showAppToast("خطا در ارتباط با سرور پروفایل.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSendFriendRequest = async (targetUsername: string) => {
    const fromUsername = profileName.trim();
    if (!fromUsername) {
      showAppToast("ابتدا وارد حساب کاربری شوید.");
      return;
    }

    setFriendsLoading(true);
    dismissAppToast();
    try {
      const response = await fetch("/api/profile?action=sendFriendRequest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fromUsername,
          toUsername: targetUsername,
        }),
      });
      const payload = await parseJsonSafe(response);
      if (!response.ok) {
        showAppToast(
          payload.error?.message ?? "ارسال درخواست دوستی انجام نشد.",
        );
        return;
      }

      await loadFriendsOverview(fromUsername, true);
      await searchUsers(fromUsername, friendSearchQuery);
      showAppToast(`درخواست دوستی برای ${targetUsername} ارسال شد.`, "success");
    } catch {
      showAppToast("خطا در ارسال درخواست دوستی.");
    } finally {
      setFriendsLoading(false);
    }
  };

  const handleRespondFriendRequest = async (
    fromUsername: string,
    action: "accept" | "reject",
  ) => {
    const username = profileName.trim();
    if (!username) {
      showAppToast("ابتدا وارد حساب کاربری شوید.");
      return;
    }

    setFriendsLoading(true);
    dismissAppToast();
    try {
      const response = await fetch("/api/profile?action=respondFriendRequest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username,
          fromUsername,
          action,
        }),
      });
      const payload = await parseJsonSafe(response);
      if (!response.ok) {
        showAppToast(
          payload.error?.message ?? "پاسخ به درخواست دوستی انجام نشد.",
        );
        return;
      }

      await loadFriendsOverview(username, true);
      await searchUsers(username, friendSearchQuery);
      showAppToast(
        action === "accept"
          ? `درخواست ${fromUsername} تایید شد.`
          : `درخواست ${fromUsername} رد شد.`,
      );
    } catch {
      showAppToast("خطا در ثبت پاسخ درخواست دوستی.");
    } finally {
      setFriendsLoading(false);
    }
  };

  const handleCancelOutgoingRequest = async (toUsername: string) => {
    const username = profileName.trim();
    if (!username) {
      showAppToast("ابتدا وارد حساب کاربری شوید.");
      return;
    }

    setFriendsLoading(true);
    dismissAppToast();
    try {
      const response = await fetch(
        "/api/profile?action=cancelOutgoingRequest",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            username,
            toUsername,
          }),
        },
      );
      const payload = await parseJsonSafe(response);
      if (!response.ok) {
        showAppToast(
          payload.error?.message ?? "لغو درخواست دوستی انجام نشد.",
        );
        return;
      }

      await loadFriendsOverview(username, true);
      await searchUsers(username, friendSearchQuery);
      showAppToast(`درخواست ارسالی به ${toUsername} لغو شد.`);
    } catch {
      showAppToast("خطا در لغو درخواست دوستی.");
    } finally {
      setFriendsLoading(false);
    }
  };

  const handleRemoveFriend = async (friendUsername: string) => {
    const username = profileName.trim();
    if (!username) {
      showAppToast("ابتدا وارد حساب کاربری شوید.");
      return;
    }

    setFriendsLoading(true);
    dismissAppToast();
    try {
      const response = await fetch("/api/profile?action=removeFriend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username,
          friendUsername,
        }),
      });
      const payload = await parseJsonSafe(response);
      if (!response.ok) {
        showAppToast(payload.error?.message ?? "حذف دوست انجام نشد.");
        return;
      }

      await loadFriendsOverview(username, true);
      await searchUsers(username, friendSearchQuery);
      showAppToast(`${friendUsername} از لیست دوستان حذف شد.`);
    } catch {
      showAppToast("خطا در حذف دوست.");
    } finally {
      setFriendsLoading(false);
    }
  };

  const handleMarkNotificationsRead = async (notificationIds?: string[]) => {
    const username = profileName.trim();
    if (!username) {
      return;
    }

    setFriendsLoading(true);
    try {
      const response = await fetch(
        "/api/profile?action=markNotificationsRead",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            username,
            notificationIds: notificationIds ?? [],
          }),
        },
      );
      const payload = await parseJsonSafe(response);
      if (!response.ok) {
        showAppToast(
          payload.error?.message ?? "به‌روزرسانی نوتیف‌ها انجام نشد.",
        );
        return;
      }

      if (typeof payload.unreadCount === "number") {
        setNotificationUnreadCount(payload.unreadCount);
      }
      await loadNotifications(username, true);
    } catch {
      showAppToast("خطا در به‌روزرسانی نوتیف‌ها.");
    } finally {
      setFriendsLoading(false);
    }
  };

  /**
   * Applies a destination, whichever control asked for it.
   *
   * One function rather than one per control, because the sidebar and the phone's bottom
   * bar navigate to the same places and had drifted apart the moment they were separate:
   * the bar knew about sections, the sidebar about a section and a panel, and the two
   * disagreed about what "the profile tab" meant. Both now go through here.
   */
  const goToDestination = useCallback(
    (destination: SidebarDestination) => {
      // The bot and the news feed are each their own page, not a section of this one: the
      // ladder and the clock are chosen together on the bot page, and news is a scraped
      // feed rather than a mode of playing. Neither leaves state to switch here.
      if (destination.href) {
        router.push(destination.href);
        return;
      }

      // `/login` and `/signup` are pages of their own: their path names the section,
      // so a `?tab=` written on top of it would be the address of a different page.
      // Choosing the profile stays on the form the path already names; choosing
      // anything else leaves for the home page that owns that section.
      const path = window.location.pathname.replace(/\/+$/, "");
      if (path === "/login" || path === "/signup") {
        if (destination.tab === "profile" && !destination.panel) {
          setActiveSidebarDestinationId(destination.id);
          setActiveTab("profile");
          setActivePanel("overview");
          return;
        }
        const query = new URLSearchParams();
        query.set("tab", destination.id);
        if (destination.panel) {
          query.set("panel", destination.panel);
        }
        router.replace(`/?${query.toString()}`);
        return;
      }

      setActiveSidebarDestinationId(destination.id);
      setActiveTab(destination.tab);
      if (destination.tab !== "home") {
        setHomePanel("menu");
      }
      // The address follows the reader, so a refresh — or a link copied out of the
      // address bar — comes back to this section instead of to the start page, which
      // is where the rail left the address before: it switched sections without ever
      // naming them anywhere but in state.
      //
      // `replaceState` rather than a router push: the page is already here and nothing
      // is loading, so only the address was behind. `auth` goes with it, because the
      // sign-in form that parameter opens belongs to the section being left.
      const address = new URL(window.location.href);
      address.searchParams.set("tab", destination.id);
      // The panel is part of the address for the same reason: a reload of the friends
      // view has to come back to friends. A destination without one clears a stale
      // value left by the view before it.
      if (destination.panel) {
        address.searchParams.set("panel", destination.panel);
      } else {
        address.searchParams.delete("panel");
      }
      if (destination.tab !== "profile") {
        address.searchParams.delete("auth");
      }
      window.history.replaceState(null, "", address);
      // Opening friends from anywhere lands on the friends panel, and opening profile from
      // anywhere lands on the account view rather than on whichever panel was left open.
      if (destination.tab === "profile") {
        setActivePanel(destination.panel ?? "overview");
      }
      try {
        localStorage.setItem("chill-home-destination", destination.id);
        if (destination.tab === "profile") {
          localStorage.setItem(
            "chill-home-panel",
            destination.panel ?? "overview",
          );
        }
      } catch {}
    },
    [router],
  );

  /**
   * The puzzle intro's way out. Its question cannot be dismissed but it can be
   * left, and leaving goes to the same خانه the sidebar's first item opens —
   * through that item itself, so the address bar, the localStorage breadcrumb and
   * the rail's highlight all move the way any departure from the tab would.
   */
  const handlePuzzleLeave = useCallback(() => {
    goToDestination(SIDEBAR_DESTINATIONS[0]);
  }, [goToDestination]);

  /**
   * Follows the profile panel when it is changed from inside the profile itself.
   *
   * The profile view carries its own two tabs, and a sidebar that ignored them would
   * keep highlighting friends while notifications were on screen. Routing the change
   * back through the destination list keeps one item highlighted for what is shown.
   */
  /**
   * Opens the profile on the sign-in or the sign-up form.
   *
   * The rail's two buttons and the profile's own two tabs come through here, because
   * switching form has to clear what was typed into the other one: leaving a half-typed
   * password in the field when the form under it changes means the next account created
   * is made with a password nobody chose.
   */
  const handleProfileModeChange = useCallback((mode: ProfileMode) => {
    setProfileMode(mode);
    setPassword("");
    setConfirmPassword("");
    dismissAppToast();

    // The address has to agree with the form under it, or a refresh (or a link
    // copied out of the bar) comes back to the other form. The two dedicated
    // routes own the mode in their path; the home page's profile panel owns it in
    // `auth`.
    const path = window.location.pathname.replace(/\/+$/, "");
    if (path === "/login" || path === "/signup") {
      const target = mode === "register" ? "/signup" : "/login";
      if (path !== target) {
        window.history.replaceState(
          null,
          "",
          `${target}${window.location.search}${window.location.hash}`,
        );
      }
      return;
    }
    const address = new URL(window.location.href);
    if (address.searchParams.get("tab") === "profile") {
      address.searchParams.set("auth", mode);
      window.history.replaceState(null, "", address);
    }
  }, []);

  const handleProfilePanelChange = useCallback((panel: ProfilePanel) => {
    setActivePanel(panel);
    const destination = [
      ...SIDEBAR_DESTINATIONS,
      ...SIDEBAR_FOOTER_ACTIONS,
    ].find((item) => item.panel === panel);
    if (destination) {
      setActiveSidebarDestinationId(destination.id);
    }
    try {
      localStorage.setItem("chill-home-panel", panel);
    } catch {}
  }, []);

  const onlineFriendsCount = friendPresence.filter(
    (friend) => friend.online,
  ).length;

  const handleLogout = () => {
    clearAuthState("با موفقیت از حساب کاربری خارج شدید.");
    setProfileMode("login");
    setPassword("");
    setConfirmPassword("");
    setCurrentPassword("");
    setNewPassword("");
    setConfirmNewPassword("");
    // The form under the address is the login form again, so an `auth=register`
    // left over from before the session must not survive the sign-out.
    const address = new URL(window.location.href);
    if (address.searchParams.has("auth")) {
      address.searchParams.delete("auth");
      window.history.replaceState(null, "", address);
    }
  };

  return (
    <main
    className={[
      "flex min-h-[100dvh] flex-col text-slate-100 lg:flex-row",
      // The room's own gap between the rail and the board band. Without it the
      // puzzle's #1E1E1E band sat straight against the rail's #141414, with no
      // strip of the page's ground between the two.
      activeTab === "puzzle" ? "lg:gap-4" : "",
      // One ground at every width and tab: the near-black charcoal the phone
      // used to keep behind the board alone, now the page's whole ground.
      // The profile page asks for a warmer ground behind it than the other
      // tabs, so its swap is picked by the tab rather than a second surface.
      // The puzzle tab asks for the room's lighter charcoal behind its board;
      // every other tab keeps the near-black page ground. The phone keeps the
      // room charcoal; the desktop asks for a step above it, so the two shells
      // split at the rail's breakpoint.
      activeTab === "home"
        ? // The phone's lobby ground runs the whole page, including the strip
          // under the bottom bar; the desktop keeps its own #161616 ground and
          // the lobby's gradient on the content column beside the rail.
          "bg-gradient-to-b from-[#242424] to-[#1B1B1B] lg:bg-none lg:bg-[#161616]"
        : activeTab === "puzzle"
        ? "bg-[#1E1E1E] lg:bg-[#262626]"
        : // The signed-out profile is the site's front door: it wears the
          // chess wallpaper instead of the flat charcoal.
          activeTab === "profile" && !isAuthenticated
          ? "bg-[#161616]"
          : "bg-[#161616]",
      // (The profile ground matches the other tabs again: one near-black page
      // ground everywhere instead of the warmer one the profile carried.)
    ].join(" ")}
  >
      {/* The rail is on screen from the first paint rather than being mounted once a
          media query has been read after hydration. It used to be decided in JavaScript,
          and the server guessed "phone" because it has no viewport to ask about, so the
          page painted the phone shell first and then rebuilt itself — a column became a
          row and a whole lobby was swapped out from under the reader. `lg:contents`
          rather than a wrapper of its own, so the rail is still a direct flex child of
          `main` and its `w-60` is still the width it claims to be. */}
      <div className="hidden lg:contents">
        <HomeSidebar
          activeDestinationId={activeSidebarDestinationId}
          friendsOnlineCount={onlineFriendsCount}
          notificationUnreadCount={notificationUnreadCount}
          isAuthenticated={isAuthenticated}
          username={profileName}
          onOpenAuthForm={(mode) => {
            // The mode is the path, not a query parameter: `/signup` and `/login`
            // survive a refresh, can be linked to, and are what the buttons say.
            router.push(mode === "register" ? "/signup" : "/login");
          }}
          onLogout={handleLogout}
          onSelect={goToDestination}
        />
      </div>
      {/* The puzzle tab starts at the top of the page rather than in the middle of
          it. Its own height is measured against the window — the board is capped at
          `100dvh` less the room its rows take — so a column that centres it leaves a
          gap above it that grows with every extra inch of window, and the board reads
          as floating rather than as the thing the page opened to show. The other tabs
          are centred as they were: they are one card, and a card in the middle of the
          page is a card in its place.

          Stretched rather than top-aligned from lg up, which is the room's own
          arrangement: its sidebar is a `flex-1` grid that runs to the foot of the
          window, and the puzzle's move panel is that sidebar. Sized to its content it
          stopped 70-odd pixels short of the bottom, so the panel that is supposed to
          be the full height of the column read as a panel that had been cut off.

          And unpadded from lg up, which is the other half of that arrangement. The room's
          own content column carries no horizontal padding — the board band and the
          sidebar run to the window's edge on both sides — so this tab's sixteen pixels
          of `px-4` were the one thing still standing between the move panel and the left
          edge           of the page. A phone keeps them: there the two are stacked, and the
          padding is what stops the tab's own cards touching the bezel. The
          board band bleeds back over that padding from inside the puzzle tab
          (a `-mx-4` in PuzzleContent), so the board itself runs edge to edge
          the way the bot room's board does. */}
      <div
        className={[
          "flex flex-1 justify-center",
          // The signed-out profile wallpaper lives on this column rather than on
          // `main`: the card is centred in the column, so centring the image here
          // puts the picture's middle exactly behind the card's middle. On `main`
          // the 240px sidebar dragged the page's centre away from it.
          activeTab === "profile" && !isAuthenticated
            ? "bg-[url('/paszamine-shatrang-mobile.jpg')] lg:bg-[url('/paszamine-shatrang-desktop.jpg')] bg-cover bg-center bg-no-repeat"
            : "",
          activeTab === "puzzle"
            ? "px-4 items-start pt-0 lg:items-stretch lg:px-0"
            : (activeTab === "profile" && isAuthenticated)
              ? // The profile page is a page rather than a card: its section fills the
                // content column on both shells, edge to edge, so it stops at the
                // sidebar instead of reaching past it and never sits on the phone's
                // bottom bar (the bar stands below the flow, the column above it).
                "px-0 items-start py-0 lg:items-stretch"
              : activeTab === "home"
                ? // The lobby and the signed-in profile are pages, not cards: they
                  // hang from the top with one steady gap so a tab swap only moves
                  // their lower edge. Centring them made the whole card slide up
                  // whenever the new tab was taller.
                  // The lobby is a page on both shells, like the profile: its
                  // ground runs edge to edge over the page's own #161616 and
                  // hangs from the top. It stops at the sidebar on the desktop,
                  // which stands beside it as its own flex child.
                  "items-start px-0 py-0"
                : "px-4 items-center py-8",
        ].join(" ")}
      >
        {/* The lobby needs more room than the phone-width column the other sections are
            sized for, so the cap follows the tab: a menu that is one card stays narrow,
            the lobby gets the width its two columns of pools ask for. The puzzle tab
            is uncapped here because its board sizes itself against the window height
            the same way the game board does, and a phone-width column around it would
            throw that away. */}
        <div
          className={[
            "w-full space-y-4",
            // The lobby needs more room than the phone-width column the other sections
            // are sized for, so the cap follows the tab: a menu that is one card stays
            // narrow, the lobby gets the width its two columns of pools ask for. The
            // puzzle tab is uncapped here because its board sizes itself against the
            // window height the same way the game board does, and a phone-width column
            // around it would throw that away. The profile page is a page, not a card:
            // its section runs the whole content column, on the phone and at the desktop
            // alike — it stops at the sidebar's edge rather than over it. The
            // lobby's own card caps itself (max-w-3xl) instead of stretching its
            // pool tiles across the whole content column.
            activeTab === "puzzle"
              ? "max-w-none lg:flex lg:min-h-0 lg:flex-col"
              : activeTab === "profile"
                ? "max-w-none"
                : activeTab === "home"
                  ? "max-w-none"
                  : "max-w-md",
          ].join(" ")}
        >

          {activeTab === "home" ? (
            <HomeContent
              onStartOnline={handleStartOnline}
              onStartOnlineAtTimeControl={handleStartOnlineAtTimeControl}
              lastMobileTileKind={lastMobileTileKind}
              onSelectLastTileKind={setLastMobileTileKind}
              onOpenFriendPlay={handleOpenFriendPlay}
              onOpenFriends={() => {
                const destination = SIDEBAR_DESTINATIONS.find(
                  (item) => item.id === "friends",
                );
                if (destination) {
                  goToDestination(destination);
                }
              }}
              onOpenBotOpponentPicker={handleOpenBotOpponentPicker}
              onWarmBotModel={warmBotModel}
              onStartPersonalGame={handleStartPersonalGame}
              onOpenInviteModal={handleOpenInviteModal}
              onRespondGameInvite={handleRespondGameInvite}
              onBackToMenu={handleBackToHomeMenu}
              onSelectTimeControl={handleSelectTimeControl}
              homePanel={homePanel}
              friendPresence={friendPresence}
              incomingGameInvites={incomingGameInvites}
              isInviteActionLoading={isInviteActionLoading}
              timeControlOptions={ONLINE_TIME_CONTROL_OPTIONS}
              isStartingOnline={isStartingOnline}
              isGuestMode={isGuestMode}
              selectedTimeControlId={selectedTimeControlId}
              onStartLobbyGame={handleStartLobbyGame}
              onJoinLobbyGame={handleJoinLobbyGame}
              lobbyGames={lobbyGames}
              isLobbyLoading={isLobbyLoading}
              joiningLobbyRoomId={joiningLobbyRoomId}
              cancellingLobbyRoomId={cancellingLobbyRoomId}
              onCancelLobbyGame={handleCancelLobbyGame}
              selectedCorrespondencePoolId={selectedCorrespondencePoolId}
              onSelectCorrespondencePool={setSelectedCorrespondencePoolId}
              onStartCorrespondenceGame={handleStartCorrespondenceGame}
              lobbyTab={lobbyTab}
              onSelectLobbyTab={setLobbyTab}
              isCustomGameOpen={isCustomGameOpen}
              onToggleCustomGame={() =>
                setIsCustomGameOpen((previous) => !previous)
              }
            />
          ) : null}

          {activeTab === "profile" ? (
            <ProfileContent
              isAuthenticated={isAuthenticated}
              mode={profileMode}
              onModeChange={handleProfileModeChange}
              profileName={profileName}
              draftName={draftName}
              password={password}
              confirmPassword={confirmPassword}
              onDraftNameChange={setDraftName}
              onPasswordChange={setPassword}
              onConfirmPasswordChange={setConfirmPassword}
              usernameCheckStatus={usernameCheckStatus}
              usernameSuggestions={usernameSuggestions}
              onPickSuggestion={handlePickSuggestion}
              onSubmit={handleSubmitAuth}
              isSubmitting={isSubmitting}
              currentPassword={currentPassword}
              onCurrentPasswordChange={setCurrentPassword}
              newPassword={newPassword}
              onNewPasswordChange={setNewPassword}
              confirmNewPassword={confirmNewPassword}
              onConfirmNewPasswordChange={setConfirmNewPassword}
              hasPassword={hasPassword}
              onChangePassword={handleChangePassword}
              onSetPassword={handleSetPassword}
              friends={friends}
              incomingRequests={incomingRequests}
              outgoingRequests={outgoingRequests}
              incomingRequestCount={incomingRequestCount}
              friendSearchQuery={friendSearchQuery}
              onFriendSearchQueryChange={setFriendSearchQuery}
              onFriendSearchSubmit={submitFriendSearch}
              friendSearchResults={friendSearchResults}
              onSendFriendRequest={handleSendFriendRequest}
              onRespondFriendRequest={handleRespondFriendRequest}
              onCancelOutgoingRequest={handleCancelOutgoingRequest}
              onRemoveFriend={handleRemoveFriend}
              activePanel={activePanel}
              onPanelChange={handleProfilePanelChange}
              notifications={notifications}
              notificationUnreadCount={notificationUnreadCount}
              onMarkNotificationsRead={handleMarkNotificationsRead}
              onLogout={handleLogout}
              onPlayAsGuest={handlePlayAsGuest}
              onGoToPlay={() => {
                const playDestination = SIDEBAR_DESTINATIONS.find(
                  (destination) => destination.id === "game",
                );
                if (playDestination) {
                  goToDestination(playDestination);
                }
              }}
              isStartingOnline={isStartingOnline}
              friendsLoading={friendsLoading}
              joinedAt={joinedAt}
              ratingCategories={ratingCategories}
              viewsCount={profileViewCount}
              onOpenUserProfile={(username) =>
                router.push(`/profile/${encodeURIComponent(username)}`)
              }
              onUsernameChanged={handleUsernameChanged}
              avatarVersion={avatarVersion}
              onAvatarUploaded={setAvatarVersion}
              presenceVisibility={presenceVisibility}
              onPresenceVisibilityChange={handlePresenceVisibilityChange}
              gameHistoryVisibility={gameHistoryVisibility}
              onGameHistoryVisibilityChange={handleGameHistoryVisibilityChange}
              recaptchaEnabled={recaptchaEnabled}
              onPhoneAuthenticated={handlePhoneAuthenticated}
              maskedPhone={maskedPhone}
              onPhoneBound={handlePhoneBound}
              onOpenAccountLink={() => setAccountLinkOpen(true)}
            />
          ) : null}

          {activeTab === "puzzle" ? (
            <PuzzleContent
              ratingKey={isAuthenticated ? ratingKey : null}
              playerName={profileName.trim() || guestName || "مهمان"}
              onLeave={handlePuzzleLeave}
            />
          ) : null}
          {accountLinkOpen && isAuthenticated ? (
            <AccountLinkPrompt
              onClose={() => setAccountLinkOpen(false)}
              onBound={handlePhoneBound}
            />
          ) : null}
          {isInviteModalOpen ? (
            <section
              className="fixed inset-0 z-40 flex items-center justify-center bg-[#13131C]/70 px-4"
              data-testid="friend-invite-modal"
            >
              <div className="w-full max-w-sm space-y-4 rounded-2xl border border-[#2b3536] bg-[#13131C] p-4 shadow-xl">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-sm font-bold text-[#f0f0f0]">
                    دعوت به بازی با {selectedInviteFriendUsername}
                  </h3>
                  <button
                    type="button"
                    onClick={handleCloseInviteModal}
                    data-testid="friend-invite-close-btn"
                    className="rounded-md border border-[#3c484a] px-2 py-1 text-xs text-[#e8e8e8] transition hover:bg-[#283233]"
                  >
                    بستن
                  </button>
                </div>
                <label className="block space-y-2">
                  <span className="text-xs text-[#b3b3b3]">زمان بازی</span>
                  <select
                    value={selectedInviteTimeControlId}
                    onChange={(event) =>
                      handleSelectInviteTimeControl(event.target.value)
                    }
                    data-testid="friend-invite-time-select"
                    className="w-full rounded-lg border border-[#3c484a] bg-[#13131C] px-3 py-2 text-sm text-[#f0f0f0] outline-none ring-[#3A7D78] transition focus:ring-2"
                  >
                    {FRIEND_INVITE_TIME_OPTIONS.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  onClick={handleSendGameInvite}
                  disabled={isInviteActionLoading}
                  data-testid="friend-invite-send-btn"
                  className="w-full rounded-lg bg-[#3A7D78] px-4 py-2 text-sm font-bold text-[#0c1517] transition hover:bg-[#2F6A66] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isInviteActionLoading
                    ? "در حال ارسال…"
                    : "ارسال درخواست بازی"}
                </button>
              </div>
            </section>
          ) : null}
        </div>
      </div>

      {/* The phone's navigation. Hidden once the sidebar is there, so one screen never
          carries two controls for the same destinations. The bar sits in its own pane:
          rounded at the top, a shade off the page at the top edge grading back to the
          page colour by the bottom, a hairline and a highlight along that edge, and a
          shadow thrown upwards onto the content.

          The breakpoint rather than a measured boolean, so the bar is in the very first
          paint on a phone and gone from the very first paint on a desktop, instead of
          each arriving one paint after the other. */}
      {/* Only the safe-area inset, and nothing else: a floor under it left the bar
          floating a finger-width above the bottom edge on every phone that reports no
          inset, which is every one of them outside a notched one, and the gap read as
          the page ending short of the screen rather than as a margin. The inset is
          still paid on a notched phone, which is what it is for. */}
      {/* One bar everywhere, navy gradient included — the puzzle page's warm grey does
          not get a different bar, because a navigation that changes colour from page to
          page is a second bar and unread as one thing. */}
      <MobileTabBar
        activeTab={activeTab}
        onSelect={(tab) => {
          // The rail's own destination for this tab, by id, and then by the section it
          // belongs to. Matched by id first because a tab and a row with the same name
          // mean the same thing — `profile` is `friends`, `games` and `profile` all in
          // one section, and taking the first of those would open the friends panel when
          // the tap asked for the account view.
          //
          // `href` rows included deliberately: news is a page of its own rather than a
          // section of this one, so `goToDestination` navigates for it, which is the
          // same thing the rail's row does.
          const destination =
            SIDEBAR_DESTINATIONS.find((candidate) => candidate.id === tab) ??
            SIDEBAR_DESTINATIONS.find((candidate) => candidate.tab === tab);
          if (destination) goToDestination(destination);
        }}
      />

      {/* Answering starts the game that opened the question. */}
      <GuestLevelPrompt
        open={isLevelPromptOpen}
        ratingKey={isAuthenticated ? ratingKey : null}
        onDismiss={handleLevelPromptDone}
      />
    </main>
  );
}
