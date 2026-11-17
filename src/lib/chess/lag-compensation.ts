/**
 * A per-game bank each seat may draw on when the connection, not the player,
 * ate their clock.
 *
 * A mover pays the full round trip of every move: the clock keeps running
 * while the opponent's move travels down to them and while their own travels
 * back up — about one and a half round trips of network, not thought, that
 * lichess and chess.com do not charge. The bank bounds what a seat can get
 * back, so the compensation cannot be turned into free time by claiming
 * lag: the figure the browser reports about its own connection is only ever
 * a claim, and the bank is what makes acting on the claim safe.
 *
 * The bank starts at three times the per-move gain and refills by the gain
 * each move, capped at seven — lichess's quota shape. The gain scales with
 * the expected length of the game, from a few hundred milliseconds on a
 * bullet clock to the one-second ceiling, which is also what chess.com
 * refunds per move at the fast controls. A bot game has no clock to refund
 * against, and the caller does not ask.
 */

interface SeatBank {
  white?: number;
  black?: number;
  /** When this room last drew from a bank, in the server's frame. */
  at: number;
}

/**
 * The banks live on `globalThis` for the same reason the lag records and the
 * live-room overlay's rooms do: Next compiles every route into its own bundle,
 * and a game's moves can arrive through more than one — a player's move and
 * their bot's reply are different routes. A bank that forked per bundle would
 * refund more than the budget it was meant to keep.
 */
const BANKS_KEY = "__chillichessLagBanks";

type BankStore = Map<string, SeatBank>;

function banks(): BankStore {
  const scope = globalThis as unknown as Record<string, unknown>;
  const existing = scope[BANKS_KEY] as BankStore | undefined;
  if (existing) return existing;
  const created: BankStore = new Map();
  scope[BANKS_KEY] = created;
  return created;
}

/** A room's bank is housekeeping once nobody has drawn from it for this long. */
const BANK_TTL_MS = 10 * 60_000;
/** Upper bound on rooms tracked at once; the connection-lag records hold 1_000. */
const BANKS_LIMIT = 1_000;

/**
 * How much lag a move may draw from the bank, per move.
 *
 * The expected length is the initial time plus the increment over a typical
 * forty-move game, and the gain is the tenth of it that lichess grants,
 * never above one second.
 */
export function lagGainMs(timeControlMs: number, incrementMs: number): number {
  const estimatedLengthSec =
    (Math.max(0, timeControlMs) + 40 * Math.max(0, incrementMs)) / 1000;
  const gainMs = (0.4 * estimatedLengthSec + 15) * 10;
  return Math.round(Math.min(1_000, Math.max(0, gainMs)));
}

export function lagBankCapMs(timeControlMs: number, incrementMs: number): number {
  return 7 * lagGainMs(timeControlMs, incrementMs);
}

/**
 * What this seat may refund on the move about to be charged.
 *
 * The caller clamps this against the seat's own reported lag and the elapsed
 * time itself; a refund can soften a move but never hand out time the mover
 * did not spend.
 */
export function planLagRefund(
  roomId: string,
  seat: "white" | "black",
  timeControlMs: number,
  incrementMs: number,
): number {
  const bank = banks().get(roomId)?.[seat];
  if (bank === undefined) return 3 * lagGainMs(timeControlMs, incrementMs);
  return Math.max(0, Math.round(bank));
}

/**
 * Draws the refund from the bank and lets it refill, after the move that
 * spent it has actually been applied. A failed or rejected move commits
 * nothing.
 */
export function commitLagRefund(
  roomId: string,
  seat: "white" | "black",
  refundMs: number,
  timeControlMs: number,
  incrementMs: number,
): void {
  const now = Date.now();
  const gainMs = lagGainMs(timeControlMs, incrementMs);
  const capMs = 7 * gainMs;
  const room = banks().get(roomId) ?? { at: now };
  const spent = Math.max(0, Math.round(refundMs));
  room[seat] = Math.min(capMs, Math.max(0, Math.round(room[seat] ?? 3 * gainMs)) - spent + gainMs);
  room.at = now;
  banks().set(roomId, room);
  sweep(now);
}

function sweep(now: number): void {
  if (banks().size > BANKS_LIMIT * 0.9) {
    for (const [roomId, seats] of banks()) {
      if (now - seats.at > BANK_TTL_MS) banks().delete(roomId);
    }
  }
  while (banks().size > BANKS_LIMIT) {
    const oldest = banks().keys().next();
    if (oldest.done) return;
    banks().delete(oldest.value);
  }
}
