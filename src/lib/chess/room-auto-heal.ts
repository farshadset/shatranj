import { reportAutoRecovery } from "@/lib/telemetry/recovery";

const GUARD_PREFIX = "realtime-chess-auto-reload:";
const GUARD_MS = 12_000;
const RELOAD_DELAY_MS = 900;

function storage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Clears the reload guard for a room the page has just read successfully.
 *
 * The guard exists to stop a broken page from reloading itself in a loop. Once a
 * healthy snapshot arrives the room has recovered, so the next incident is allowed
 * its own repair instead of inheriting the previous one's cooldown.
 */
export function markRoomHealthy(roomId: string): void {
  try {
    storage()?.removeItem(`${GUARD_PREFIX}${roomId}`);
  } catch {
    // Storage is optional here; a page without it simply keeps the guard.
  }
}

/**
 * Refreshes the room page once, without asking the player to press anything.
 *
 * Every automatic repair that cannot finish in place ends here: a boot read that
 * never answered, a search the server would not renew, a room state the page can no
 * longer reconcile. The short delay lets the current state paint its calm "repairing"
 * line first, and the storage guard keeps two failing reads from turning into a
 * reload loop. Returns false when the guard is still cooling down, so the caller can
 * keep its background check running instead of pretending a reload happened.
 */
export function requestAutoReload(roomId: string, reason: string): boolean {
  if (typeof window === "undefined") return false;

  const store = storage();
  if (!store) return false;

  try {
    const key = `${GUARD_PREFIX}${roomId}`;
    const now = Date.now();
    const last = Number(store.getItem(key) ?? 0);
    if (Number.isFinite(last) && last > 0 && now - last < GUARD_MS) {
      return false;
    }
    store.setItem(key, String(now));
  } catch {
    return false;
  }

  reportAutoRecovery("page-reload", { roomId, detail: { reason } });
  window.setTimeout(() => {
    window.location.reload();
  }, RELOAD_DELAY_MS);
  return true;
}
