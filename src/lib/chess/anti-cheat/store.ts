import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { readSeatRatingKeys } from '@/lib/chess/supabase-game-store'
import type { GameAnalysis, SideMeasurement } from './types'
import type { CalibrationSample } from './calibration'
import { ANALYZER_VERSION } from './engine'

/**
 * Database access for the anti-cheat tables.
 *
 * Everything goes through the service role client, matching the rest of the
 * chess stores: row level security is enabled on these tables with no policies,
 * so an anon key could not read them at all.
 */

function admin() {
  const client = getSupabaseAdmin()
  if (!client) {
    throw new Error('Supabase is not configured on this server.')
  }
  return client
}

export interface AntiCheatSettings {
  armed: boolean
  minAgreeingSignals: number
  minGamesFlagged: number
  minBaselineSamples: number
  warningCooldownDays: number
  minPlies: number
  skipOpeningPlies: number
  engineDepth: number
}

/**
 * Used when the settings row is missing, which happens before the migration has
 * been applied anywhere. The defaults are the conservative ones: warnings off,
 * and enough games required that a pattern has to exist.
 */
export const DEFAULT_SETTINGS: AntiCheatSettings = {
  armed: false,
  minAgreeingSignals: 2,
  minGamesFlagged: 3,
  minBaselineSamples: 5,
  warningCooldownDays: 30,
  minPlies: 16,
  skipOpeningPlies: 8,
  engineDepth: 8,
}

export async function readSettings(): Promise<AntiCheatSettings> {
  const { data, error } = await admin()
    .from('anti_cheat_settings')
    .select('*')
    .eq('id', true)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return DEFAULT_SETTINGS
  return {
    armed: Boolean(data.armed),
    minAgreeingSignals: data.min_agreeing_signals,
    minGamesFlagged: data.min_games_flagged,
    minBaselineSamples: data.min_baseline_samples,
    warningCooldownDays: data.warning_cooldown_days,
    minPlies: data.min_plies,
    skipOpeningPlies: data.skip_opening_plies,
    engineDepth: data.engine_depth,
  }
}

export async function updateSettings(
  patch: Partial<AntiCheatSettings>
): Promise<AntiCheatSettings> {
  const client = admin()
  const columns: Record<string, unknown> = {}
  if (patch.armed !== undefined) columns.armed = patch.armed
  if (patch.minAgreeingSignals !== undefined) columns.min_agreeing_signals = patch.minAgreeingSignals
  if (patch.minGamesFlagged !== undefined) columns.min_games_flagged = patch.minGamesFlagged
  if (patch.minBaselineSamples !== undefined) columns.min_baseline_samples = patch.minBaselineSamples
  if (patch.warningCooldownDays !== undefined) columns.warning_cooldown_days = patch.warningCooldownDays
  if (patch.minPlies !== undefined) columns.min_plies = patch.minPlies
  if (patch.skipOpeningPlies !== undefined) columns.skip_opening_plies = patch.skipOpeningPlies
  if (patch.engineDepth !== undefined) columns.engine_depth = patch.engineDepth

  const { error } = await client
    .from('anti_cheat_settings')
    .update({ ...columns, updated_at: new Date().toISOString() })
    .eq('id', true)
  if (error) throw new Error(error.message)
  return readSettings()
}

/**
 * Reads the game and moves the analyser needs.
 *
 * Returns null for a game that cannot be analysed at all: no moves, or a start
 * position missing so the game cannot be replayed.
 */
