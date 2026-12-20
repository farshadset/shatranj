import { Chess, type Move } from "chess.js";
import {
  applyGameMove,
  readGame,
  readGameChat,
  readGameMoves,
  StaleGameVersionError,
  type GameChatRow,
  type GameRow,
} from "./supabase-game-store";
import { dbClockNow, ensureDbClockFresh } from "./db-clock";
import { notifyRoomChanged } from "@/lib/chess/realtime-notify";
import { resolveOutcome } from "./outcome";
import { chessFromStoredGame } from "./stored-position";
import type {
  LastMove,
  MoveHistoryEntry,
  PieceCode,
  PlayerColor,
  RoomStatus,
} from "./types";

/**
 * The room a move happens in is this process's memory, not a database row.
 *
 * Every move used to pay four round trips to a database in another region before
 * the mover heard anything back, and the opponent's bell rang only after the
 * write returned. The row in Postgres is the durable record, not the playing
 * surface: an active game is held here, moves are applied to it in memory, and
 * each write is mirrored to the database immediately after — off the request's
 * critical path, so a move answers in microseconds and the doorbell rings the
 * moment the position changes.
 *
 * The overlay is seeded once per room per process (the first poll or move after
 * a restart reads the row once), and everything after that is served from it.
 * Control-plane actions — resigning, offering a draw, accepting a rematch —
 * flush the pending writes first and then work on the database row, so their
 * existing version-guarded code sees the true state.
 *
 * Writes are checkpointed, not mirrored one per move: a non-correspondence
 * game's buffered writes land in the database after eight plies or five idle
 * seconds, whichever comes first, and every write that ends the game (a mate,
 * a flag, a resignation) lands at once. Correspondence games keep the old
 * one-write-per-move mirror — they are read by a different player days apart,
 * and a move that reaches the database only tomorrow is a move that never
 * happened. The checkpoint is the crash budget: a container that dies between
 * checkpoints loses at most the last few moves of the games it was holding,
 * and the idle timer keeps that window at seconds, not the game's length.
 *
 * When a mirror write fails its version check, the row has been finished by
 * something outside this process — the hourly clock closer above all. The
 * overlay then re-reads the row and adopts it instead of retrying forever:
 * the game is over, and memory has no business keeping it alive.
 */

export interface LiveRoom {
  /** The authoritative row while the room is live here. */
  row: GameRow;
  chess: Chess;
  /** Writes applied in memory that have not been mirrored yet. */
  pending: BufferedWrite[];
  /** The database's version after the last successful mirror. */
  persistedVersion: number;
  /** The full move list, seeded from the database and extended per move. */
  moveEntries: MoveHistoryEntry[];
  chat: GameChatRow[];
  flushChain: Promise<void>;
  flushRetryTimer: ReturnType<typeof setTimeout> | null;
  /** The idle checkpoint, armed while writes are buffered and none are due. */
  checkpointTimer: ReturnType<typeof setTimeout> | null;
  /** When the row was last read from the database; the reconciliation is measured from it. */
  lastCheckedAt: number;
}

/**
 * One un-mirrored write, shaped exactly like `applyGameMove`'s input.
 *
 * `expectedVersion` is filled in at mirror time — the database's version before
 * this write — because the version the move was applied against in memory
 * counts memory writes that are still ahead of the database.
 */
interface BufferedWrite {
  roomId: string;
  from: string;
  to: string;
  san: string;
  piece: string;
  fen: string;
  pgn: string;
  turn: string;
  whiteTimeMs: number;
  blackTimeMs: number;
  incrementMs: number;
  winner: string | null;
  drawReason: string | null;
  lastMove: LastMove | null;
  activeSince: number | null;
  status: string;
  clearDrawOffer: boolean;
  /** What the mover claimed its round trip was; recorded on the move row. */
  lagClaimMs: number;
  /** The refund the server offered this move, recorded on the move row. */
  lagRefundMs: number;
  /** When the write entered the buffer; the idle checkpoint is measured from it. */
  bufferedAt: number;
}

