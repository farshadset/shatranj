/**
 * Where a browser remembers that it holds a seat in a game.
 *
 * One key per room, rather than one key for everything. A single key meant the
 * newest room overwrote the oldest one, so two tabs — or a retry that replaced the
 * room while the old request was still in flight — left the first tab holding a
 * token the server would not accept, and every call from it came back as "this
 * session is not valid" with nothing on the page to explain why.
 *
 * Everything that reads or writes a seat goes through here, so the key is decided
 * once: the room page, the home page that creates a room, the bot picker, the review
 * page that needs the token, and the sign-out that has to clear every one of them.
 */

const SESSION_STORAGE_PREFIX = "realtime-chess-session";

import type { RoomSession } from "@/lib/chess/types";

export interface StoredSession {
  roomId: string;
  session: RoomSession;
  /** When the seat was last written; older entries have none and sort last. */
  savedAt?: number;
}

export function sessionStorageKey(roomId: string): string {
  return `${SESSION_STORAGE_PREFIX}:${roomId}`;
}

export function readStoredSession(roomId: string): StoredSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(sessionStorageKey(roomId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    if (parsed?.roomId !== roomId || !parsed?.session?.token) return null;
    return parsed;
  } catch {
    // A session this browser cannot read is a session it does not have.
    return null;
  }
}

export function writeStoredSession(payload: StoredSession): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      sessionStorageKey(payload.roomId),
      JSON.stringify({ ...payload, savedAt: Date.now() }),
    );
  } catch {
    // A browser refusing to store the seat is not a reason to fail the game; the
    // seat still exists server-side and a reload will simply ask again.
  }
}

export function clearStoredSession(roomId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(sessionStorageKey(roomId));
  } catch {
    // Nothing to do: the key is already unreachable.
  }
}

const RESULT_SEEN_PREFIX = "realtime-chess-result-seen";

/**
 * Whether the result of this room has already been on screen in this browser.
 *
 * The seat survives a game's end, so a page that finds a finished room among
 * the stored seats would otherwise pull the player back to it on every visit,
 * forever. The room marks its result seen the moment it shows one, and the
 * return check only follows a finished room that has not been marked.
 */
export function roomResultSeen(roomId: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(`${RESULT_SEEN_PREFIX}:${roomId}`) !== null;
  } catch {
    // Unreadable storage: answer "seen" so a broken store cannot trap the
    // player in a redirect loop.
    return true;
  }
}

export function markRoomResultSeen(roomId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`${RESULT_SEEN_PREFIX}:${roomId}`, String(Date.now()));
  } catch {
    // Not remembering this is harmless: the next visit redirects once more.
  }
}

/**
 * Every seat this browser holds, on any room, newest first.
 *
 * The online button uses it to take a player back to a game they left instead
 * of opening a second search beside it.
 */
export function listStoredSessions(): StoredSession[] {
  if (typeof window === "undefined") return [];
  const sessions: StoredSession[] = [];
  try {
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (!key?.startsWith(`${SESSION_STORAGE_PREFIX}:`)) continue;
      const roomId = key.slice(SESSION_STORAGE_PREFIX.length + 1);
      const stored = roomId ? readStoredSession(roomId) : null;
      if (stored) sessions.push(stored);
    }
  } catch {
    // A storage that refuses to be listed holds nothing this page can use.
  }
  return sessions.sort((left, right) => (right.savedAt ?? 0) - (left.savedAt ?? 0));
}

/**
 * Every seat this browser holds, on any room.
 *
 * Only for signing out. Leaving one game is `clearStoredSession` for that game.
 */
export function clearAllStoredSessions(): void {
  if (typeof window === "undefined") return;
  try {
    const doomed: string[] = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (key && key.startsWith(`${SESSION_STORAGE_PREFIX}:`)) doomed.push(key);
    }
    for (const key of doomed) window.localStorage.removeItem(key);
  } catch {
    // Signing out has already cleared the account; a storage that refuses is fine.
  }
}