export async function readGameForAnalysis(roomId: string) {
  const client = admin()

  const { data: game, error: gameError } = await client
    .from('games')
    .select(
      'room_id, start_fen, white_player_id, black_player_id, white_player, black_player, opponent_is_bot, bot_rating, time_control_ms, increment_ms'
    )
    .eq('room_id', roomId)
    .maybeSingle()
  if (gameError) throw new Error(gameError.message)
  if (!game) return null

  const { data: moves, error: movesError } = await client
    .from('game_moves')
    .select('ply, san, from_square, to_square, created_at, white_time_ms, black_time_ms')
    .eq('room_id', roomId)
    .order('ply', { ascending: true })
  if (movesError) throw new Error(movesError.message)
  if (!moves || moves.length === 0) return null

  // History, warnings and containment key on the stable rating identity
  // (`u:`/`g:`), not the per-room seat id. A seat whose session is already gone
  // falls back to the seat id, which at worst gives that one game no history.
  const seats = await readSeatRatingKeys(roomId).catch(() => ({
    white: null,
    black: null,
  }))

  return {
    roomId: game.room_id,
    startFen: game.start_fen,
    whiteKey: seats.white ?? game.white_player_id ?? null,
    blackKey: seats.black ?? game.black_player_id ?? null,
    whiteName: (game.white_player as { name?: string } | null)?.name ?? null,
    blackName: (game.black_player as { name?: string } | null)?.name ?? null,
    opponentIsBot: Boolean(game.opponent_is_bot),
    botRating: game.bot_rating ?? null,
    timeControlMs: game.time_control_ms,
    incrementMs: game.increment_ms,
    moves: moves.map((move) => ({
      ply: move.ply,
      san: move.san,
      fromSquare: move.from_square,
      toSquare: move.to_square,
      createdAt: new Date(move.created_at),
      whiteTimeMs: move.white_time_ms,
      blackTimeMs: move.black_time_ms,
    })),
  }
}

/** Adds a room to the analysis queue, ignoring a duplicate enqueue. */
export async function enqueueAnalysis(roomId: string): Promise<void> {
  // A bot game is not judged: the opponent is an engine, not a person, so there is no
  // matchmaking to protect and a full engine pass per game would be spent for nothing.
  // Read rather than passed in because every caller queues after the game row exists,
  // and the row is the one place the flag is already decided.
  const { data: game, error: gameError } = await admin()
    .from('games')
    .select('opponent_is_bot')
    .eq('room_id', roomId)
    .maybeSingle()
  if (gameError) throw new Error(gameError.message)
  if (game?.opponent_is_bot) return

  const { error } = await admin()
    .from('game_analysis_queue')
    .upsert(
      { room_id: roomId },
      // A game can finish through more than one path (a move that mates, a
      // resignation recorded afterwards) and must not be analysed twice. The
      // attempt counter is deliberately not reset here: a re-enqueue of a game
      // that already failed is a retry, not a fresh job.
      { onConflict: 'room_id', ignoreDuplicates: true }
    )
  if (error) throw new Error(error.message)
}

/**
 * Claims the oldest queued rooms.
 *
 * Claims a batch rather than one row so a restart can pick up a backlog without
 * the worker having to be poked once per game. Rows that have failed too often
 * are filtered out by the partial index on the table.
 */
export async function claimQueuedAnalyses(limit = 4): Promise<string[]> {
  const { data, error } = await admin()
    .from('game_analysis_queue')
    .select('room_id')
    .lt('attempts', 5)
    .order('enqueued_at', { ascending: true })
    .limit(limit)
  if (error) throw new Error(error.message)
  return ((data ?? []) as Array<{ room_id: string }>).map((row) => row.room_id)
}

/** Removes a room from the queue once it has been analysed. */
export async function completeQueuedAnalysis(roomId: string): Promise<void> {
  const { error } = await admin().from('game_analysis_queue').delete().eq('room_id', roomId)
  if (error) throw new Error(error.message)
}

/**
 * Records a failure without removing the row.
 *
 * The attempt count is what stops a permanently broken game from being retried
 * forever; once it reaches the limit the pending index stops offering it.
 */
export async function failQueuedAnalysis(roomId: string, reason: string): Promise<void> {
  const { error } = await admin()
    .from('game_analysis_queue')
    .update({
      attempts: (await currentAttempts(roomId)) + 1,
      last_error: reason.slice(0, 500),
    })
    .eq('room_id', roomId)
  if (error) throw new Error(error.message)
}