/**
 * How many plies may pile up before the mirror forces a checkpoint, and how
 * long buffered writes may sit before the idle timer lands them. The pair is
 * the crash budget from the module doc: eight plies, five seconds.
 */
const CHECKPOINT_PLIES = 8;
const CHECKPOINT_IDLE_MS = 5_000;

/**
 * How long a live room may go without the row being read again.
 *
 * Buffered writes notice an externally finished row the moment their mirror
 * fails the version check, but a room with nothing buffered has no mirror to
 * fail — the hourly closer's verdict would stay invisible for as long as the
 * game went on. One row read per window per room keeps that from being
 * unbounded, without putting a read back on every poll.
 */
const RECONCILE_IDLE_MS = 10_000;

/**
 * The rooms and the in-flight seeds live on `globalThis`, not in this module.
 *
 * Next compiles every route into its own server bundle, so a module-level `Map`
 * is a different map in the route that applies a move and the route that polls
 * the room. Each copy would seed the same room independently, buffer its own
 * writes, and race its own mirror against the other's — every write failing the
 * version guard forever. `globalThis` is the one object every bundle in the
 * process shares, and the keys are namespaced so nothing else can collide with
 * them.
 */
const ROOMS_KEY = "__chillichessLiveRooms";
const SEEDS_KEY = "__chillichessLiveRoomSeeds";

type LiveRoomStore = Map<string, LiveRoom>;
type SeedStore = Map<string, Promise<LiveRoom | null>>;

function liveRooms(): LiveRoomStore {
  const scope = globalThis as unknown as Record<string, unknown>;
  const existing = scope[ROOMS_KEY] as LiveRoomStore | undefined;
  if (existing) return existing;
  const created: LiveRoomStore = new Map();
  scope[ROOMS_KEY] = created;
  return created;
}

function seedingLive(): SeedStore {
  const scope = globalThis as unknown as Record<string, unknown>;
  const existing = scope[SEEDS_KEY] as SeedStore | undefined;
  if (existing) return existing;
  const created: SeedStore = new Map();
  scope[SEEDS_KEY] = created;
  return created;
}

const MAX_LIVE_ROOMS = 500;

export function getLiveRoom(roomId: string): LiveRoom | undefined {
  return liveRooms().get(roomId);
}

/**
 * Whether this room is being played in memory, and is still an active game.
 * A finished game leaves the overlay: the database row is complete and every
 * later read is served from it, exactly as before.
 */
export function hasLiveRoom(roomId: string): boolean {
  const live = liveRooms().get(roomId);
  return live !== undefined && live.row.status === "active";
}

/**
 * Reads the room's row, move list and chat once, and keeps them.
 *
 * Called on the first poll or move that touches an active room in this
 * process. A failure to seed is not an error the caller sees: the room simply
 * stays on the database path and the next request tries again.
 */
export function seedLiveRoom(row: GameRow): Promise<LiveRoom | null> {
  const existing = liveRooms().get(row.room_id);
  if (existing) return Promise.resolve(existing);
  const inFlight = seedingLive().get(row.room_id);
  if (inFlight) return inFlight;

  const seed = (async () => {
    try {
      // The offset measurement rides the same wait as the reads: a room's
      // first charge must not run against an unmeasured wall.
      const [moves, chat] = await Promise.all([
        readGameMoves(row.room_id),
        readGameChat(row.room_id),
        ensureDbClockFresh(),
      ]);
      const chess = chessFromStoredGame(row, moves);
      const live: LiveRoom = {
        row,
        chess,
        pending: [],
        persistedVersion: row.version,
        moveEntries: moves.map(toMoveEntry),
        chat,
        flushChain: Promise.resolve(),
        flushRetryTimer: null,
        checkpointTimer: null,
        lastCheckedAt: Date.now(),
      };
      if (liveRooms().size >= MAX_LIVE_ROOMS) evictIdleRooms();
      liveRooms().set(row.room_id, live);
      return live;
    } catch (error) {
      console.warn(
        "[live-room] could not seed in-memory state, staying on the database path",
        row.room_id,
        error,
      );
      return null;
    } finally {
      seedingLive().delete(row.room_id);
    }
  })();

  seedingLive().set(row.room_id, seed);
  return seed;
}

