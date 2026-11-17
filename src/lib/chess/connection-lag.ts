/**
 * Where each seat's connection quality is kept.
 *
 * The number is the round-trip time a browser measured on its own poll and sent
 * back in an `x-chess-lag` header, so it is a claim about its own connection —
 * display data, clamped to a wide window. One decision now reads it: the
 * mover's lag refund, which the bank in `lag-compensation.ts` bounds to a few
 * seconds per game, so a padded claim buys a padded refund only inside that
 * bank. Kept in memory beside the live-room overlay rather than in the
 * database: a lag figure changes with every poll, and a write per poll per player
 * is exactly the kind of load the shared database must not carry for something a
 * dot on a name explains.
 */

interface LagEntry {
  lagMs: number;
  /** When this seat last reported, in the server's frame. */
  at: number;
}

/**
 * The records live on `globalThis`, not in this module, for the same reason the
 * live-room overlay's rooms do: Next compiles every route into its own bundle,
 * so a module-level `Map` is a different map in the route that records a seat's
 * poll and the route that charges its move. The lag refund reads the figure the
 * poll wrote — across that boundary, the one object every bundle shares is the
 * only place the two can meet.
 */
const RECORDS_KEY = "__chillichessLagRecords";

type LagRecords = Map<string, { white?: LagEntry; black?: LagEntry }>;

function records(): LagRecords {
  const scope = globalThis as unknown as Record<string, unknown>;
  const existing = scope[RECORDS_KEY] as LagRecords | undefined;
  if (existing) return existing;
  const created: LagRecords = new Map();
  scope[RECORDS_KEY] = created;
  return created;
}

/** A report older than this is housekeeping, not state. */
const ENTRY_TTL_MS = 10 * 60_000;
/** Upper bound on rooms tracked at once; the live-room overlay holds 500. */
const RECORDS_LIMIT = 1_000;
/** The widest lag worth storing; anything above is "the wire is gone", not a number. */
export const MAX_REPORTED_LAG_MS = 60_000;

/**
 * How long a seat may stay silent in an active two-player game before the server
 * declares them the loser. The page counts the same thirty down beside the bars;
 * this number is the one that decides, and the page's copy of it must match.
 */
export const DISCONNECT_GRACE_MS = 30_000;

/**
 * How fresh the OTHER seat's last report must be for this room to be settled for
 * disconnection. The verdict needs a witness: if the watcher has also gone quiet,
 * nobody is there to be told they won, and the game is left to its clock.
 */
const WITNESS_FRESH_MS = 15_000;

/**
 * Drops rooms nobody has reported to for the TTL, and the oldest ones when the
 * map has grown past its bound. Run on every write, which is every poll: two
 * full sweeps per second across a map of a few hundred entries is nothing.
 */
function sweep(now: number): void {
  if (records().size > RECORDS_LIMIT * 0.9) {
    for (const [roomId, seats] of records()) {
      if (now - (seats.white?.at ?? seats.black?.at ?? 0) > ENTRY_TTL_MS) {
        records().delete(roomId);
      }
    }
  }
  while (records().size > RECORDS_LIMIT) {
    const oldest = records().keys().next();
    if (oldest.done) return;
    records().delete(oldest.value);
  }
}

export function recordSeatLag(roomId: string, seat: "white" | "black", lagMs: number): void {
  const now = Date.now();
  const clamped = Math.min(Math.max(Math.round(lagMs), 0), MAX_REPORTED_LAG_MS);
  const room = records().get(roomId) ?? {};
  room[seat] = { lagMs: clamped, at: now };
  records().set(roomId, room);
  sweep(now);
}

/**
 * What the OTHER seat last reported, and how long ago.
 *
 * `ageMs` is what lets the reader's page say "disconnected": the value stops
 * changing the moment the opponent stops polling, and the age is the witness.
 */
export function opponentLag(
  roomId: string,
  seat: "white" | "black",
): { lagMs: number; ageMs: number } | null {
  const room = records().get(roomId);
  const other = seat === "white" ? room?.black : room?.white;
  if (!other) return null;
  return { lagMs: other.lagMs, ageMs: Math.max(0, Date.now() - other.at) };
}

/**
 * What THIS seat last reported about its own connection.
 *
 * The lag refund reads the mover's own claim on the move about to be charged;
 * the bank in `lag-compensation.ts` is what bounds acting on it. `null` when
 * the seat has never polled — no claim, no refund.
 */
export function seatLag(roomId: string, seat: "white" | "black"): number | null {
  const own = seat === "white" ? records().get(roomId)?.white : records().get(roomId)?.black;
  if (!own) return null;
  return own.lagMs;
}

/**
 * Declares a silent seat the loser of an active two-player game.
 *
 * Set by the room service; the sweeper below is deliberately free of any knowledge
 * of games, versions or outcomes — it only watches silences and reports them.
 */
type DisconnectSettle = (roomId: string, seat: "white" | "black") => Promise<unknown>;

/**
 * Watches the reports for a seat that has gone silent past the grace, while the
 * other seat is still at the board, and hands the verdict to the room service.
 *
 * A poll is a heartbeat: a seat that polls stops appearing in the response, and the
 * silence itself is the evidence. Only the last thirty seconds are decided here —
 * a game where BOTH seats went quiet is left alone, because there is no winner to
 * tell and the clock and the stale-close sweep already own that outcome. A bot game
 * never even enters this map with two seats, so it can never be settled by it.
 */
export function startDisconnectSweeper(settle: DisconnectSettle): void {
  const globalForSweeper = globalThis as unknown as {
    chilliDisconnectSweeperRunning?: boolean;
  };
  if (globalForSweeper.chilliDisconnectSweeperRunning) return;
  globalForSweeper.chilliDisconnectSweeperRunning = true;

  const sweep = async () => {
    const now = Date.now();
    for (const [roomId, seats] of records()) {
      const white = seats.white;
      const black = seats.black;
      // Both seats reporting is the shape of a live two-player game; anything else
      // (a waiting room, a bot game's single seat) is not this sweeper's business.
      if (!white || !black) continue;
      const whiteGone = now - white.at > DISCONNECT_GRACE_MS;
      const blackGone = now - black.at > DISCONNECT_GRACE_MS;
      if (whiteGone === blackGone) continue;
      const gone = whiteGone ? "white" : "black";
      const witness = whiteGone ? black : white;
      if (now - witness.at > WITNESS_FRESH_MS) continue;
      try {
        await settle(roomId, gone);
      } catch (error) {
        console.warn(
          "[connection-lag] settling a disconnected player failed",
          roomId,
          gone,
          error,
        );
      } finally {
        // One attempt per silence, whatever the outcome: a seat that returns
        // re-registers on its next poll, and a room that could not be settled is
        // left to the clock it already has. Without this the sweep would ask the
        // same finished question every 2.5 seconds for as long as the row lived.
        records().delete(roomId);
      }
    }
  };

  const timer = setInterval(() => {
    void sweep();
  }, 2_500);
  // The timer must not keep a process alive on its own account: the server is the
  // one thing that never exits, and a dev restart should not hang on a sweep.
  if (typeof timer.unref === "function") timer.unref();
}