async function currentAttempts(roomId: string): Promise<number> {
  const { data } = await admin()
    .from('game_analysis_queue')
    .select('attempts')
    .eq('room_id', roomId)
    .maybeSingle()
  return (data as { attempts?: number } | null)?.attempts ?? 0
}

/**
 * A player's accumulated move-quality history, kept as a running mean and spread.
 *
 * Exported so the writer can fold a game in without a second round trip to read the
 * row it is about to overwrite.
 */
export interface QualityFold {
  mean: number | null
  m2: number | null
  samples: number
}

/** An empty history, for a player the system has never seen. */
export const EMPTY_QUALITY: QualityFold = { mean: null, m2: null, samples: 0 }

/**
 * Folds one game's move quality into a player's running mean and spread.
 *
 * Welford's method, which is exact and needs one pass, unlike the textbook formula
 * that subtracts two nearly equal large squares and loses the answer to rounding once
 * the mean is much bigger than the spread. Centipawn losses sit around twenty while the
 * spread can be single digits, which is exactly that regime.
 *
 * Games with no measured quality are skipped rather than treated as zero. A game the
 * analyser could not read is missing information, and recording it as perfect play
 * would drag the mean down and make every future game look better than it is.
 */
/**
 * The running move-quality figures a game should leave behind.
 *
 * Extracted from the write path so the exclusion of flagged games can be tested directly.
 * It was previously written inline, under a comment describing an exclusion the code
 * beneath it did not perform: the comment claimed assisted games were kept out of the
 * player's own reference while the call took them in unconditionally. An untested rule
 * written only in prose is not a rule, and the discrepancy was invisible because every
 * test passed.
 */
export function nextQuality(
  previous: QualityFold,
  meanCpLoss: number | null,
  signals: { playedAboveLevel: boolean }
): QualityFold {
  return signals.playedAboveLevel ? previous : foldQuality(previous, meanCpLoss)
}

export function foldQuality(previous: QualityFold, meanCpLoss: number | null): QualityFold {
  if (meanCpLoss === null || !Number.isFinite(meanCpLoss)) return previous

  const samples = previous.samples + 1
  if (previous.mean === null || previous.m2 === null) {
    // First observation: the spread of a single sample is undefined, so it stays zero
    // rather than being invented. The deviation signal waits for a second game.
    return { mean: meanCpLoss, m2: 0, samples }
  }

  const delta = meanCpLoss - previous.mean
  const mean = previous.mean + delta / samples
  const m2 = previous.m2 + delta * (meanCpLoss - mean)
  return { mean, m2, samples }
}

/** A player's accumulated history, used as the baseline for every decision. */
export interface StoredHistory {
  baselineElo: number | null
  baselineSamples: number
  quality: QualityFold
  flaggedPlays: number
  reportsReceived: number
  warningsIssued: number
  lastWarnedAt: Date | null
  /** How many times the escalating review mark has been renewed. */
  suspicionMarks: number
  /** When the review mark expires; null when the player carries none. */
  suspicionMarkedUntil: Date | null
}

export async function readHistory(playerKey: string): Promise<StoredHistory> {
  const { data, error } = await admin()
    .from('player_strength_profiles')
    .select(
      'baseline_elo, baseline_samples, quality_mean, quality_m2, quality_samples, flagged_plays, reports_received, warnings_issued, last_warned_at, suspicion_marks, suspicion_marked_until'
    )
    .eq('player_key', playerKey)
    .maybeSingle()
  if (error) throw new Error(error.message)
  const row = data as
    | {
        baseline_elo?: number | null
        baseline_samples?: number | null
        quality_mean?: number | null
        quality_m2?: number | null
        quality_samples?: number | null
        flagged_plays?: number | null
        reports_received?: number | null
        warnings_issued?: number | null
        last_warned_at?: string | null
        suspicion_marks?: number | null
        suspicion_marked_until?: string | null
      }
    | null

  return {
    baselineElo: row?.baseline_elo ?? null,
    baselineSamples: row?.baseline_samples ?? 0,
    quality: {
      mean: row?.quality_mean ?? null,
      m2: row?.quality_m2 ?? null,
      samples: row?.quality_samples ?? 0,
    },
    flaggedPlays: row?.flagged_plays ?? 0,
    reportsReceived: row?.reports_received ?? 0,
    warningsIssued: row?.warnings_issued ?? 0,
    lastWarnedAt: row?.last_warned_at ? new Date(row.last_warned_at) : null,
    suspicionMarks: row?.suspicion_marks ?? 0,
    suspicionMarkedUntil: row?.suspicion_marked_until
      ? new Date(row.suspicion_marked_until)
      : null,
  }
}