export function dropLiveRoom(roomId: string): void {
  const live = liveRooms().get(roomId);
  if (live?.flushRetryTimer) clearTimeout(live.flushRetryTimer);
  if (live?.checkpointTimer) clearTimeout(live.checkpointTimer);
  liveRooms().delete(roomId);
}

/**
 * Evicts finished or fully-mirrored rooms when the map is full. A room with
 * un-mirrored writes is never evicted: losing those writes is exactly what the
 * mirror exists to prevent, so an overflowing map is allowed to grow instead.
 */
function evictIdleRooms(): void {
  for (const [roomId, live] of liveRooms()) {
    if (liveRooms().size < MAX_LIVE_ROOMS) return;
    if (live.pending.length === 0 && live.row.status !== "active") {
      dropLiveRoom(roomId);
    }
  }
}

export interface LiveMoveError {
  code: "INVALID_STATE" | "INVALID_MOVE";
}

/**
 * Applies a move to the live room and buffers its mirror write.
 *
 * The verdict on the clock comes before the move, the same order
 * `apply_game_move` reads them in: a player whose time was gone has not
 * completed a move, so the position is left as it was and the row records the
 * loss on time. The remaining time is charged against the anchor the previous
 * move set, read on the database's wall — the anchor may have been stamped by
 * `join_game`, a database-path move or this process, and `dbClockNow` is the
 * one wall every one of them shares, so the verdict here and the verdict a
 * database-path move hands down can never disagree by the distance between
 * two rooms' clocks.
 *
 * `lagRefundMs` is the server-bounded part of the elapsed that was connection
 * rather than thought. It is clamped to the elapsed it is subtracted from: a
 * laggy move can cost nothing, but never pays the mover. `lagClaimMs` is the
 * figure that bound it, carried into the mirror so the move row can show both.
 */
