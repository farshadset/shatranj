/**
 * The database's wall, as this process reads it.
 *
 * The overlay charges and drains clocks against a wall, and the anchor those
 * charges are measured from was stamped on the database's wall — by
 * `join_game`, by a database-path move, or by the `coalesce` in
 * `apply_game_move` when a mirror write carried no anchor. Subtracting
 * `Date.now()` from such an anchor compares two walls that answer to
 * different clocks; the difference is exactly how far this server and the
 * database disagree about what time it is, and it has nothing to do with how
 * long anyone thought about a move.
 *
 * So the disagreement is measured, not hoped away. One call to
 * `db_clock_ms` between two local timestamps pins the database's clock to
 * within half a round trip; the midpoint estimate is kept on `globalThis` —
 * Next compiles each route into its own bundle, so a module variable is a
 * different variable in the route that charges a clock and the route that
 * polls one — and refreshed at most once every five minutes, because the two
 * walls drift by single milliseconds over minutes, not seconds.
 *
 * Every read is also a refresh opportunity: `dbClockNow` kicks the next
 * measurement off in the background when the current one has aged out, so
 * the offsets stay current without a single charge or poll waiting on the
 * database to answer. Until the first measurement lands — and whenever the
 * database cannot be asked — the offset is zero and this module degrades to
 * the bare wall, which is the arrangement that existed before it did.
 */

import { readDbClockMs } from "./supabase-game-store";

interface DbClockRecord {
  /** The database's clock minus this process's, in milliseconds. */
  offsetMs: number;
  /** When the offset was measured, in this process's frame. */
  measuredAtMs: number;
}

const RECORD_KEY = "__chillichessDbClock";
const INFLIGHT_KEY = "__chillichessDbClockMeasure";
const LAST_ATTEMPT_KEY = "__chillichessDbClockAttempt";

/** How long a measured offset stays trusted. */
const OFFSET_TTL_MS = 5 * 60_000;
/** How soon a failed measurement may be retried, so a down database is not hammered. */
const RETRY_BACKOFF_MS = 30_000;

type RecordStore = Record<string, unknown>;

function scope(): RecordStore {
  return globalThis as unknown as RecordStore;
}

function currentRecord(): DbClockRecord | undefined {
  return scope()[RECORD_KEY] as DbClockRecord | undefined;
}

/** The database's clock as of right now, given the last measured offset. */
export function dbClockNow(): number {
  const record = currentRecord();
  maybeMeasure(record);
  return Date.now() + (record?.offsetMs ?? 0);
}

/**
 * Measures the database's clock against this process's, by midpoint.
 *
 * The round trip's second half can carry a different delay than the first;
 * the midpoint splits the difference and leaves the estimate wrong by at
 * most half the round trip — tens of milliseconds against the region the
 * database lives in — which is the resolution a chess clock cares about.
 */
export async function measureDbClockOffset(): Promise<number> {
  const startedAt = Date.now();
  const dbMs = await readDbClockMs();
  const finishedAt = Date.now();
  const offsetMs = dbMs - (startedAt + finishedAt) / 2;
  const record: DbClockRecord = { offsetMs, measuredAtMs: finishedAt };
  scope()[RECORD_KEY] = record;
  return offsetMs;
}

/**
 * Awaits a fresh measurement only when there is none young enough to trust.
 *
 * The seed path calls this, so a process's very first charges run against a
 * measured offset rather than the zero fallback. Failure keeps whatever
 * offset was already known — zero on a cold process — and the retry timer
 * keeps a down database from being asked on every seed.
 */
export async function ensureDbClockFresh(): Promise<void> {
  const record = currentRecord();
  if (record && Date.now() - record.measuredAtMs < OFFSET_TTL_MS) return;
  maybeMeasure(record);
  const inflight = scope()[INFLIGHT_KEY] as Promise<void> | undefined;
  if (inflight) return inflight;
}

function maybeMeasure(record: DbClockRecord | undefined): void {
  if (record && Date.now() - record.measuredAtMs < OFFSET_TTL_MS) return;
  const lastAttempt = (scope()[LAST_ATTEMPT_KEY] as number | undefined) ?? 0;
  const now = Date.now();
  if (now - lastAttempt < RETRY_BACKOFF_MS) return;
  scope()[LAST_ATTEMPT_KEY] = now;
  const existing = scope()[INFLIGHT_KEY] as Promise<void> | undefined;
  if (existing) return;
  const measure = measureDbClockOffset().then(
    () => undefined,
    (error) => {
      console.warn("[db-clock] could not measure the database clock, keeping the last offset", error);
    },
  );
  scope()[INFLIGHT_KEY] = measure;
  void measure.finally(() => {
    if (scope()[INFLIGHT_KEY] === measure) delete scope()[INFLIGHT_KEY];
  });
}