/**
 * Renews the escalating review mark and returns its new state.
 *
 * The ladder lives in the database function so every caller extends the same
 * duration. Failure is the caller's to log: a mark that could not be recorded must
 * not lose the analysis that caused it.
 */
export async function noteSuspicion(
  playerKey: string
): Promise<{ marks: number; until: Date | null }> {
  const { data, error } = await (admin().rpc as unknown as (
    fn: 'prune_abandoned_rooms',
    args: Record<string, unknown>
  ) => Promise<{
    data: Array<Record<string, unknown>> | null
    error: { message: string } | null
  }>)('note_suspicion' as 'prune_abandoned_rooms', { p_player_key: playerKey })
  if (error) throw new Error(error.message)
  const row = (data ?? [])[0]
  return {
    marks: typeof row?.marks === 'number' ? row.marks : 0,
    until: typeof row?.marked_until === 'string' ? new Date(row.marked_until) : null,
  }
}

/**
 * The gap between warnings, widening with each one already issued.
 *
 * 3 days, then 7, then 14, then 30, then 90, and 90 for anything after that.
 *
 * This is a nudge, not a penalty. The warning is the only consequence, so a player
 * who keeps cheating is only warned more slowly, which is the weakest response to
 * repeated cheating. It is what was asked for, and it is a reasonable thing to build
 * first because it is the reversible option: nothing is taken away, so being wrong
 * costs a banner rather than a rating.
 *
 * Widening rather than repeating at a fixed gap is what stops the banner becoming
 * something a player learns to scroll past.
 */
export const WARNING_GAP_DAYS = [3, 7, 14, 30, 90]

/**
 * The gap before the next warning, given how many have already been issued.
 *
 * Past the end of the ladder this stays at the longest gap rather than wrapping, so
 * a player warned repeatedly is warned as rarely as possible.
 */
export function nextWarningGapDays(warningsIssued: number): number {
  if (warningsIssued <= 0) return WARNING_GAP_DAYS[0]
  const index = Math.min(warningsIssued, WARNING_GAP_DAYS.length - 1)
  return WARNING_GAP_DAYS[index]
}

/**
 * True when this player was warned recently enough that another warning now would
 * be nagging rather than informative.
 *
 * The gap comes from the ladder, not from the single configured number, which is why
 * the configured value is unused: the ladder always supplies one.
 */
export function insideCooldown(history: StoredHistory, _cooldownDays: number): boolean {
  if (!history.lastWarnedAt) return false
  const gapDays = nextWarningGapDays(history.warningsIssued)
  const elapsedDays = (Date.now() - history.lastWarnedAt.getTime()) / 86_400_000
  return elapsedDays < gapDays
}

/** Whole days until this player may be warned again, for an admin view. */
export function daysUntilNextWarning(history: StoredHistory): number | null {
  if (!history.lastWarnedAt) return 0
  const gapDays = nextWarningGapDays(history.warningsIssued)
  const elapsedDays = (Date.now() - history.lastWarnedAt.getTime()) / 86_400_000
  return Math.max(0, Math.ceil(gapDays - elapsedDays))
}

/** Columns for one side of game_strength_analyses. */
function sideColumns(side: SideMeasurement, key: string) {
  return {
    [`${key}_p25_elo`]: side.p25Elo,
    [`${key}_p50_elo`]: side.p50Elo,
    [`${key}_tail_gap`]: null,
    [`${key}_think_cv`]: side.thinkCv,
    [`${key}_forced_move_ms`]: side.forcedMoveMs,
    [`${key}_branching_move_ms`]: side.branchingMoveMs,
    [`${key}_top_move_rate`]: side.topMoveRate,
    [`${key}_mean_cp_loss`]: side.meanCpLoss,
  }
}

