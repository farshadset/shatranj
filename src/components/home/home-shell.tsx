"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  cancelLobbyRoom,
  createRoom,
  fetchLobbyGames,
  getGuestName,
  joinRoom,
} from "@/lib/chess/client";
import { PuzzleContent } from "@/components/puzzle/puzzle-content";
import {
  HomeSidebar,
  SIDEBAR_DESTINATIONS,
  type SidebarDestination,
} from "@/components/home/home-sidebar";
import { useIsDesktop } from "@/hooks/useIsDesktop";
import { MobileTabBar } from "@/components/home/mobile-tab-bar";
import type { FooterTab } from "@/components/home/footer-items";
import {
  GuestLevelPrompt,
  hasAnsweredLevelQuestion,
} from "@/components/profile/guest-level-prompt";
import { MyGamesPanel } from "@/components/profile/my-games-panel";
import { toPersianDigits } from "@/lib/news/format";
import { formatLobbyTimeControl } from "@/lib/chess/time-control";
import type { LobbyGame, RoomSnapshot } from "@/lib/chess/types";
import { PROFILE_USERNAME_STORAGE_KEY } from "@/lib/profile/constants";
import {
  clearAllStoredSessions,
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
}

type HomePanel = "menu" | "friend-play";
type ProfileMode = "login" | "register";
type ProfilePanel = "friends" | "games" | "notifications" | "password";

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
  notifications?: NotificationItem[];
  unreadCount?: number;
  invite?: { toUsername: string; inviteId: string };
  response?: { inviteId: string; action: "accept" | "reject" };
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
type LobbyTab = "quick" | "lobby" | "correspondence";