export function applyLiveMove(
  live: LiveRoom,
  input: {
    from: string;
    to: string;
    promotion?: string;
    lagRefundMs?: number;
    lagClaimMs?: number;
  },
):
  | { kind: "flagged"; row: GameRow }
  | { kind: "applied"; row: GameRow; ended: boolean; move: Move }
  | LiveMoveError {
  const row = live.row;
  if (row.status !== "active") {
    return { code: "INVALID_STATE" };
  }

  let move: Move;
  try {
    move = live.chess.move({
      from: input.from,
      to: input.to,
      promotion: input.promotion ?? "q",
    });
  } catch {
    return { code: "INVALID_MOVE" };
  }

  // The row's move_count counts plies across checkpoints and restarts; the
  // chess object may have been hydrated from a FEN without its history.
  const nextPly = Number(row.move_count ?? 0) + 1;
  const outcome = resolveOutcome(live.chess, nextPly);

  let whiteMs = row.white_time_ms;
  let blackMs = row.black_time_ms;
  let nextAnchor: number | null = null;
  const refund = Math.max(0, Math.round(input.lagRefundMs ?? 0));

  if (!row.opponent_is_bot && row.active_since) {
    const rawElapsed = Math.max(0, dbClockNow() - Date.parse(row.active_since));
    const elapsed = Math.max(0, rawElapsed - Math.min(refund, rawElapsed));
    if (row.turn === "white") {
      whiteMs = Math.max(0, Math.floor(whiteMs - elapsed));
    } else {
      blackMs = Math.max(0, Math.floor(blackMs - elapsed));
    }
    if ((row.turn === "white" ? whiteMs : blackMs) <= 0) {
      // The move was already played on the chess object to reach the clock
      // arithmetic; the verdict precedes it, so the position goes back to
      // exactly what it was before the attempt.
      live.chess.undo();
      settleTimeout(live);
      return { kind: "flagged", row };
    }
    if (row.turn === "white") {
      whiteMs += row.increment_ms;
    } else {
      blackMs += row.increment_ms;
    }
    nextAnchor = dbClockNow();
  }

  const buffered: BufferedWrite = {
    roomId: row.room_id,
    from: move.from,
    to: move.to,
    san: move.san,
    piece: `${move.color}${move.piece}` as PieceCode,
    fen: live.chess.fen(),
    pgn: live.chess.pgn(),
    turn: normalizeColor(live.chess.turn()),
    whiteTimeMs: whiteMs,
    blackTimeMs: blackMs,
    incrementMs: row.increment_ms,
    winner: outcome.winner,
    drawReason: outcome.drawReason,
    lastMove: { from: move.from, to: move.to, san: move.san },
    // A finished game has nothing to drain; otherwise the other side's turn
    // starts now.
    activeSince: outcome.status !== "active"
      ? null
      : nextAnchor,
    status: outcome.status,
    // A move declines a pending draw offer, matching the database rules.
    clearDrawOffer: true,
    // The clock above spent `refund`; the move row is where the policy becomes
    // auditable, so the claim and the refund travel with the mirror.
    lagClaimMs: Math.max(0, Math.round(input.lagClaimMs ?? 0)),
    lagRefundMs: refund,
    bufferedAt: Date.now(),
  };

  row.fen = buffered.fen;
  row.pgn = buffered.pgn;
  row.move_count = nextPly;
  row.turn = buffered.turn;
  row.winner = buffered.winner;
  row.draw_reason = buffered.drawReason;
  row.last_move = buffered.lastMove as unknown as GameRow["last_move"];
  row.draw_offer = null;
  row.white_time_ms = whiteMs;
  row.black_time_ms = blackMs;
  row.active_since =
    buffered.activeSince !== null
      ? new Date(buffered.activeSince).toISOString()
      : null;
  row.status = outcome.status;
  row.version += 1;
  row.updated_at = new Date().toISOString();

  live.pending.push(buffered);
  live.moveEntries.push({
    from: move.from,
    to: move.to,
    san: move.san,
    piece: buffered.piece as PieceCode,
    createdAt: Date.now(),
    whiteTimeMs: whiteMs,
    blackTimeMs: blackMs,
  });

  notifyRoomChanged(row.room_id);
  // A finished game, a correspondence game and the opening pair land at once:
  // each opening ply hands the countdown to the next side, so the database must
  // agree with the board before the response returns. The rest wait for the
  // checkpoint, and the answering request never touches the database.
  scheduleMirror(
    live,
    outcome.status !== "active" || row.correspondence === true || nextPly <= 2,
  );

  return { kind: "applied", row, ended: outcome.status !== "active", move };
}

/**
 * Drains the side to move's clock to this moment.
 *
 * Mirrors `read_game_clock`: the non-moving side's number is whatever was
 * stored, the mover's is the stored remainder less the time since their turn
 * began, read on the database's wall — the same wall `read_game_clock` would
 * drain on, so a room that hops from the overlay to the database path does
 * not change what the clock says. When the remainder is gone the loss is
 * written into the live row and its mirror write is buffered — the caller
 * must flush and record the rating before answering, so the database row the
 * history reads is the settled one.
 */
