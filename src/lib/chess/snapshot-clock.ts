import type { RoomSnapshot } from "@/lib/chess/types";

export function adoptSnapshot(
  next: RoomSnapshot,
  current: RoomSnapshot | null = null,
  now = Date.now(),
): RoomSnapshot {
  if (next.clocksTakenAt) return next;
  if (current) {
    const samePosition =
      current.roomId === next.roomId &&
      current.status === next.status &&
      current.turn === next.turn &&
      current.activeSince === next.activeSince &&
      current.fen === next.fen;
    if (samePosition) {
      if (
        next.whiteTimeMs > current.whiteTimeMs ||
        next.blackTimeMs > current.blackTimeMs
      ) {
        return {
          ...next,
          whiteTimeMs: current.whiteTimeMs,
          blackTimeMs: current.blackTimeMs,
          clocksTakenAt: current.clocksTakenAt ?? now,
        };
      }
      const sameClock =
        next.whiteTimeMs === current.whiteTimeMs &&
        next.blackTimeMs === current.blackTimeMs;
      return {
        ...next,
        clocksTakenAt:
          sameClock && current.clocksTakenAt ? current.clocksTakenAt : now,
      };
    }
  }
  return { ...next, clocksTakenAt: now };
}