/**
 * The departure columns, written separately because they are not a property of the game.
 *
 * A game measures cleanly on its own; how far out of line it is only means anything
 * against the player who played it, so the value belongs to the seat rather than to the
 * measurement and cannot be derived from the stored analysis afterwards. Recomputing it
 * later would compare this game against a baseline that has since moved.
 */
function deviationColumns(
  deviations: { white: number | null; black: number | null }
): Record<string, number | null> {
  return {
    white_deviation: deviations.white,
    black_deviation: deviations.black
  }
}

/** Stores one game's measurements, replacing any earlier analysis of it. */
export async function writeAnalysis(input: {
  roomId: string
  whiteKey: string | null
  blackKey: string | null
  analysis: GameAnalysis
  whiteSignals: Record<string, boolean>
  blackSignals: Record<string, boolean>
  /** Measured departure from each seat's own history, for the rating mark. */
  deviations: { white: number | null; black: number | null }
  whiteScore: number
  blackScore: number
  verdict: 'clean' | 'watch' | 'flagged'
}): Promise<void> {
  const client = admin()
  const row = {
    room_id: input.roomId,
    white_key: input.whiteKey,
    black_key: input.blackKey,
    ...sideColumns(input.analysis.white, 'white'),
    ...sideColumns(input.analysis.black, 'black'),
    ...deviationColumns(input.deviations),
    // The old tail_gap columns held the same number as *_deviation, before the
    // deviation had a column of its own. Left unwritten so the single departure figure
    // has one home rather than two that could disagree.
    white_score: input.whiteScore,
    black_score: input.blackScore,
    verdict: input.verdict,
    detail: {
      white: {
        signals: input.whiteSignals,
        thinkCv: input.analysis.white.thinkCv,
        complexityRatio: input.analysis.white.complexityRatio,
        p25Elo: input.analysis.white.p25Elo,
        p50Elo: input.analysis.white.p50Elo,
      },
      black: {
        signals: input.blackSignals,
        thinkCv: input.analysis.black.thinkCv,
        complexityRatio: input.analysis.black.complexityRatio,
        p25Elo: input.analysis.black.p25Elo,
        p50Elo: input.analysis.black.p50Elo,
      },
      skippedReason: input.analysis.skippedReason,
    },
    analyzer_version: ANALYZER_VERSION,
    analyzed_at: new Date().toISOString(),
  }

  const { error } = await client
    .from('game_strength_analyses')
    .upsert(row, { onConflict: 'room_id' })
  if (error) throw new Error(error.message)
}

/**
 * Folds a game's outcome into the player's history.
 *
 * The baseline is only moved by games that did not show a raised tail, which is
 * what keeps a level from being dragged upward by engine-assisted play and then
 * hiding the next offence.
 */
export async function updatePlayerProfile(input: {
  playerKey: string
  side: SideMeasurement
  signals: { playedAboveLevel: boolean }
  tailGap: number | null
  reported: boolean
}): Promise<void> {
  const client = admin()
  const history = await readHistory(input.playerKey)

  const baselineElo = input.signals.playedAboveLevel ? history.baselineElo : input.side.p25Elo
  const baselineSamples = input.signals.playedAboveLevel
    ? history.baselineSamples
    : history.baselineSamples + 1

  // Folded in only after the decision was made, and this write is what the *next* game
  // is measured against. Excluding a player's own flagged games from their baseline
  // is deliberate: assistance drags a player's average down, so folding the assisted
  // games in would let a cheater raise their own baseline until nothing looked out of
  // line. It is the same reason a rating is not read from the player's profile.
  const quality = nextQuality(history.quality, input.side.meanCpLoss, input.signals)

  // Every column is written explicitly rather than partially updated, because an
  // upsert on an existing row must not silently drop a counter it was not given.
  // Leaving a counter undefined would overwrite the stored value with the column
  // default, which for these columns means zeroing a player's history.
  const { error } = await client
    .from('player_strength_profiles')
    .upsert(
      {
        player_key: input.playerKey,
        baseline_elo: baselineElo,
        baseline_samples: baselineSamples,
        baseline_updated_at: new Date().toISOString(),
        quality_mean: quality.mean,
        quality_m2: quality.m2,
        quality_samples: quality.samples,
        clean_plays: input.signals.playedAboveLevel ? history.baselineSamples : history.baselineSamples + 1,
        flagged_plays: input.signals.playedAboveLevel ? history.flaggedPlays + 1 : history.flaggedPlays,
        reports_received: input.reported
          ? history.reportsReceived + 1
          : history.reportsReceived,
        warnings_issued: history.warningsIssued,
        last_warned_at: history.lastWarnedAt?.toISOString() ?? null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'player_key' }
    )
  if (error) throw new Error(error.message)
}