export function drainLiveClock(live: LiveRoom): {
  whiteMs: number;
  blackMs: number;
  settled: boolean;
} {
  const row = live.row;
  if (
    row.status !== "active" ||
    row.opponent_is_bot ||
    !row.active_since
  ) {
    return { whiteMs: row.white_time_ms, blackMs: row.black_time_ms, settled: false };
  }

  const elapsed = Math.max(0, dbClockNow() - Date.parse(row.active_since));
  let whiteMs = row.white_time_ms;
  let blackMs = row.black_time_ms;
  if (row.turn === "white") {
    whiteMs = Math.max(0, Math.floor(whiteMs - elapsed));
  } else {
    blackMs = Math.max(0, Math.floor(blackMs - elapsed));
  }

  if ((row.turn === "white" ? whiteMs : blackMs) <= 0) {
    settleTimeout(live);
    return {
      whiteMs: live.row.white_time_ms,
      blackMs: live.row.black_time_ms,
      settled: true,
    };
  }

  return { whiteMs, blackMs, settled: false };
}

/**
 * Writes the loss on time into the live row and buffers its mirror write.
 *
 * The zeroing keeps the stored draw reason's shape ("<Color> ran out of
 * time"): `site-games` classifies history by that substring.
 */
function settleTimeout(live: LiveRoom): void {
  const row = live.row;
  const moverIsWhite = row.turn === "white";
  // A flag that falls on a side which has never moved is not a contest: the
  // opponent had nothing to answer. It ends with no result, no winner and no
  // rating, the same shape the opening-window abort writes, instead of handing
  // the other side a win for a game only one player ever touched.
  // The row's move_count is the durable ply count: a room seeded or adopted
  // from a FEN has an empty chess history even though moves were played.
  const plies = Number(row.move_count ?? 0);
  const moverMoves = moverIsWhite ? Math.ceil(plies / 2) : Math.floor(plies / 2);
  if (moverMoves === 0) {
    row.status = "draw";
    row.winner = null;
    row.draw_reason = "aborted: no contest";
  } else {
    row.white_time_ms = moverIsWhite ? 0 : row.white_time_ms;
    row.black_time_ms = moverIsWhite ? row.black_time_ms : 0;
    row.status = "timeout";
    row.winner = moverIsWhite ? "black" : "white";
    row.draw_reason = moverIsWhite
      ? "White ran out of time"
      : "Black ran out of time";
  }
  row.active_since = null;
  row.version += 1;
  row.updated_at = new Date().toISOString();

  live.pending.push({
    roomId: row.room_id,
    from: "",
    to: "",
    san: "",
    piece: "",
    fen: row.fen,
    pgn: row.pgn,
    turn: row.turn,
    whiteTimeMs: row.white_time_ms,
    blackTimeMs: row.black_time_ms,
    incrementMs: row.increment_ms,
    winner: row.winner,
    drawReason: row.draw_reason,
    lastMove: null,
    activeSince: null,
    status: row.status,
    clearDrawOffer: false,
    lagClaimMs: 0,
    lagRefundMs: 0,
    bufferedAt: Date.now(),
  });
  notifyRoomChanged(row.room_id);
  // Every settleTimeout caller flushes and records the rating itself; this is
  // the belt for the one that ever forgets, so a settled row cannot sit
  // un-mirrored until the game's next move.
  scheduleMirror(live, true);
}

/**
 * Mirrors the buffered writes to the database, in order.
 *
 * Each write is sent with the version the database actually holds, so the CAS
 * still protects against a second writer even though this process has moved
 * ahead. A failure is retried within the drain a few times; past that it is
 * rethrown to the caller and a timer picks the mirror up again — the game
 * continues from memory either way, and the database catches up.
 *
 * Clocks ride the pass-through branch: the write carries no `movedColor`,
 * which is what keeps the database from charging again on its own wall — the
 * charge was already made here when the move was applied, and the mirror
 * records what memory decided.
 */
