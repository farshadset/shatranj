/**
 * Where each seat's connection quality is kept.
 *
 * The number is the round-trip time a browser measured on its own poll and sent
 * back in an `x-chess-lag` header, so it is a claim about its own connection and
 * nothing more — display data, clamped to a wide window and never trusted with a
 * decision. Kept in memory beside the live-room overlay rather than in the
 * database: a lag figure changes with every poll, and a write per poll per player
 * is exactly the kind of load the shared database must not carry for something a
 * dot on a name explains.
 */

interface LagEntry {
  lagMs: number;
  /** When this seat last reported, in the server's frame. */
  at: number;
}

const records = new Map<string, { white?: LagEntry; black?: LagEntry }>();

/** A report older than this is housekeeping, not state. */
const ENTRY_TTL_MS = 10 * 60_000;
/** Upper bound on rooms tracked at once; the live-room overlay holds 500. */
const RECORDS_LIMIT = 1_000;
/** The widest lag worth storing; anything above is "the wire is gone", not a number. */
export const MAX_REPORTED_LAG_MS = 60_000;

/**
 * Drops rooms nobody has reported to for the TTL, and the oldest ones when the
 * map has grown past its bound. Run on every write, which is every poll: two
 * full sweeps per second across a map of a few hundred entries is nothing.
 */
function sweep(now: number): void {
  if (records.size > RECORDS_LIMIT * 0.9) {
    for (const [roomId, seats] of records) {
      if (now - (seats.white?.at ?? seats.black?.at ?? 0) > ENTRY_TTL_MS) {
        records.delete(roomId);
      }
    }
  }
  while (records.size > RECORDS_LIMIT) {
    const oldest = records.keys().next();
    if (oldest.done) return;
    records.delete(oldest.value);
  }
}

export function recordSeatLag(roomId: string, seat: "white" | "black", lagMs: number): void {
  const now = Date.now();
  const clamped = Math.min(Math.max(Math.round(lagMs), 0), MAX_REPORTED_LAG_MS);
  const room = records.get(roomId) ?? {};
  room[seat] = { lagMs: clamped, at: now };
  records.set(roomId, room);
  sweep(now);
}

/**
 * What the other seat last reported, and how long ago.
 *
 * `ageMs` is what lets the reader's page say "disconnected": the value stops
 * changing the moment the opponent stops polling, and the age is the witness.
 */
export function opponentLag(
  roomId: string,
  seat: "white" | "black",
): { lagMs: number; ageMs: number } | null {
  const room = records.get(roomId);
  const other = seat === "white" ? room?.black : room?.white;
  if (!other) return null;
  return { lagMs: other.lagMs, ageMs: Math.max(0, Date.now() - other.at) };
}