const LOBBY_TABS: Array<{ id: LobbyTab; label: string }> = [
  { id: "quick", label: "بازی سریع" },
  { id: "lobby", label: "لابی" },
  { id: "correspondence", label: "مکاتبه‌ای" },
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
  { minutes: 1, increment: 0 },
  { minutes: 2, increment: 1 },
  { minutes: 3, increment: 0 },
  { minutes: 3, increment: 2 },
  { minutes: 5, increment: 0 },
  { minutes: 5, increment: 3 },
  { minutes: 10, increment: 0 },
  { minutes: 10, increment: 5 },
  { minutes: 15, increment: 10 },
  { minutes: 30, increment: 0 },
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
const CORRESPONDENCE_REFRESH_MS = 60_000;

/** The slider ranges, matching what the server accepts for a room's clock. */
const CUSTOM_MINUTES_MIN = 1;
const CUSTOM_MINUTES_MAX = 180;
const CUSTOM_INCREMENT_MIN = 0;
const CUSTOM_INCREMENT_MAX = 30;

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
}: {
  minutes: number;
  increment: number;
  onMinutesChange: (value: number) => void;
  onIncrementChange: (value: number) => void;
  onStart: () => void;
  isStarting: boolean;
}) {
  const matchesPreset = (preset: { minutes: number; increment: number }) =>
    preset.minutes === minutes && preset.increment === increment;

  return (
    <div
      className="space-y-4 rounded-2xl border border-slate-700 bg-slate-950/55 p-4"
      data-testid="custom-game-panel"
    >
      <div className="flex items-center justify-center gap-6">
        <label className="flex-1 text-center">
          <span className="mb-2 flex items-center justify-between text-xs text-slate-300">
            <span>دقیقه برای هر بازیکن</span>
            <span
              className="rounded bg-slate-800 px-2 py-0.5 font-bold text-cyan-200"
              dir="ltr"
            >
              {minutes}
            </span>
          </span>
          <input
            type="range"
            min={CUSTOM_MINUTES_MIN}
            max={CUSTOM_MINUTES_MAX}
            step={1}
            value={minutes}
            onChange={(event) => onMinutesChange(Number(event.target.value))}
            data-testid="custom-minutes-slider"
            className="w-full accent-cyan-400"
            dir="ltr"
          />
        </label>
        <span className="pt-6 text-lg font-bold text-slate-400">+</span>
        <label className="flex-1 text-center">
          <span className="mb-2 flex items-center justify-between text-xs text-slate-300">
            <span
              className="rounded bg-slate-800 px-2 py-0.5 font-bold text-cyan-200"
              dir="ltr"
            >
              {increment}
            </span>
            <span>افزایش هر حرکت (ثانیه)</span>
          </span>
          <input
            type="range"
            min={CUSTOM_INCREMENT_MIN}
            max={CUSTOM_INCREMENT_MAX}
            step={1}
            value={increment}
            onChange={(event) => onIncrementChange(Number(event.target.value))}
            data-testid="custom-increment-slider"
            className="w-full accent-cyan-400"
            dir="ltr"
          />
        </label>
      </div>
      <div className="grid grid-cols-6 gap-2" data-testid="custom-presets">
        {CUSTOM_TIME_PRESETS.map((preset) => (
          <button
            key={`${preset.minutes}-${preset.increment}`}
            type="button"
            onClick={() => {
              onMinutesChange(preset.minutes);
              onIncrementChange(preset.increment);
            }}
            data-testid={`custom-preset-${preset.minutes}-${preset.increment}`}
            className={`rounded-lg border px-2 py-1.5 text-xs font-semibold transition ${
              matchesPreset(preset)
                ? "border-emerald-400 bg-emerald-500/15 text-emerald-100"
                : "border-slate-600 bg-slate-800/60 text-slate-300 hover:border-slate-500 hover:bg-slate-800"
            }`}
            dir="ltr"
          >
            {preset.minutes}+{preset.increment}
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={onStart}
        disabled={isStarting}
        data-testid="custom-game-create-btn"
        className="w-full rounded-xl border border-cyan-400/40 bg-cyan-500/10 px-4 py-3 text-base font-semibold text-cyan-100 transition hover:bg-cyan-500/20 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {isStarting
          ? "در حال ساخت..."
          : `ساخت بازی ${minutes}+${increment} و نمایش در لابی`}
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
        <p className="rounded-xl border border-slate-700 bg-slate-950/55 px-3 py-6 text-center text-sm text-slate-400">
          در حال بارگذاری بازی‌های باز...
        </p>
      ) : games.length === 0 ? (
        <p
          className="rounded-xl border border-slate-700 bg-slate-950/55 px-3 py-6 text-center text-sm text-slate-400"
          data-testid={`${testIdPrefix}-empty`}
        >
          {emptyMessage}
        </p>
      ) : (
        <ul className="space-y-2">
          {games.map((game) => (
            <li key={game.roomId}>
              {/* The creator's own game is shown but not joinable, rather than hidden.
                  Hiding it would leave a player who opened a game unable to see that
                  it is still out there waiting for somebody. */}
              {game.isOwn ? (
                <div
                  data-testid={`${testIdPrefix}-own-${game.roomId}`}
                  className="flex w-full items-center justify-between gap-3 rounded-xl border border-cyan-400/30 bg-cyan-500/5 px-4 py-3"
                >
                  <span className="text-sm font-semibold text-cyan-200">
                    {game.playerName || "مهمان"}
                    <span className="ms-2 text-xs font-normal text-slate-400">
                      بازی شما
                    </span>
                  </span>
                  <span className="flex items-center gap-3">
                    <span className="text-base font-bold text-cyan-100">
                      {formatLobbyTimeControl(
                        game.timeControlMs,
                        game.incrementMs,
                      )}
                    </span>
                    {/* The withdraw lives on the row it withdraws rather than somewhere
                        else in the panel, because a player looking at this row is looking
                        at the thing the control acts on. */}
                    <button
                      type="button"
                      onClick={() => onCancel(game.roomId)}
                      disabled={cancellingRoomId !== null}
                      data-testid={`${testIdPrefix}-cancel-${game.roomId}`}
                      title="این درخواست از لابی برداشته شود"
                      className="rounded-lg border border-slate-600 px-2.5 py-1 text-xs font-semibold text-slate-300 transition hover:border-rose-400/60 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {cancellingRoomId === game.roomId
                        ? "در حال لغو..."
                        : "لغو درخواست"}
                    </button>
                  </span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => onJoin(game.roomId)}
                  disabled={isJoiningRoomId !== null}
                  data-testid={`${testIdPrefix}-row-${game.roomId}`}
                  className="flex w-full items-center justify-between gap-3 rounded-xl border border-slate-700 bg-slate-950/55 px-4 py-3 text-right transition hover:border-cyan-400/50 hover:bg-slate-800/60 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <span className="text-sm font-semibold text-slate-100">
                    {game.playerName || "مهمان"}
                  </span>
                  <span className="text-base font-bold text-slate-200">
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
      <p className="text-center text-base text-slate-300">
        بازی مکاتبه‌ای یعنی هر بازیکن چند روز برای کل بازی وقت دارد.
      </p>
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
                ? "border-emerald-400 bg-emerald-500/15 text-emerald-100 shadow-[0_0_10px_rgba(52,211,153,0.15)]"
                : "border-slate-600 bg-slate-800/60 text-slate-200 hover:border-slate-500 hover:bg-slate-800"
            }`}
          >
            <span className="text-2xl font-bold leading-tight">
              {toPersianDigits(String(option.days))}
            </span>
            <span className="text-xs font-medium uppercase tracking-wide text-slate-400">
              روز
            </span>
          </button>
        ))}
      </div>
      <p className="text-center text-sm text-slate-400">
        روی یکی از تایل‌ها بزنید تا بازی شما ساخته شود و تا دو هفته در همین لیست
        بماند.
      </p>
      <div className="border-t border-slate-800 pt-4">
        <h3 className="mb-3 text-center text-sm font-semibold text-slate-300">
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
  lobbyGames,
  isLobbyLoading,
  joiningLobbyRoomId,
  cancellingLobbyRoomId,
  onCancelLobbyGame,
  correspondenceGames,
  isCorrespondenceLoading,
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
  lobbyGames: LobbyGame[];
  isLobbyLoading: boolean;
  joiningLobbyRoomId: string | null;
  cancellingLobbyRoomId: string | null;
  onCancelLobbyGame: (roomId: string) => void;
  /** The correspondence lobby's rows. Kept apart from the fast list so each tab shows
   *  only the games it can be joined to. */
  correspondenceGames: LobbyGame[];
  isCorrespondenceLoading: boolean;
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

  const handleSelectLobbyTab = (tab: LobbyTab) => {
    if (tab === lobbyTab) return;
    // Measured before the state change hides it, which is the only moment it is on
    // screen and therefore the only moment it can be read.
    measureQuickPanel();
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
    return (
      <section
        className="w-full max-w-md space-y-4 rounded-2xl border border-slate-700 bg-slate-900/70 p-5 shadow-lg"
        data-testid="friend-play-panel"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-slate-100">
            انتخاب دوست برای بازی
          </h2>
          <button
            type="button"
            onClick={onBackToMenu}
            data-testid="friend-play-back-btn"
            className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800"
          >
            بازگشت
          </button>
        </div>
        <p className="text-sm text-slate-300">
          وضعیت آنلاین دوستانت را اینجا می‌بینی.
        </p>
        <div className="space-y-2 rounded-lg border border-slate-700 bg-slate-950/50 p-3">
          <p className="text-xs text-slate-300">درخواست‌های بازی دریافتی</p>
          {incomingGameInvites.length === 0 ? (
            <p
              className="text-xs text-slate-500"
              data-testid="friend-play-invite-empty"
            >
              فعلاً درخواست بازی جدیدی نداری.
            </p>
          ) : (
            <div className="space-y-2">
              {incomingGameInvites.map((invite) => (
                <div
                  key={invite.id}
                  className="space-y-2 rounded-md border border-slate-700 bg-slate-900/75 px-2 py-2"
                  data-testid={`friend-play-invite-row-${invite.id}`}
                >
                  <p className="text-xs text-slate-100">
                    <span className="font-semibold text-cyan-200">
                      {invite.fromUsername}
                    </span>{" "}
                    شما را به بازی{" "}
                    <span className="font-semibold text-cyan-100">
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
        {friendPresence.length === 0 ? (
          <p
            className="rounded-lg border border-slate-700 bg-slate-950/70 px-3 py-3 text-sm text-slate-400"
            data-testid="friend-play-empty"
          >
            هنوز دوستی نداری. اول از تب پروفایل دوست اضافه کن.
          </p>
        ) : (
          <div className="space-y-2" data-testid="friend-play-list">
            {friendPresence.map((friend) => (
              <div
                key={friend.username}
                data-testid={`friend-play-row-${friend.username}`}
                className="flex items-center justify-between rounded-lg border border-slate-700 bg-slate-950/65 px-3 py-2"
              >
                <p className="text-sm font-semibold text-slate-100">
                  {friend.username}
                </p>
                <div className="inline-flex items-center gap-2 text-xs">
                  <span
                    data-testid={`friend-play-status-dot-${friend.username}`}
                    className={[
                      "h-2.5 w-2.5 rounded-full",
                      friend.online
                        ? "bg-emerald-500 shadow-[0_0_0_3px_rgba(16,185,129,0.25)]"
                        : "bg-slate-500",
                    ].join(" ")}
                  />
                  <span
                    className={
                      friend.online ? "text-emerald-300" : "text-slate-400"
                    }
                  >
                    {friend.online ? "آنلاین" : "آفلاین"}
                  </span>
                  {friend.online ? (
                    <button
                      type="button"
                      onClick={() => onOpenInviteModal(friend.username)}
                      data-testid={`friend-play-start-${friend.username}`}
                      className="rounded-md bg-cyan-400 px-2.5 py-1 text-xs font-bold text-slate-950 transition hover:bg-cyan-300"
                    >
                      بازی
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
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
        onSelectTimeControl(option.id);
        onStartOnlineAtTimeControl(option.id);
      }}
      disabled={isStartingOnline}
      data-testid={`online-time-option-${option.id}`}
      className={`flex flex-col items-center justify-center gap-1 rounded-2xl border px-4 py-6 transition disabled:cursor-not-allowed disabled:opacity-60 ${
        selectedTimeControlId === option.id
          ? "border-emerald-400 bg-emerald-500/15 text-emerald-100 shadow-[0_0_10px_rgba(52,211,153,0.15)]"
          : "border-slate-600 bg-slate-800/60 text-slate-200 hover:border-slate-500 hover:bg-slate-800"
      }`}
    >
      {isStartingOnline && selectedTimeControlId === option.id ? (
        <StartingSpinner size="lg" />
      ) : (
        <>
          <span className="text-4xl font-bold leading-tight" dir="ltr">
            {option.incrementSeconds > 0
              ? `${option.displayTime}|${option.displayIncrement}`
              : `${option.displayTime} min`}
          </span>
          <span
            className="text-base font-medium uppercase tracking-wide text-slate-400"
            dir="ltr"
          >
            {TIME_CONTROL_CATEGORY_LABELS[option.category]}
          </span>
        </>
      )}
    </button>
  );

  const desktopLobby = (
    <section className="w-full max-w-3xl rounded-2xl border border-slate-700 bg-slate-900/70 p-5 shadow-lg">
      <div
        className="mb-5 flex justify-center gap-2 border-b border-slate-700"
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
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold transition ${
              lobbyTab === tab.id
                ? "border-cyan-400 text-cyan-200"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {lobbyTab === "quick" ? (
        <div ref={quickPanelRef}>
          <p className="mb-4 text-center text-base text-slate-300">
            برای شروع بازی، تایم‌کنترل را انتخاب کنید.
          </p>
          <div className="space-y-3" data-testid="online-time-pools">
            <div className="grid grid-cols-3 gap-3">
              {fastOptions.map(renderPool)}
            </div>
            <div className="grid grid-cols-2 gap-3">
              {rapidOptions.map(renderPool)}
            </div>
            <button
              type="button"
              onClick={onToggleCustomGame}
              aria-expanded={isCustomGameOpen}
              data-testid="online-custom-toggle"
              className="flex w-full flex-col items-center justify-center gap-1 rounded-2xl border border-slate-600 bg-slate-800/60 px-4 py-6 text-slate-200 transition hover:border-slate-500 hover:bg-slate-800"
            >
              <span className="text-2xl font-bold leading-tight">Custom</span>
              <span className="text-sm font-medium uppercase tracking-wide text-slate-400">
                دقیقه و اینکرمنت دلخواه
              </span>
            </button>
            {isCustomGameOpen ? (
              <CustomGamePanel
                minutes={customMinutes}
                increment={customIncrement}
                onMinutesChange={setCustomMinutes}
                onIncrementChange={setCustomIncrement}
                onStart={handleStartLobbyGame}
                isStarting={isStartingOnline}
              />
            ) : null}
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
          {lobbyTab === "correspondence" ? (
            <CorrespondencePanel
              games={correspondenceGames}
              isLoading={isCorrespondenceLoading}
              isStarting={isStartingOnline}
              isJoiningRoomId={joiningLobbyRoomId}
              cancellingRoomId={cancellingLobbyRoomId}
              selectedPoolId={selectedCorrespondencePoolId}
              onSelectPool={(optionId) => {
                const pool = CORRESPONDENCE_TIME_OPTIONS.find(
                  (entry) => entry.id === optionId,
                );
                if (!pool) return;
                onSelectCorrespondencePool(optionId);
                onStartCorrespondenceGame(pool.days * MINUTES_PER_DAY);
              }}
              onJoin={handleJoinLobbyGame}
              onCancel={handleCancelLobbyGame}
            />
          ) : (
            <LobbyGameList
              games={lobbyGames}
              isLoading={isLobbyLoading}
              isJoiningRoomId={joiningLobbyRoomId}
              cancellingRoomId={cancellingLobbyRoomId}
              onJoin={handleJoinLobbyGame}
              onCancel={handleCancelLobbyGame}
              emptyMessage="فعلاً بازی بازی وجود ندارد. از تب «بازی سریع» یک بازی کاستوم بسازید تا اینجا دیده شود."
            />
          )}
        </div>
      )}
    </section>
  );

  return (
    /* Both layouts ship in the document and the breakpoint picks one. The choice used to
       be made in JavaScript after hydration, which meant the server's guess — the phone
       — was painted first and then thrown away, and the reader watched the page rebuild
       itself once. A media query answers the same question before the first pixel, so
       there is nothing left to swap. */
    <>
      <div className="hidden lg:block">{desktopLobby}</div>
      <div className="lg:hidden">
        <section className="w-full space-y-4 rounded-2xl border border-slate-700 bg-slate-900/70 p-5 shadow-lg">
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
            <div className="rounded-xl border border-cyan-400/30 bg-cyan-500/10 px-3 py-3 text-center text-sm text-cyan-100">
              شما به عنوان مهمان وارد شده‌اید. فقط بازی آنلاین قابل اجراست.
            </div>
          ) : null}
          <div className="space-y-3">
            <div className="space-y-3 rounded-xl border border-slate-700 bg-slate-950/55 p-3">
              {/* Category: Bullet */}
              <div>
                <p
                  className="mb-2 flex items-center gap-2 text-lg font-bold text-cyan-300/80"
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
                          onSelectTimeControl(option.id);
                          onStartOnlineAtTimeControl(option.id);
                        }}
                        data-testid={`mobile-online-time-option-${option.id}`}
                        className={`flex items-center justify-center rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
                          selectedTimeControlId === option.id
                            ? "border-emerald-400 bg-emerald-500/15 text-emerald-100 shadow-[0_0_10px_rgba(52,211,153,0.15)]"
                            : "border-slate-600 bg-slate-800/60 text-slate-300 hover:border-slate-500 hover:bg-slate-800"
                        }`}
                      >
                        {isStartingOnline &&
                        selectedTimeControlId === option.id ? (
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
                  className="mb-2 flex items-center gap-2 text-lg font-bold text-cyan-300/80"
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
                          onSelectTimeControl(option.id);
                          onStartOnlineAtTimeControl(option.id);
                        }}
                        data-testid={`mobile-online-time-option-${option.id}`}
                        className={`flex items-center justify-center rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
                          selectedTimeControlId === option.id
                            ? "border-emerald-400 bg-emerald-500/15 text-emerald-100 shadow-[0_0_10px_rgba(52,211,153,0.15)]"
                            : "border-slate-600 bg-slate-800/60 text-slate-300 hover:border-slate-500 hover:bg-slate-800"
                        }`}
                      >
                        {isStartingOnline &&
                        selectedTimeControlId === option.id ? (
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
                  className="mb-2 flex items-center gap-2 text-lg font-bold text-cyan-300/80"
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
                          onSelectTimeControl(option.id);
                          onStartOnlineAtTimeControl(option.id);
                        }}
                        data-testid={`mobile-online-time-option-${option.id}`}
                        className={`flex items-center justify-center rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
                          selectedTimeControlId === option.id
                            ? "border-emerald-400 bg-emerald-500/15 text-emerald-100 shadow-[0_0_10px_rgba(52,211,153,0.15)]"
                            : "border-slate-600 bg-slate-800/60 text-slate-300 hover:border-slate-500 hover:bg-slate-800"
                        }`}
                      >
                        {isStartingOnline &&
                        selectedTimeControlId === option.id ? (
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
            </div>
            <button
              type="button"
              onClick={onStartOnline}
              disabled={isStartingOnline}
              data-testid="online-play-btn"
              className="w-full rounded-xl border border-cyan-400/40 bg-cyan-500/10 px-4 py-3 text-base font-semibold text-cyan-100 transition hover:bg-cyan-500/20 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isStartingOnline ? "در حال ورود..." : "بازی آنلاین"}
            </button>
            <button
              type="button"
              onClick={onOpenFriendPlay}
              data-testid="friend-play-btn"
              className="w-full rounded-xl border border-cyan-400/40 bg-cyan-500/10 px-4 py-3 text-base font-semibold text-cyan-100 transition hover:bg-cyan-500/20"
            >
              بازی با دوست
            </button>
            <button
              type="button"
              onClick={onOpenBotOpponentPicker}
              onPointerEnter={onWarmBotModel}
              onFocus={onWarmBotModel}
              data-testid="offline-play-btn"
              className="w-full rounded-xl border border-cyan-400/40 bg-cyan-500/10 px-4 py-3 text-base font-semibold text-cyan-100 transition hover:bg-cyan-500/20"
            >
              بازی با ربات
            </button>
            <button
              type="button"
              onClick={onStartPersonalGame}
              data-testid="personal-play-btn"
              className="w-full rounded-xl border border-cyan-400/40 bg-cyan-500/10 px-4 py-3 text-base font-semibold text-cyan-100 transition hover:bg-cyan-500/20"
            >
              بازی شخصی
            </button>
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
  onSubmit: () => void;
  isSubmitting: boolean;
  currentPassword: string;
  onCurrentPasswordChange: (value: string) => void;
  newPassword: string;
  onNewPasswordChange: (value: string) => void;
  confirmNewPassword: string;
  onConfirmNewPasswordChange: (value: string) => void;
  onChangePassword: () => void;
  friends: string[];
  incomingRequests: string[];
  outgoingRequests: string[];
  incomingRequestCount: number;
  friendSearchQuery: string;
  onFriendSearchQueryChange: (value: string) => void;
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
  isStartingOnline: boolean;
  friendsLoading: boolean;
}

/**
 * The icons on the account rows. Drawn rather than a font's icons so they match
 * the rest of the page's line weight and take the colour of the row they are in.
 */
function FriendsIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5">
      <path
        d="M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm-8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm0 2c-2.33 0-7 1.17-7 3.5V19h9v-2.5c0-.93.37-1.77 1-2.44-.94-.32-2-.5-3-.5Zm8 0c-.34 0-.72.02-1.13.06.63.66 1.03 1.51 1.03 2.44V19h5v-2.5c0-2.33-4.67-3.5-4.9-3.5Z"
        fill="currentColor"
      />
    </svg>
  );
}

function BellIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5">
      <path
        d="M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22Zm7-6v-5a7 7 0 0 0-5-6.71V3.5a2 2 0 1 0-4 0v.79A7 7 0 0 0 5 11v5l-1.7 1.7a1 1 0 0 0 .7 1.7h16a1 1 0 0 0 .7-1.7L19 16Z"
        fill="currentColor"
      />
    </svg>
  );
}

function ControllerIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5">
      <path
        d="M7 6h10a5 5 0 0 1 4.9 4l1 5A3.5 3.5 0 0 1 18 19c-.83 0-1.6-.4-2.1-1l-1-1.7H9.1l-1 1.7A3 3 0 0 1 2 15l1-5A5 5 0 0 1 7 6Zm.5 3.5v2H6v1.5h1.5V14H9v-1.5h1.5v-2H9v1.5h-1.5V9.5Zm8.5 1a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm2-2a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z"
        fill="currentColor"
      />
    </svg>
  );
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

function LogoutIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5">
      <path
        d="M10 4H5.5A1.5 1.5 0 0 0 4 5.5v13A1.5 1.5 0 0 0 5.5 20H10v-2H5.5V6H10V4Zm6.2 3.2-1.4 1.4 2 2H9v2h7.8l-2 2 1.4 1.4L21 12l-4.8-4.8Z"
        fill="currentColor"
      />
    </svg>
  );
}

/** One figure with its label, for the row of three under the avatar. */
function StatTile({
  label,
  value,
  testId,
}: {
  label: string;
  value: number;
  testId?: string;
}) {
  return (
    <div className="rounded-xl border border-slate-700/70 bg-slate-950/50 px-2 py-3 text-center">
      <p className="text-xl font-bold text-slate-100" data-testid={testId}>
        {toPersianDigits(String(value))}
      </p>
      <p className="mt-0.5 text-[11px] text-slate-400">{label}</p>
    </div>
  );
}

/**
 * A profile avatar: the first letter of the name on a plain disc.
 *
 * No ring and nothing turning. A gradient ring was tried and taken out again: it
 * drew the eye to the decoration rather than the name inside it, and on a page the
 * player is reading something off, a thing that moves on its own is a thing being
 * missed. The letter is the part that identifies anyone, so it gets the whole disc.
 *
 * The tint is still picked from the name, so two players do not share a colour —
 * it is just still rather than in motion.
 */
function ProfileAvatar({ name, size = 64 }: { name: string; size?: number }) {
  const seed = Array.from(name).reduce(
    (total, character) => (total * 31 + character.charCodeAt(0)) % 360,
    0,
  );
  const initial = Array.from(name.trim())[0]?.toUpperCase() ?? "?";

  return (
    <span
      aria-hidden="true"
      className="grid shrink-0 place-items-center rounded-full border border-slate-600/60 font-black text-white"
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.38),
        background: `hsl(${seed} 45% 22%)`,
      }}
    >
      {initial}
    </span>
  );
}

/**
 * One row of the account list: an icon, a name, an optional count, a chevron.
 *
 * Built as a button rather than a link because every destination on it changes
 * what is shown further down the page rather than going somewhere else, and a
 * row that looks like navigation and is not is worse than a row that looks
 * like a control and is.
 */
function ProfileActionRow({
  icon,
  label,
  onSelect,
  testId,
  isActive,
  badge,
  badgeTestId,
}: {
  icon: React.ReactNode;
  label: string;
  onSelect: () => void;
  testId?: string;
  isActive?: boolean;
  badge?: number;
  badgeTestId?: string;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      data-testid={testId}
      aria-pressed={isActive}
      className={[
        "flex w-full items-center gap-3 rounded-xl border px-3 py-3 text-right transition",
        isActive
          ? "border-sky-400/40 bg-sky-400/10 text-sky-50"
          : "border-slate-700/70 bg-slate-950/50 text-slate-200 hover:border-slate-600 hover:bg-slate-900",
      ].join(" ")}
    >
      <span
        className={[
          "grid h-9 w-9 shrink-0 place-items-center rounded-lg",
          isActive
            ? "bg-sky-400/20 text-sky-200"
            : "bg-slate-800/70 text-slate-300",
        ].join(" ")}
      >
        {icon}
      </span>
      {/* Truncated rather than wrapped: a row that breaks onto two lines makes the
          grid it sits in ragged, and half a row's width is not where the decision of
          what a label says belongs. */}
      <span className="min-w-0 flex-1 truncate text-sm font-semibold">
        {label}
      </span>
      {badge && badge > 0 ? (
        <span
          data-testid={badgeTestId}
          className="shrink-0 rounded-full bg-rose-500/90 px-2 py-0.5 text-xs font-bold text-white"
        >
          {badge}
        </span>
      ) : null}
      {/* Points left, because the page is right to left and this is the direction
          out of the row rather than into it. */}
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        className="h-4 w-4 shrink-0 text-slate-500"
      >
        <path
          d="M15.5 4.5 8 12l7.5 7.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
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
    confirmPassword,
    onDraftNameChange,
    onPasswordChange,
    onConfirmPasswordChange,
    onSubmit,
    isSubmitting,
    currentPassword,
    onCurrentPasswordChange,
    newPassword,
    onNewPasswordChange,
    confirmNewPassword,
    onConfirmNewPasswordChange,
    onChangePassword,
    friends,
    incomingRequests,
    outgoingRequests,
    incomingRequestCount,
    friendSearchQuery,
    onFriendSearchQueryChange,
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
    isStartingOnline,
    friendsLoading,
  } = props;

  const isRegisterMode = mode === "register";

  if (isAuthenticated) {
    return (
      <section className="w-full space-y-5 rounded-2xl border border-slate-700 bg-slate-900/70 p-5 shadow-lg">
        {/* The identity, then the numbers, then the things that can be done. In
            that order because it is the order a player arrives with: who am I
            here, how am I doing, what can I change. */}
        <div className="flex items-center gap-4">
          <ProfileAvatar name={profileName} />
          <p
            className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-200"
            data-testid="profile-username-value"
          >
            {profileName}
          </p>
        </div>

        {/* Three numbers rather than a paragraph about them, because each one is a
            single figure and a sentence makes the reader do the arithmetic. */}
        <div className="grid grid-cols-3 gap-2">
          <StatTile
            label="دوستان"
            value={friends.length}
            testId="profile-stat-friends"
          />
          <StatTile
            label="درخواست‌ها"
            value={incomingRequests.length}
            testId="profile-stat-requests"
          />
          <StatTile
            label="خوانده‌نشده"
            value={notificationUnreadCount}
            testId="profile-stat-notifications"
          />
        </div>

        <div className="space-y-2">
          <h3 className="px-1 text-xs font-semibold text-slate-400">
            مدیریت حساب
          </h3>
          {/* Two across once there is room for two. Stacked, the list was five rows
              of a phone-width card on a desktop, which left the panel taller than
              anything else on the page for no reason. One below `sm`, because at a
              phone's width a row cut in half has nowhere to put its label. */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <ProfileActionRow
              icon={<FriendsIcon />}
              label="دوستان"
              onSelect={() => onPanelChange("friends")}
              testId="profile-panel-friends"
              isActive={activePanel === "friends"}
              badge={incomingRequestCount}
            />
            <ProfileActionRow
              icon={<BellIcon />}
              label="نوتیف‌ها"
              onSelect={() => onPanelChange("notifications")}
              testId="profile-panel-notifications"
              isActive={activePanel === "notifications"}
              badge={notificationUnreadCount}
              badgeTestId="notifications-unread-count"
            />
            <ProfileActionRow
              icon={<ControllerIcon />}
              label="بازی‌های من"
              onSelect={() => onPanelChange("games")}
              testId="profile-panel-games"
              isActive={activePanel === "games"}
            />
            <ProfileActionRow
              icon={<KeyIcon />}
              label="تغییر رمز عبور"
              onSelect={() => onPanelChange("password")}
              testId="profile-panel-password"
              isActive={activePanel === "password"}
            />
            <button
              type="button"
              onClick={onLogout}
              data-testid="profile-logout-btn"
              className="flex w-full items-center gap-3 rounded-xl border border-rose-500/30 bg-rose-500/5 px-3 py-3 text-right text-rose-200 transition hover:border-rose-400/50 hover:bg-rose-500/10"
            >
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-rose-500/15 text-rose-300">
                <LogoutIcon />
              </span>
              <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                خروج از حساب
              </span>
            </button>
          </div>
        </div>

        {/* The password form is a panel like the others rather than a card that was
            always on screen: it is the one thing here a player opens deliberately,
            and having three passwords and a submit button sitting under the fold
            pushed the account list itself off the page. */}
        {activePanel === "password" ? (
          <div className="space-y-3 rounded-xl border border-slate-700 bg-slate-950/70 p-4">
            <p className="text-sm font-semibold text-slate-200">
              تغییر رمز عبور
            </p>
            {/* Every password field below is marked dir="ltr", not just this one.
              A password on a Persian page otherwise inherits the page's direction,
              which reverses the order the characters are read in and puts the caret
              at the wrong end of what has been typed: "farzad82" comes back as
              "28dazraf". The words around a field are Persian and stay as they are;
              only the characters being typed are Latin. */}
            <label className="block space-y-2">
              <span className="text-xs text-slate-400">رمز عبور فعلی</span>
              <input
                type="password"
                dir="ltr"
                value={currentPassword}
                onChange={(event) =>
                  onCurrentPasswordChange(event.target.value)
                }
                data-testid="profile-current-password-input"
                className="w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-left text-sm text-slate-100 outline-none ring-cyan-400 transition placeholder:text-right focus:ring-2"
                placeholder="رمز فعلی"
              />
            </label>
            <label className="block space-y-2">
              <span className="text-xs text-slate-400">رمز عبور جدید</span>
              <input
                type="password"
                dir="ltr"
                value={newPassword}
                onChange={(event) => onNewPasswordChange(event.target.value)}
                data-testid="profile-new-password-input"
                className="w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-left text-sm text-slate-100 outline-none ring-cyan-400 transition placeholder:text-right focus:ring-2"
                placeholder="حداقل ۶ کاراکتر"
              />
            </label>
            <label className="block space-y-2">
              <span className="text-xs text-slate-400">
                تکرار رمز عبور جدید
              </span>
              <input
                type="password"
                dir="ltr"
                value={confirmNewPassword}
                onChange={(event) =>
                  onConfirmNewPasswordChange(event.target.value)
                }
                data-testid="profile-confirm-new-password-input"
                className="w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-left text-sm text-slate-100 outline-none ring-cyan-400 transition placeholder:text-right focus:ring-2"
                placeholder="دوباره وارد کنید"
              />
            </label>
            <button
              type="button"
              onClick={onChangePassword}
              disabled={isSubmitting}
              data-testid="profile-change-password-btn"
              className="w-full rounded-lg bg-sky-400/85 px-4 py-2 text-sm font-bold text-slate-950 transition hover:bg-sky-300 disabled:cursor-not-allowed disabled:opacity-60"
            >
              تغییر رمز عبور
            </button>
          </div>
        ) : null}

        {activePanel === "games" ? <MyGamesPanel /> : null}

        {activePanel === "friends" ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold text-slate-200">
                مدیریت دوستان
              </p>
              {incomingRequestCount > 0 ? (
                <span
                  data-testid="friends-incoming-count"
                  className="rounded-full bg-rose-500/20 px-2 py-0.5 text-xs font-semibold text-rose-200"
                >
                  {incomingRequestCount} درخواست جدید
                </span>
              ) : null}
            </div>

            <label className="block space-y-2">
              <span className="text-xs text-slate-400">جستجوی کاربران</span>
              <input
                value={friendSearchQuery}
                onChange={(event) =>
                  onFriendSearchQueryChange(event.target.value)
                }
                data-testid="friends-search-input"
                className="w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-slate-100 outline-none ring-cyan-400 transition focus:ring-2"
                placeholder="نام کاربری دوستت را جستجو کن"
              />
            </label>

            {friendSearchQuery.trim().length >= 2 ? (
              <div className="space-y-2 rounded-lg border border-slate-700 bg-slate-900/70 p-2">
                {friendSearchResults.length === 0 ? (
                  <p
                    className="text-xs text-slate-400"
                    data-testid="friends-search-empty"
                  >
                    کاربری پیدا نشد.
                  </p>
                ) : (
                  friendSearchResults.map((result) => (
                    <div
                      key={result.username}
                      className="flex items-center justify-between rounded-md border border-slate-700 px-2 py-1.5"
                      data-testid={`friends-search-row-${result.username}`}
                    >
                      <p className="text-sm text-slate-100">
                        {result.username}
                      </p>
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
                      ) : (
                        <span className="text-xs text-slate-300">
                          {result.relation === "friend"
                            ? "دوست"
                            : result.relation === "incoming"
                              ? "درخواست از او"
                              : "درخواست ارسال شده"}
                        </span>
                      )}
                    </div>
                  ))
                )}
              </div>
            ) : null}

            <div className="space-y-2">
              <p className="text-xs text-slate-400">درخواست‌های دریافتی</p>
              {incomingRequests.length === 0 ? (
                <p
                  className="text-xs text-slate-500"
                  data-testid="friends-incoming-empty"
                >
                  فعلاً درخواستی نداری.
                </p>
              ) : (
                incomingRequests.map((requester) => (
                  <div
                    key={requester}
                    className="flex items-center justify-between rounded-md border border-slate-700 px-2 py-1.5"
                    data-testid={`friends-incoming-row-${requester}`}
                  >
                    <p className="text-sm text-slate-100">
                      {requester} درخواست دوستی ارسال کرده است.
                    </p>
                    <div className="flex items-center gap-2">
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
                ))
              )}
            </div>

            <div className="space-y-2">
              <p className="text-xs text-slate-400">لیست دوستان</p>
              {friends.length === 0 ? (
                <p
                  className="text-xs text-slate-500"
                  data-testid="friends-list-empty"
                >
                  هنوز دوستی اضافه نشده است.
                </p>
              ) : (
                <div className="space-y-1" data-testid="friends-list">
                  {friends.map((friend) => (
                    <div
                      key={friend}
                      className="flex items-center justify-between rounded-md border border-slate-700 px-2 py-1.5"
                      data-testid={`friends-list-row-${friend}`}
                    >
                      <p className="text-sm text-slate-100">{friend}</p>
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
              )}
            </div>

            {outgoingRequests.length > 0 ? (
              <div className="space-y-2">
                <p className="text-xs text-slate-400">درخواست‌های ارسالی شما</p>
                <div className="space-y-1">
                  {outgoingRequests.map((target) => (
                    <div
                      key={target}
                      className="flex items-center justify-between rounded-md border border-slate-700 px-2 py-1.5"
                      data-testid={`friends-outgoing-row-${target}`}
                    >
                      <p className="text-xs text-slate-300">{target}</p>
                      <button
                        type="button"
                        onClick={() => onCancelOutgoingRequest(target)}
                        disabled={friendsLoading}
                        data-testid={`friends-cancel-request-${target}`}
                        className="rounded-md border border-slate-500 px-2 py-1 text-xs text-slate-200 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        لغو
                      </button>
                    </div>
                  ))}
                </div>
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
                className="rounded-md border border-slate-500 px-2 py-1 text-xs text-slate-200 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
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
                {notifications.map((notification) => (
                  <button
                    type="button"
                    key={notification.id}
                    onClick={() => {
                      if (!notification.read) {
                        onMarkNotificationsRead([notification.id]);
                      }
                    }}
                    data-testid={`notification-item-${notification.id}`}
                    className={[
                      "w-full rounded-md border px-3 py-2 text-right transition",
                      notification.read
                        ? "border-slate-700 bg-slate-900/70 text-slate-300"
                        : "border-sky-400/40 bg-sky-400/10 text-sky-100",
                    ].join(" ")}
                  >
                    <p className="text-sm">{notification.message}</p>
                    <p className="mt-1 text-xs text-slate-400">
                      {formatNotificationTime(notification.createdAt)}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </section>
    );
  }

  return (
    <section className="w-full space-y-4 rounded-2xl border border-slate-700 bg-slate-900/70 p-5 shadow-lg">
      <h2 className="text-center text-xl font-bold text-slate-100">
        ورود / ثبت‌نام
      </h2>
      <p className="text-center text-sm text-slate-300">
        برای بازی با نام کاربری خودت، ابتدا وارد شو یا حساب جدید بساز.
      </p>
      <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-950/60 p-1">
        <button
          type="button"
          onClick={() => onModeChange("login")}
          data-testid="profile-mode-login"
          className={[
            "rounded-lg px-3 py-2 text-sm font-semibold transition",
            !isRegisterMode
              ? "bg-sky-400/85 text-slate-950"
              : "text-slate-200 hover:bg-slate-800",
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
              ? "bg-sky-400/85 text-slate-950"
              : "text-slate-200 hover:bg-slate-800",
          ].join(" ")}
        >
          ثبت‌نام
        </button>
      </div>
      <label className="block space-y-2">
        <span className="text-sm text-slate-200">نام اکانت</span>
        <input
          value={draftName}
          onChange={(event) => onDraftNameChange(event.target.value)}
          data-testid="profile-name-input"
          className="w-full rounded-xl border border-slate-600 bg-slate-950 px-4 py-3 text-sm text-slate-100 outline-none ring-cyan-400 transition focus:ring-2"
          placeholder="مثال: ali_chess"
        />
      </label>
      <label className="block space-y-2">
        <span className="text-sm text-slate-200">رمز عبور</span>
        <input
          type="password"
          dir="ltr"
          value={password}
          onChange={(event) => onPasswordChange(event.target.value)}
          data-testid="profile-password-input"
          className="w-full rounded-xl border border-slate-600 bg-slate-950 px-4 py-3 text-left text-sm text-slate-100 outline-none ring-cyan-400 transition placeholder:text-right focus:ring-2"
          placeholder="حداقل ۶ کاراکتر"
        />
      </label>
      {isRegisterMode ? (
        <label className="block space-y-2">
          <span className="text-sm text-slate-200">تکرار رمز عبور</span>
          <input
            type="password"
            dir="ltr"
            value={confirmPassword}
            onChange={(event) => onConfirmPasswordChange(event.target.value)}
            data-testid="profile-confirm-password-input"
            className="w-full rounded-xl border border-slate-600 bg-slate-950 px-4 py-3 text-left text-sm text-slate-100 outline-none ring-cyan-400 transition placeholder:text-right focus:ring-2"
            placeholder="دوباره وارد کنید"
          />
        </label>
      ) : null}
      <button
        type="button"
        onClick={onSubmit}
        disabled={isSubmitting}
        data-testid={
          isRegisterMode ? "profile-register-btn" : "profile-login-btn"
        }
        className="w-full rounded-xl bg-sky-400/85 px-4 py-3 text-sm font-bold text-slate-950 transition hover:bg-sky-300 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {isSubmitting
          ? "در حال پردازش..."
          : isRegisterMode
            ? "ثبت‌نام"
            : "ورود"}
      </button>
      <button
        type="button"
        onClick={onPlayAsGuest}
        disabled={isStartingOnline}
        data-testid="profile-guest-btn"
        className="w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-3 text-sm font-semibold text-slate-100 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {isStartingOnline
          ? "در حال ورود به عنوان مهمان..."
          : "ورود به عنوان مهمان"}
      </button>
      {profileName ? (
        <p
          className="rounded-lg bg-emerald-500/15 px-3 py-2 text-center text-sm text-emerald-200"
          data-testid="profile-current-name"
        >
          نام ذخیره شده: {profileName}
        </p>
      ) : null}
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

export function HomeShell() {
  const router = useRouter();
  const isDesktop = useIsDesktop();
  const [activeTab, setActiveTab] = useState<FooterTab>("home");
  // Which sidebar row is highlighted. Kept rather than derived from `activeTab` and
  // `activePanel`, because those two do not identify a destination on their own: the
  // profile section is reached by two of the rows and they differ only by panel.
  const [activeSidebarDestinationId, setActiveSidebarDestinationId] = useState(
    SIDEBAR_DESTINATIONS[0].id,
  );
  const [profileMode, setProfileMode] = useState<ProfileMode>("login");
  const [activePanel, setActivePanel] = useState<ProfilePanel>("friends");
  const [homePanel, setHomePanel] = useState<HomePanel>("menu");
  const [profileName, setProfileName] = useState("");
  // Permanent per-account Elo key. Null for guests, who are keyed by their browser.
  const [ratingKey, setRatingKey] = useState<string | null>(null);
  // The name this browser plays under: the account's own, or the guest name that
  // was generated and persisted the first time it needed one. Read after mount,
  // because a name read during the server render would not match the one the
  // client then reads and the row would not survive hydration.
  const [guestName, setGuestName] = useState("");
  const [isLevelPromptOpen, setIsLevelPromptOpen] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isGuestMode, setIsGuestMode] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [friends, setFriends] = useState<string[]>([]);
  const [incomingRequests, setIncomingRequests] = useState<string[]>([]);
  const [outgoingRequests, setOutgoingRequests] = useState<string[]>([]);
  const [incomingRequestCount, setIncomingRequestCount] = useState(0);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [notificationUnreadCount, setNotificationUnreadCount] = useState(0);
  const [friendPresence, setFriendPresence] = useState<FriendPresenceItem[]>(
    [],
  );
  const [incomingGameInvites, setIncomingGameInvites] = useState<
    GameInviteItem[]
  >([]);
  const [friendSearchQuery, setFriendSearchQuery] = useState("");
  const [friendSearchResults, setFriendSearchResults] = useState<
    Array<{ username: string; relation: FriendRelation }>
  >([]);
  const [friendsLoading, setFriendsLoading] = useState(false);
  const [isInviteActionLoading, setIsInviteActionLoading] = useState(false);
  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const [selectedInviteFriendUsername, setSelectedInviteFriendUsername] =
    useState("");
  const [selectedInviteTimeControlId, setSelectedInviteTimeControlId] =
    useState<string>(FRIEND_INVITE_TIME_OPTIONS[0]?.id ?? "10-2");
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const [isStartingOnline, setIsStartingOnline] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [storageReady, setStorageReady] = useState(false);
  const [selectedTimeControlId, setSelectedTimeControlId] = useState<string>(
    ONLINE_TIME_CONTROL_DEFAULT_ID,
  );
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
   * The correspondence list, kept in its own state rather than filtered out of
   * `lobbyGames`.
   *
   * Two arrays rather than one with a flag on the row, because the two are read on
   * different schedules and a merged array would be re-filtered on every poll for the
   * tab that is not even on screen — and, worse, would leave the tab you switched away
   * from showing the other one's games for the length of one render.
   */
  const [correspondenceGames, setCorrespondenceGames] = useState<LobbyGame[]>(
    [],
  );
  const [isLobbyLoading, setIsLobbyLoading] = useState(false);
  const [isCorrespondenceLoading, setIsCorrespondenceLoading] = useState(false);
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
    localStorage.removeItem(PROFILE_USERNAME_STORAGE_KEY);
    clearAllStoredSessions();
    setIsAuthenticated(false);
    setProfileName("");
    setDraftName("");
    setFriends([]);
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
    setActivePanel("friends");
    setFriendSearchQuery("");
    setFriendSearchResults([]);
    setIsGuestMode(false);
    if (message) {
      setBannerMessage(message);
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
            setBannerMessage(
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
        return true;
      } catch {
        if (!silent) {
          setBannerMessage("خطا در دریافت اطلاعات دوستان.");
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
          if (payload.error?.code === "USER_NOT_FOUND") {
            clearAuthState("برای ادامه دوباره وارد حساب کاربری شوید.");
            return false;
          }
          if (!silent) {
            setBannerMessage(
              payload.error?.message ?? "دریافت نوتیف‌ها انجام نشد.",
            );
          }
          return false;
        }

        setNotifications(payload.notifications ?? []);
        setNotificationUnreadCount(payload.unreadCount ?? 0);
        return true;
      } catch {
        if (!silent) {
          setBannerMessage("خطا در دریافت نوتیف‌ها.");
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
          setBannerMessage(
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
    const params = new URLSearchParams(window.location.search);
    const tab = params.get("tab");
    const auth = params.get("auth");

    const destination = SIDEBAR_DESTINATIONS.find((item) => item.id === tab);
    if (destination) {
      setActiveSidebarDestinationId(destination.id);
      setActiveTab(destination.tab);
      if (destination.tab === "profile") {
        setActivePanel(destination.panel ?? "notifications");
      }
    }

    // Which form the sign-in box opens on. Only meaningful with the profile section,
    // where the form lives; anywhere else there is no form to open.
    if (auth === "register" || auth === "login") {
      setProfileMode(auth);
      setPassword("");
      setConfirmPassword("");
    }
  }, []);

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

  useEffect(() => {
    setGuestName(getGuestName());
  }, []);

  // Fetch the signed-in player's rating key. The username is the only identity
  // the profile layer exposes, so the key is looked up from it; it is stable
  // across renames, unlike the username itself.
  useEffect(() => {
    const username = profileName.trim();
    if (!isAuthenticated || !username) {
      setRatingKey(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(
          `/api/profile/rating?username=${encodeURIComponent(username)}`,
        );
        if (!response.ok) return;
        const payload = await response.json();
        if (!cancelled && payload?.ratingKey) {
          setRatingKey(payload.ratingKey);
        }
      } catch {
        // Ratings are optional: without the key the player is simply keyed as a guest.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, profileName]);

  useEffect(() => {
    let cancelled = false;

    const checkStorage = async () => {
      try {
        const response = await fetch("/api/profile?action=health");
        const payload = await parseJsonSafe(response);
        if (!cancelled) {
          setStorageReady(response.ok && payload.status === "ok");
        }
      } catch {
        if (!cancelled) {
          setStorageReady(false);
        }
      }
    };

    void checkStorage();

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
      setIsInviteModalOpen(false);
      setSelectedInviteFriendUsername("");
      setHomePanel("menu");
      return;
    }
    void loadFriendsOverview(profileName, true);
    void loadNotifications(profileName, true);
  }, [isAuthenticated, loadFriendsOverview, loadNotifications, profileName]);

  useEffect(() => {
    if (!isAuthenticated || !profileName.trim()) {
      return;
    }

    const interval = setInterval(() => {
      void loadFriendsOverview(profileName, true);
      void loadNotifications(profileName, true);
    }, 3000);

    return () => clearInterval(interval);
  }, [isAuthenticated, loadFriendsOverview, loadNotifications, profileName]);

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
    setBannerMessage(null);
    try {
      const response = await createRoom({
        name: preferredName,
        timeControlMinutes: selectedTimeControl.timeControlMinutes,
        incrementSeconds: selectedTimeControl.incrementSeconds,
        quickMatch: true,
        ratingKey: isAuthenticated ? ratingKey : null,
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
      const message =
        error instanceof Error ? error.message : "شروع بازی آنلاین ممکن نشد.";
      setBannerMessage(message);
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
   * Stays on this page rather than entering the room. The creator is already on the
   * white seat and their own row is not joinable, so leaving them in front of an
   * empty board would only make them come back here to watch the list; the lobby tab
   * shows the game they opened, which is the useful thing to look at while somebody
   * joins. The row only stays that long, though: it is withdrawn after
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
    setBannerMessage(null);
    try {
      const response = await createRoom({
        name: preferredName,
        timeControlMinutes: clock.minutes,
        incrementSeconds: clock.increment,
        lobbyOpen: true,
        correspondence,
        ratingKey: isAuthenticated ? ratingKey : null,
      });
      // Stored so a reload does not lose the seat: the room is the creator's, and
      // the room page is where they go if they ever want to watch it rather than
      // wait in the list.
      writeStoredSession({
        roomId: response.snapshot.roomId,
        session: response.session,
      });
      setIsCustomGameOpen(false);
      setLobbyTab(correspondence ? "correspondence" : "lobby");
      // Read straight away so the new game is on screen without waiting out the
      // refresh interval.
      await (correspondence
        ? refreshCorrespondenceGames()
        : refreshLobbyGames());
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : "ساخت بازی لابی ممکن نشد.";
      setBannerMessage(message);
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
   * The same read for the correspondence lobby.
   *
   * Separate from the fast list because it is a different question on the server and a
   * different set of rows back, and because the two are polled independently — a
   * correspondence list nobody is waiting for should not be asking for data five times
   * a minute just because the tab next to it is open.
   */
  const refreshCorrespondenceGames = useCallback(async () => {
    setIsCorrespondenceLoading(true);
    try {
      setCorrespondenceGames(
        await fetchLobbyGames(isAuthenticated ? ratingKey : null, true),
      );
    } catch {
      // Nothing to do: the previous list stands.
    } finally {
      setIsCorrespondenceLoading(false);
    }
  }, [isAuthenticated, ratingKey]);

  /**
   * Re-reads whichever list the reader can actually see.
   *
   * Used after an action whose result belongs to the open list — a join that was
   * refused, a withdrawal. Refreshing both would ask for the other one to no purpose,
   * and refreshing a fixed one would leave the visible list stale after a click on the
   * other tab.
   */
  const refreshVisibleLobbyGames = useCallback(() => {
    return lobbyTab === "correspondence"
      ? refreshCorrespondenceGames()
      : refreshLobbyGames();
  }, [lobbyTab, refreshCorrespondenceGames, refreshLobbyGames]);

  /**
   * Starts a quick match at the remembered time control.
   *
   * The phone's menu keeps its own "بازی آنلاین" button, so the choice is whatever the
   * player last picked there rather than the tile they pressed on the desktop lobby.
   */
  const handleStartOnline = async () => {
    if (!isAuthenticated && !hasAnsweredLevelQuestion()) {
      setPendingTimeControlId(null);
      setIsLevelPromptOpen(true);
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
    if (!isAuthenticated && !hasAnsweredLevelQuestion()) {
      setIsLevelPromptOpen(true);
      return;
    }
    await startOnlineGame(optionId);
  };

  /**
   * Keeps whichever list is on screen current.
   *
   * Gated on the tab because a lobby list is a polling read of other people's waiting
   * games: refreshing one while the quick tab is open would ask for data nobody on this
   * screen can use. The tab is held here rather than inside the panel so that gate is
   * the same answer the panel is drawing from.
   *
   * The correspondence list is polled on a longer interval than the fast one. A
   * ten-minute game is waiting for somebody who is at a board right now, so a seat can
   * be taken between one look and the next; a fourteen-day game is waiting for
   * somebody who may not open the site again until tomorrow, and asking for it four
   * hundred times an hour would be the same answer every time.
   */
  useEffect(() => {
    if (
      !isDesktop ||
      activeTab !== "home" ||
      homePanel !== "menu" ||
      lobbyTab === "quick"
    ) {
      return;
    }
    const read =
      lobbyTab === "correspondence"
        ? refreshCorrespondenceGames
        : refreshLobbyGames;
    const interval =
      lobbyTab === "correspondence"
        ? CORRESPONDENCE_REFRESH_MS
        : LOBBY_REFRESH_MS;
    void read();
    const timer = setInterval(() => void read(), interval);
    return () => clearInterval(timer);
  }, [
    activeTab,
    homePanel,
    isDesktop,
    lobbyTab,
    refreshCorrespondenceGames,
    refreshLobbyGames,
  ]);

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
    if (!isAuthenticated && !hasAnsweredLevelQuestion()) {
      setIsLevelPromptOpen(true);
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
    if (!isAuthenticated && !hasAnsweredLevelQuestion()) {
      setIsLevelPromptOpen(true);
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
   * A creator cannot join their own game. The row does not offer it and the seat
   * attempt would refuse it anyway, so this is belt and braces against a click that
   * arrives from a stale render. Both lists are searched because the check is about
   * the seat rather than about which tab the click was made on.
   */
  const handleJoinLobbyGame = async (roomId: string) => {
    const isOwn = [...lobbyGames, ...correspondenceGames].find(
      (game) => game.roomId === roomId,
    )?.isOwn;
    if (isOwn) {
      setBannerMessage(
        "این بازی را خودتان ساخته‌اید و نمی‌توانید به بازی خودتان بپیوندید.",
      );
      return;
    }
    setJoiningLobbyRoomId(roomId);
    setBannerMessage(null);
    try {
      const preferredName = profileName.trim() || getGuestName();
      const response = await joinRoom({
        roomId,
        name: preferredName,
        ratingKey: isAuthenticated ? ratingKey : null,
      });
      writeStoredSession({ roomId, session: response.session });
      router.push(`/online?room=${roomId}`);
    } catch (error: unknown) {
      setBannerMessage(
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
    setBannerMessage(null);
    try {
      await cancelLobbyRoom({
        roomId,
        ratingKey: isAuthenticated ? ratingKey : null,
      });
    } catch (error: unknown) {
      setBannerMessage(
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
      setBannerMessage("نام مهمان باید حداقل ۳ کاراکتر باشد.");
      return;
    }

    setIsGuestMode(true);
    setProfileName(preferredName);
    setDraftName(preferredName);
    setBannerMessage("شما به عنوان مهمان وارد شدید.");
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
    // Imported here rather than at the top of the file on purpose: a static import
    // would pull the engine and the chess client into the home page's initial bundle,
    // costing every visitor ~19KB to serve a hint that most of them never act on.
    void import("@/lib/chess/maia/engine")
      .then((engine) => engine.preloadMaia())
      .catch(() => {
        // Nothing to do. The model loads on demand if the game needs it.
      });
  }, []);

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
      setBannerMessage("برای ادامه باید وارد حساب کاربری شوید.");
      setProfileMode("login");
      setActiveTab("profile");
      return;
    }

    router.push("/personal");
  };

  const handleOpenFriendPlay = () => {
    if (isGuestMode) {
      setBannerMessage(
        "برای استفاده از بازی با دوست باید وارد حساب کاربری شوید.",
      );
      setProfileMode("login");
      setActiveTab("profile");
      return;
    }

    if (!isAuthenticated || !profileName.trim()) {
      setBannerMessage("برای دیدن لیست دوستان اول وارد حساب کاربری شوید.");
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
      setBannerMessage("ارسال دعوت بازی ممکن نیست.");
      return;
    }

    setIsInviteActionLoading(true);
    setBannerMessage(null);
    try {
      const createResponse = await createRoom({
        name: fromUsername,
        timeControlMinutes: selectedTimeControl.timeControlMinutes,
        incrementSeconds: selectedTimeControl.incrementSeconds,
        ratingKey,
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
        setBannerMessage(
          invitePayload.error?.message ?? "ارسال دعوت بازی انجام نشد.",
        );
        return;
      }

      writeStoredSession({ roomId, session: createResponse.session });
      handleCloseInviteModal();
      await loadFriendsOverview(fromUsername, true);
      await loadNotifications(fromUsername, true);
      setBannerMessage(
        `دعوت بازی ${selectedTimeControl.timeControlMinutes}+${selectedTimeControl.incrementSeconds} برای ${toUsername} ارسال شد.`,
      );
      router.push(`/online?room=${roomId}`);
    } catch {
      setBannerMessage("خطا در ارسال دعوت بازی.");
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
      setBannerMessage("ابتدا وارد حساب کاربری شوید.");
      return;
    }

    setIsInviteActionLoading(true);
    setBannerMessage(null);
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
        setBannerMessage(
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
          ratingKey,
        });
        writeStoredSession({
          roomId: invite.roomId,
          session: joinResponse.session,
        });
        setBannerMessage(`دعوت بازی ${invite.fromUsername} را قبول کردی.`);
        router.push(`/online?room=${invite.roomId}`);
      } else {
        setBannerMessage(`دعوت بازی ${invite.fromUsername} رد شد.`);
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "خطا در پاسخ به دعوت بازی.";
      setBannerMessage(message);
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
    setBannerMessage(null);
  };

  const selectedTimeControlLabel =
    ONLINE_TIME_CONTROL_OPTIONS.find(
      (option) => option.id === selectedTimeControlId,
    )?.label ?? "Rapid • 10+2";

  const handleSubmitAuth = async () => {
    if (!storageReady) {
      setBannerMessage(
        "ذخیره‌سازی پایدار حساب کاربری روی سرور فعال نیست. لطفاً به ادمین اطلاع دهید.",
      );
      return;
    }
    const normalized = draftName.trim();
    if (normalized.length < 3) {
      setBannerMessage("نام اکانت باید حداقل ۳ کاراکتر باشد.");
      return;
    }
    if (password.length < 6) {
      setBannerMessage("رمز عبور باید حداقل ۶ کاراکتر باشد.");
      return;
    }
    if (profileMode === "register" && password !== confirmPassword) {
      setBannerMessage("تکرار رمز عبور با رمز عبور یکسان نیست.");
      return;
    }

    setIsSubmitting(true);
    setBannerMessage(null);
    try {
      const response = await fetch(
        `/api/profile?action=${profileMode === "register" ? "register" : "login"}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            profileMode === "register"
              ? { username: normalized, password, confirmPassword }
              : { username: normalized, password },
          ),
        },
      );
      const payload = await parseJsonSafe(response);
      if (!response.ok) {
        setBannerMessage(payload.error?.message ?? "عملیات پروفایل انجام نشد.");
        return;
      }

      const savedName = payload.user?.username ?? normalized;
      localStorage.setItem(PROFILE_USERNAME_STORAGE_KEY, savedName);
      setProfileName(savedName);
      setDraftName(savedName);
      setIsGuestMode(false);
      setIsAuthenticated(true);
      setActiveTab("profile");
      setPassword("");
      setConfirmPassword("");
      setFriendSearchQuery("");
      setFriendSearchResults([]);
      await loadFriendsOverview(savedName, true);
      setBannerMessage(
        profileMode === "register"
          ? "ثبت نام با موفقیت انجام شد."
          : "ورود با موفقیت انجام شد.",
      );
    } catch {
      setBannerMessage("خطا در ارتباط با سرور پروفایل.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleChangePassword = async () => {
    if (!profileName.trim()) {
      setBannerMessage("ابتدا وارد حساب کاربری شوید.");
      return;
    }
    if (!currentPassword) {
      setBannerMessage("رمز عبور فعلی را وارد کنید.");
      return;
    }
    if (newPassword.length < 6) {
      setBannerMessage("رمز عبور جدید باید حداقل ۶ کاراکتر باشد.");
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setBannerMessage("تکرار رمز عبور جدید با هم یکسان نیست.");
      return;
    }

    setIsSubmitting(true);
    setBannerMessage(null);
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
        setBannerMessage(payload.error?.message ?? "تغییر رمز عبور انجام نشد.");
        return;
      }

      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      setBannerMessage("رمز عبور با موفقیت تغییر کرد.");
    } catch {
      setBannerMessage("خطا در ارتباط با سرور پروفایل.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSendFriendRequest = async (targetUsername: string) => {
    const fromUsername = profileName.trim();
    if (!fromUsername) {
      setBannerMessage("ابتدا وارد حساب کاربری شوید.");
      return;
    }

    setFriendsLoading(true);
    setBannerMessage(null);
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
        setBannerMessage(
          payload.error?.message ?? "ارسال درخواست دوستی انجام نشد.",
        );
        return;
      }

      await loadFriendsOverview(fromUsername, true);
      await searchUsers(fromUsername, friendSearchQuery);
      setBannerMessage(`درخواست دوستی برای ${targetUsername} ارسال شد.`);
    } catch {
      setBannerMessage("خطا در ارسال درخواست دوستی.");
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
      setBannerMessage("ابتدا وارد حساب کاربری شوید.");
      return;
    }

    setFriendsLoading(true);
    setBannerMessage(null);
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
        setBannerMessage(
          payload.error?.message ?? "پاسخ به درخواست دوستی انجام نشد.",
        );
        return;
      }

      await loadFriendsOverview(username, true);
      await searchUsers(username, friendSearchQuery);
      setBannerMessage(
        action === "accept"
          ? `درخواست ${fromUsername} تایید شد.`
          : `درخواست ${fromUsername} رد شد.`,
      );
    } catch {
      setBannerMessage("خطا در ثبت پاسخ درخواست دوستی.");
    } finally {
      setFriendsLoading(false);
    }
  };

  const handleCancelOutgoingRequest = async (toUsername: string) => {
    const username = profileName.trim();
    if (!username) {
      setBannerMessage("ابتدا وارد حساب کاربری شوید.");
      return;
    }

    setFriendsLoading(true);
    setBannerMessage(null);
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
        setBannerMessage(
          payload.error?.message ?? "لغو درخواست دوستی انجام نشد.",
        );
        return;
      }

      await loadFriendsOverview(username, true);
      await searchUsers(username, friendSearchQuery);
      setBannerMessage(`درخواست ارسالی به ${toUsername} لغو شد.`);
    } catch {
      setBannerMessage("خطا در لغو درخواست دوستی.");
    } finally {
      setFriendsLoading(false);
    }
  };

  const handleRemoveFriend = async (friendUsername: string) => {
    const username = profileName.trim();
    if (!username) {
      setBannerMessage("ابتدا وارد حساب کاربری شوید.");
      return;
    }

    setFriendsLoading(true);
    setBannerMessage(null);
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
        setBannerMessage(payload.error?.message ?? "حذف دوست انجام نشد.");
        return;
      }

      await loadFriendsOverview(username, true);
      await searchUsers(username, friendSearchQuery);
      setBannerMessage(`${friendUsername} از لیست دوستان حذف شد.`);
    } catch {
      setBannerMessage("خطا در حذف دوست.");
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
        setBannerMessage(
          payload.error?.message ?? "به‌روزرسانی نوتیف‌ها انجام نشد.",
        );
        return;
      }

      if (typeof payload.unreadCount === "number") {
        setNotificationUnreadCount(payload.unreadCount);
      }
      await loadNotifications(username, true);
    } catch {
      setBannerMessage("خطا در به‌روزرسانی نوتیف‌ها.");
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
      if (destination.tab !== "profile") {
        address.searchParams.delete("auth");
      }
      window.history.replaceState(null, "", address);
      // Opening friends from anywhere lands on the friends panel, and opening profile from
      // anywhere lands on the account view rather than on whichever panel was left open.
      if (destination.tab === "profile") {
        setActivePanel(destination.panel ?? "notifications");
      }
    },
    [router],
  );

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
    setBannerMessage(null);
  }, []);

  const handleProfilePanelChange = useCallback((panel: ProfilePanel) => {
    setActivePanel(panel);
    const destination = SIDEBAR_DESTINATIONS.find(
      (item) => item.panel === panel,
    );
    if (destination) {
      setActiveSidebarDestinationId(destination.id);
    }
  }, []);

  const handleLogout = () => {
    clearAuthState("با موفقیت از حساب کاربری خارج شدید.");
    setProfileMode("login");
    setPassword("");
    setConfirmPassword("");
    setCurrentPassword("");
    setNewPassword("");
    setConfirmNewPassword("");
  };

  return (
    <main
      className={[
        "flex min-h-[100dvh] flex-col text-slate-100 lg:flex-row",
        // Two grounds, and which one is the phone's follows the tab.
        //
        // The puzzle tab is the reason there are two at all: a phone gets the near-black
        // the board is drawn on, so the board is not a bright island in a lit room. No
        // other tab has a board, and on a phone the near-black only put a navy card on a
        // black page — so they are the site's navy at every width, which is also what the
        // mobile tab bar under them has always worn.
        activeTab === "puzzle" ? "bg-[#1E1E1E] lg:bg-[#0C1226]" : "bg-[#0C1226]",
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
          friendsBadge={incomingRequestCount}
          isAuthenticated={isAuthenticated}
          username={profileName}
          onOpenAuthForm={(mode) => {
            handleProfileModeChange(mode);
            goToDestination(
              SIDEBAR_DESTINATIONS.find((item) => item.id === "profile") ??
                SIDEBAR_DESTINATIONS[0],
            );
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
          edge of the page. A phone keeps them: there the two are stacked, and the
          padding is what stops the board touching the bezel. */}
      <div
        className={[
          "flex flex-1 justify-center px-4",
          activeTab === "puzzle"
            ? "items-start pt-0 lg:items-stretch lg:px-0"
            : "items-center py-8",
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
            // puzzle tab is uncapped because its board sizes itself against the window
            // height the same way the game board does, and a phone-width column around
            // it would throw that away.
            activeTab === "puzzle"
              ? "max-w-none lg:flex lg:min-h-0 lg:flex-col"
              : // The profile column widens on a desktop for the same reason the lobby
                // does: at the phone width it was a small card adrift in the middle of
                // an empty screen rather than a form anybody would read as a page.
                `max-w-md${
                  activeTab === "home"
                    ? " lg:max-w-3xl"
                    : activeTab === "profile"
                      ? " lg:max-w-xl"
                      : ""
                }`,
          ].join(" ")}
        >
          {bannerMessage ? (
            <p
              className="rounded-lg bg-cyan-500/10 px-4 py-3 text-center text-sm text-cyan-100"
              data-testid="home-banner-message"
            >
              {bannerMessage}
            </p>
          ) : null}

          {activeTab === "home" ? (
            <HomeContent
              onStartOnline={handleStartOnline}
              onStartOnlineAtTimeControl={handleStartOnlineAtTimeControl}
              onOpenFriendPlay={handleOpenFriendPlay}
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
              correspondenceGames={correspondenceGames}
              isCorrespondenceLoading={isCorrespondenceLoading}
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
              onSubmit={handleSubmitAuth}
              isSubmitting={isSubmitting}
              currentPassword={currentPassword}
              onCurrentPasswordChange={setCurrentPassword}
              newPassword={newPassword}
              onNewPasswordChange={setNewPassword}
              confirmNewPassword={confirmNewPassword}
              onConfirmNewPasswordChange={setConfirmNewPassword}
              onChangePassword={handleChangePassword}
              friends={friends}
              incomingRequests={incomingRequests}
              outgoingRequests={outgoingRequests}
              incomingRequestCount={incomingRequestCount}
              friendSearchQuery={friendSearchQuery}
              onFriendSearchQueryChange={setFriendSearchQuery}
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
              isStartingOnline={isStartingOnline}
              friendsLoading={friendsLoading}
            />
          ) : null}

          {activeTab === "puzzle" ? (
            <PuzzleContent
              ratingKey={isAuthenticated ? ratingKey : null}
              playerName={profileName.trim() || guestName || "مهمان"}
            />
          ) : null}
          {isInviteModalOpen ? (
            <section
              className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/70 px-4"
              data-testid="friend-invite-modal"
            >
              <div className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-4 shadow-xl">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-sm font-bold text-slate-100">
                    دعوت به بازی با {selectedInviteFriendUsername}
                  </h3>
                  <button
                    type="button"
                    onClick={handleCloseInviteModal}
                    data-testid="friend-invite-close-btn"
                    className="rounded-md border border-slate-600 px-2 py-1 text-xs text-slate-200 transition hover:bg-slate-800"
                  >
                    بستن
                  </button>
                </div>
                <label className="block space-y-2">
                  <span className="text-xs text-slate-400">زمان بازی</span>
                  <select
                    value={selectedInviteTimeControlId}
                    onChange={(event) =>
                      handleSelectInviteTimeControl(event.target.value)
                    }
                    data-testid="friend-invite-time-select"
                    className="w-full rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none ring-cyan-400 transition focus:ring-2"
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
                  className="w-full rounded-lg bg-cyan-400 px-4 py-2 text-sm font-bold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isInviteActionLoading
                    ? "در حال ارسال..."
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
      {/* The puzzle is played on a warm grey board, so the bar wears ink there and the
          navy everywhere else on the home page. */}
      <MobileTabBar
        activeTab={activeTab}
        tone={activeTab === "puzzle" ? "ink" : "navy"}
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
          const destination = SIDEBAR_DESTINATIONS.find(
            (candidate) => candidate.id === tab,
          ) ?? SIDEBAR_DESTINATIONS.find((candidate) => candidate.tab === tab);
          if (destination) goToDestination(destination);
        }}
      />

      {/* Answering starts the game that opened the question. */}
      <GuestLevelPrompt
        open={isLevelPromptOpen}
        onDismiss={handleLevelPromptDone}
      />
    </main>
  );
}