export function flushLiveRoom(roomId: string): Promise<void> {
  const live = liveRooms().get(roomId);
  if (!live) return Promise.resolve();

  const run = live.flushChain.then(() => drainPending(live));
  // The chain continues past a failure so the next flush is not lost.
  live.flushChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function drainPending(live: LiveRoom): Promise<void> {
  let attempts = 0;
  while (live.pending.length > 0) {
    const item = live.pending[0];
    try {
      const persisted = await applyGameMove({
        roomId: item.roomId,
        from: item.from,
        to: item.to,
        san: item.san,
        piece: item.piece as PieceCode,
        fen: item.fen,
        pgn: item.pgn,
        turn: item.turn as PlayerColor,
        whiteTimeMs: item.whiteTimeMs,
        blackTimeMs: item.blackTimeMs,
        incrementMs: item.incrementMs,
        expectedVersion: live.persistedVersion,
        winner: item.winner as PlayerColor | null,
        drawReason: item.drawReason,
        lastMove: item.lastMove,
        activeSince: item.activeSince,
        status: item.status as RoomStatus,
        clearDrawOffer: item.clearDrawOffer,
        lagClaimMs: item.lagClaimMs,
        lagRefundMs: item.lagRefundMs,
      });
      live.persistedVersion = persisted.version;
      live.pending.shift();
      attempts = 0;
      if (live.pending.length === 0) clearCheckpointTimer(live);
    } catch (error) {
      attempts += 1;
      // The database's version moved while our writes sat in the buffer:
      // something outside this process wrote the row — the hourly clock
      // closer can finish it, and another writer can advance an active game.
      // Memory has no business replaying a buffer prepared against a version
      // it no longer holds, so the buffer is dropped and the row adopted.
      if (error instanceof StaleGameVersionError) {
        const outside = await adoptExternallyChangedRow(live);
        if (outside === "adopted") return;
        if (outside === "missing") {
          // The row itself is gone: a test's cleanup deletes rooms out from
          // under a still-live overlay, and a retried write against no row
          // would hammer the database every couple of seconds forever.
          // Nothing is left to mirror.
          console.warn(
            "[live-room] row has vanished, dropping the mirror:",
            live.row.room_id,
          );
          dropLiveRoom(live.row.room_id);
          return;
        }
      }
      if (attempts >= 3) {
        console.error(
          "[live-room] mirror write kept failing, will retry later",
          item.roomId,
          error,
        );
        scheduleFlushRetry(live.row.room_id);
        throw error;
      }
      await sleep(250 * attempts);
    }
  }
}

function scheduleFlushRetry(roomId: string): void {
  const live = liveRooms().get(roomId);
  if (!live || live.flushRetryTimer) return;
  live.flushRetryTimer = setTimeout(() => {
    if (live.flushRetryTimer) live.flushRetryTimer = null;
    void flushLiveRoom(roomId).catch(() => undefined);
  }, 2_000);
}

/**
 * Decides when the buffered writes go to the database.
 *
 * `now` forces the checkpoint: a write that ended the game, or a
 * correspondence move — the classes of write that were never buffered. The
 * rest go when eight plies have piled up or when the oldest write has sat for
 * the idle window, so a quiet game is never more than one window behind.
 */
function scheduleMirror(live: LiveRoom, now: boolean): void {
  const oldest = live.pending[0];
  const dueNow =
    now ||
    live.pending.length >= CHECKPOINT_PLIES ||
    (oldest !== undefined && Date.now() - oldest.bufferedAt >= CHECKPOINT_IDLE_MS);
  if (dueNow) {
    clearCheckpointTimer(live);
    void flushLiveRoom(live.row.room_id);
    return;
  }
  if (live.checkpointTimer) return;
  live.checkpointTimer = setTimeout(() => {
    live.checkpointTimer = null;
    if (live.pending.length === 0) return;
    void flushLiveRoom(live.row.room_id);
  }, CHECKPOINT_IDLE_MS);
}

function clearCheckpointTimer(live: LiveRoom): void {
  if (live.checkpointTimer) {
    clearTimeout(live.checkpointTimer);
    live.checkpointTimer = null;
  }
}

/**
 * Reads the row and adopts it when something outside this process changed it.
 *
 * Returns what the read found: `adopted` when the row was changed outside and
 * memory has accepted it, `active` when the row still exists but the read
 * itself failed this moment, and `missing` when there is no row any more.
 */
type OutsideRow = "adopted" | "active" | "missing";

async function adoptExternallyChangedRow(
  live: LiveRoom,
): Promise<OutsideRow> {
  let row: GameRow | null = null;
  try {
    row = await readGame(live.row.room_id);
  } catch {
    // Unreachable this moment; the caller keeps its retry schedule.
    return "active";
  }
  if (!row) return "missing";
  return (await adoptRow(live, row)) ? "adopted" : "missing";
}

/**
 * Replaces the live row with the database's current row.
 *
 * The buffered writes are dropped. A stale version means another writer moved
 * the row while this buffer was waiting, so the buffered moves were prepared
 * against a position the database no longer holds and must not be replayed.
 */
async function adoptRow(live: LiveRoom, row: GameRow): Promise<boolean> {
  console.warn(
    "[live-room] row changed outside the mirror, adopting it:",
    live.row.room_id,
    row.status,
    row.winner,
  );
  let persistedMoves: MoveHistoryEntry[] | null = null;
  try {
    persistedMoves = (await readGameMoves(row.room_id)).map(toMoveEntry);
  } catch {
    persistedMoves = null;
  }
  clearCheckpointTimer(live);
  live.pending = [];
  live.persistedVersion = row.version;
  live.lastCheckedAt = Date.now();
  const persistedPlies = Number(row.move_count ?? 0);
  if (persistedMoves) {
    live.moveEntries = persistedMoves;
  } else if (live.moveEntries.length > persistedPlies) {
    live.moveEntries.length = persistedPlies;
  }
  live.row = row;
  try {
    live.chess = chessFromStoredGame(row, live.moveEntries);
  } catch {
    dropLiveRoom(live.row.room_id);
    return false;
  }
  notifyRoomChanged(live.row.room_id);
  return true;
}

/**
 * Looks past the overlay for a row the outside world has finished.
 *
 * Called on polls of a live room, at most once per reconciliation window.
 * Fire-and-forget: the poll answers from memory as usual, and the read lands
 * a doorbell ring when it finds the game over.
 */
export function maybeReconcileLiveRow(live: LiveRoom): void {
  if (live.row.status !== "active") return;
  const now = Date.now();
  if (now - live.lastCheckedAt < RECONCILE_IDLE_MS) return;
  live.lastCheckedAt = now;
  void (async () => {
    try {
      const row = await readGame(live.row.room_id);
      if (row && row.status !== "active") await adoptRow(live, row);
    } catch {
      // Unreachable this window; the next one past the window looks again.
    }
  })();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function rememberLiveChat(live: LiveRoom, chatRow: GameChatRow): void {
  live.chat.push(chatRow);
  // The same cap `add_game_chat` keeps and `readGameChat` returns, so a room
  // held in memory reads back exactly what a room read back from the database.
  if (live.chat.length > CHAT_MEMORY_LIMIT) {
    live.chat.splice(0, live.chat.length - CHAT_MEMORY_LIMIT);
  }
}

const CHAT_MEMORY_LIMIT = 100;

export function liveMoveEntries(live: LiveRoom): MoveHistoryEntry[] {
  return live.moveEntries;
}

export function liveChatRows(live: LiveRoom): GameChatRow[] {
  return live.chat;
}

function normalizeColor(turn: "w" | "b"): string {
  return turn === "w" ? "white" : "black";
}

function toMoveEntry(row: {
  from_square: string;
  to_square: string;
  san: string;
  piece: string | null;
  created_at: string;
  white_time_ms: number;
  black_time_ms: number;
}): MoveHistoryEntry {
  return {
    from: row.from_square,
    to: row.to_square,
    san: row.san,
    piece: (row.piece ?? "wp") as PieceCode,
    createdAt: new Date(row.created_at).getTime(),
    whiteTimeMs: row.white_time_ms,
    blackTimeMs: row.black_time_ms,
  };
}