/** Records that a warning was issued, which starts the cooldown. */
export async function noteWarning(playerKey: string): Promise<void> {
  const client = admin()

  // Incremented in the database rather than read here and written back, because a
  // read-then-write loses an increment whenever two warnings land at once.
  //
  // An upsert rather than an update, because the profile row does not exist yet the
  // first time somebody is warned. A plain update matches no rows and reports no
  // error, so the warning was recorded as delivered while the counter stayed at zero
  // and the marker never appeared.
  const { error } = await client.rpc('issue_warning', { p_player_key: playerKey })
  if (error) {
    console.warn('[anti-cheat] could not record warning for', playerKey, error.message)
  }
}

/** Signals stored on each seat's detail record, including disabled measurements. */
const RECORDED_SIGNALS = [
  'bimodalPlay',
  'steadyThinking',
  'playedAboveLevel',
  'timeIgnoresComplexity',
  'engineLikeAccuracy',
  'newAccount',
] as const

const CALIBRATION_PAGE_SIZE = 1000

function seatSignals(detail: unknown, side: 'white' | 'black'): Record<string, unknown> | null {
  if (!detail || typeof detail !== 'object') return null
  const sideDetail = (detail as Record<string, unknown>)[side]
  if (!sideDetail || typeof sideDetail !== 'object') return null
  const signals = (sideDetail as Record<string, unknown>).signals
  return signals && typeof signals === 'object' ? (signals as Record<string, unknown>) : null
}

/**
 * Reads the calibration sample from every analysed game on record.
 *
 * Deliberately not filtered by verdict. Reading only `verdict = 'clean'` selected on
 * the signal outcome being measured: every game where a signal fired was excluded
 * from the denominator, so a noisy signal reported a zero firing rate. Rows without
 * signal detail on both seats are skipped so the seat denominator is always two per
 * measured game. Pages through all rows because PostgREST caps an unbounded select.
 */
export async function readCalibrationSample(): Promise<CalibrationSample> {
  const client = admin()
  const totals: Record<string, number> = Object.fromEntries(
    RECORDED_SIGNALS.map((name) => [name, 0])
  )
  let measuredGames = 0
  let measuredSeats = 0

  for (let from = 0; ; from += CALIBRATION_PAGE_SIZE) {
    const { data, error } = await client
      .from('game_strength_analyses')
      .select('detail')
      .order('room_id', { ascending: true })
      .range(from, from + CALIBRATION_PAGE_SIZE - 1)
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as Array<{ detail: unknown }>
    if (rows.length === 0) break

    for (const row of rows) {
      const white = seatSignals(row.detail, 'white')
      const black = seatSignals(row.detail, 'black')
      if (!white || !black) continue
      measuredGames += 1
      measuredSeats += 2
      for (const signals of [white, black]) {
        for (const name of RECORDED_SIGNALS) {
          if (signals[name] === true) totals[name] += 1
        }
      }
    }

    if (rows.length < CALIBRATION_PAGE_SIZE) break
  }

  return {
    measuredGames,
    measuredSeats,
    signalCounts: measuredSeats > 0 ? totals : null,
  }
}