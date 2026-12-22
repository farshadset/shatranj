import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { isAdminConfigured } from '@/lib/admin/session'
import { audienceBuckets, audienceWindows } from '@/lib/admin/audience-windows'
import { formatLobbyTimeControl } from '@/lib/chess/time-control'
import { ENGINE_DAILY_BUDGET_SECONDS } from '@/lib/chess/analysis/engine-budget'
import { liveTaskCount, reviewActivity } from '@/lib/server/live-activity'
import type { Json } from '@/lib/profile/database.types'

/**
 * Everything the admin panel reads and writes, in one place.
 *
 * The panel is a window onto the tables the chess site already maintains — games,
 * sessions, profiles, the anti-cheat measures, the chat log. It writes only through
 * paths that already exist for the site's own use (`close_stale_games`,
 * `prune_abandoned_rooms`, the rating-voided columns), because a second writer over
 * game rows is where subtle corruption would come from.
 *
 * Reads that touch columns the generated types do not know about yet (the voiding
 * columns) go through a table-name cast, the same escape the site's own history code
 * uses, and type their rows locally. Everything else is typed.
 */

export class AdminDataUnavailableError extends Error {
  constructor(message = 'داده‌های مدیریت در دسترس نیست.') {
    super(message)
  }
}

export function requireClient(): NonNullable<ReturnType<typeof getSupabaseAdmin>> {
  if (!isAdminConfigured()) {
    throw new AdminDataUnavailableError('ADMIN_PASSWORD تنظیم نشده است.')
  }
  const admin = getSupabaseAdmin()
  if (!admin) throw new AdminDataUnavailableError('اتصال به دیتابیس برقرار نیست.')
  return admin
}

async function countOf(query: {
  count: number | null
  error: { message: string } | null
}): Promise<number> {
  if (query.error) throw new AdminDataUnavailableError(query.error.message)
  return query.count ?? 0
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

/** One time bucket of the audience chart. */
export type AudienceSeriesPoint = {
  id: string
  label: string
  /** Bucket start, ISO; the chart filters ranges by it. */
  at: string
  online: number
  signups: number
  purchases: number
}

export type Overview = {
  games: {
    total: number
    waiting: number
    active: number
    checkmate: number
    draw: number
    timeout: number
    activeWithBot: number
    /** Every finished or running game against the Maia bot, not only active ones. */
    withBot: number
  }
  sessionsLastFiveMinutes: number
  onlineUsers: number
  puzzleActive: number
  profiles: number
  guestRatings: number
  /** Rows in `imported_games`: Lichess and chess.com history, not site games. */
  importedGames: number
  newsDrafts: number
  cheat: {
    reports: number
    flaggedAnalyses: number
    antiCheatArmed: boolean | null
  }
  /**
   * The usage trackers, counted by the beacon the client posts.
   *
   * Both halves are null when the migrations the trackers live behind are not applied
   * where this panel reads: the numbers are known only where the table exists, and a
   * dashboard that guessed an answer would be a worse companion than a dash.
   */
  usage: {
    analysisOpen: number | null
    bestMoveKey: number | null
  }
  /**
   * Uses of the interactive tools per window, from `usage_events`.
   *
   * `analysisBrowser` and `analysisServer` split the shown reviews by the engine
   * that answered them; `analysisOpen` and `bestMoveKey` are the same uses the
   * running counters total, but per window. A metric is null when the read
   * failed, which is not the same as zero. Null as a whole when the migration is
   * not applied where the panel reads.
   */
  usageByWindow: Array<{
    id: string
    analysisBrowser: number | null
    analysisServer: number | null
    analysisOpen: number | null
    bestMoveKey: number | null
  }> | null
  /**
   * The most-played time controls, read from the games table and the imported
   * history; null without the migration. Each control carries its games split by
   * source, so a control that is only popular on a provider is not read as this
   * site's own taste.
   */
  popularTimeControls: Array<{
    label: string
    games: number
    site: number
    lichess: number
    chesscom: number
  }> | null
  /** Games created per day for the last seven days, oldest first. */
  activityLast7Days: Array<{
    date: string
    label: string
    games: number
  }>
  /**
   * One row per time window: distinct people seen online, accounts created and
   * accounts bought. A metric is null when its source could not be read, which is
   * not the same as zero.
   */
  audience: Array<{
    id: string
    label: string
    since: string | null
    until: string | null
    online: number | null
    signups: number | null
    purchases: number | null
  }>
  /**
   * The same counts per bucket, for the chart's line: hours of today, the last
   * 90 days, 53 weeks and 60 months. Which list a range reads is the client's
   * choice; all of them arrive together so switching a range needs no round trip.
   */
  audienceSeries: {
    hourly: AudienceSeriesPoint[]
    daily: AudienceSeriesPoint[]
    weekly: AudienceSeriesPoint[]
    monthly: AudienceSeriesPoint[]
  }
  /** Accounts on a paid plan right now. */
  paidProfiles: number
  /**
   * Heavy work in flight on this server process right now: full-game reviews and
   * best-move key searches. Read from the process-shared counters, not the database,
   * so they are per web container rather than site-wide.
   */
  live: {
    analysesRunning: number
    analysesQueued: number
    keysRunning: number
  }
  /** Classrooms with someone present right now; null when the table cannot be read. */
  classrooms: {
    rooms: number
    people: number
  } | null
  /** Browser errors reported in the last 24 hours; null when the table cannot be read. */
  clientErrors24h: number | null
  /** The newest backup row, or whether the table could be read at all. */
  backups: {
    readable: boolean
    latest: BackupRun | null
  }
  /**
   * Engine seconds spent today against the deployment's daily cap.
   *
   * Null when the counter could not be read. This is the number that decides how
   * many reviews the site can still serve today, so it belongs on the dashboard
   * next to the live counts rather than in a log.
   */
  engineSeconds: {
    spent: number
    budget: number
  } | null
}

export async function getOverview(): Promise<Overview> {
  const admin = requireClient()

  const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString()
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const windows = audienceWindows()
  const buckets = audienceBuckets()
  // The classroom's own presence window: a participant counts as in the room for 45
  // seconds after their last heartbeat, so a room with one is a class actually being
  // held rather than a row somebody left behind.
  const classroomPresenceCutoff = new Date(Date.now() - 45 * 1000).toISOString()

  // Every read below goes into `Promise.all` as a live request — not `count(await ...)`,
  // because an `await` inside the array literal runs before `Promise.all` is called at
  // all, and eighteen sequential round trips to the hosted database from the Arvan
  // server cost six to eight seconds: long enough that the dashboard read as a hang
  // behind the loading screen. Fired together they cost one round trip. The *OrZero
  // helpers guard reads whose tables the migrations may not have; the two untyped reads
  // keep their "unknown, not zero" handling below.
  const countOfQuery = (build: PromiseLike<{ count: number | null }>): Promise<number> =>
    Promise.resolve(build).then((query) => query.count ?? 0)
  const countOfQueryOrZero = (build: PromiseLike<{ count: number | null }>): Promise<number> =>
    countOfQuery(build).catch(() => 0)
  const countOrNull = async (
    build: PromiseLike<{ count: number | null; error?: { message: string } | null }>,
  ): Promise<number | null> => {
    try {
      const query = await build
      if (query.error) return null
      return query.count ?? 0
    } catch {
      return null
    }
  }

  const [
    total,
    waiting,
    active,
    checkmate,
    draw,
    timeout,
    activeWithBot,
    botGames,
    sessions,
    onlineUsers,
    puzzleActive,
    profiles,
    guests,
    importedGames,
    newsDrafts,
    cheatReports,
    flaggedAnalyses,
    usageResult,
    controlsResult,
    clientErrors24h,
    latestBackupResult,
    classroomPresenceResult,
    engineSecondsResult,
    paidProfiles,
    audienceResult,
    usageWindowsResult,
  ] = await Promise.all([
    countOfQuery(admin.from('games').select('room_id', { count: 'exact', head: true })),
    countOfQuery(admin.from('games').select('room_id', { count: 'exact', head: true }).eq('status', 'waiting')),
    countOfQuery(admin.from('games').select('room_id', { count: 'exact', head: true }).eq('status', 'active')),
    countOfQuery(admin.from('games').select('room_id', { count: 'exact', head: true }).eq('status', 'checkmate')),
    countOfQuery(admin.from('games').select('room_id', { count: 'exact', head: true }).eq('status', 'draw')),
    countOfQuery(admin.from('games').select('room_id', { count: 'exact', head: true }).eq('status', 'timeout')),
    countOfQuery(
      admin
        .from('games')
        .select('room_id', { count: 'exact', head: true })
        .eq('status', 'active')
        .eq('opponent_is_bot', true),
    ),
    countOfQuery(
      admin
        .from('games')
        .select('room_id', { count: 'exact', head: true })
        .eq('opponent_is_bot', true),
    ),
    countOfQuery(
      admin
        .from('game_sessions')
        .select('room_id', { count: 'exact', head: true })
        .gte('last_seen_at', fiveMinutesAgo),
    ),
    countOfQueryOrZero(
      admin
        .from('game_sessions')
        .select('client_id', { count: 'exact', head: true })
        .gte('last_seen_at', fiveMinutesAgo),
    ),
    countOfQueryOrZero(
      admin
        .from('puzzle_ratings')
        .select('player_key', { count: 'exact', head: true })
        .gte('last_played_at', fiveMinutesAgo),
    ),
    countOfQuery(admin.from('profiles').select('id', { count: 'exact', head: true })),
    countOfQuery(admin.from('game_sessions').select('client_id', { count: 'exact', head: true })),
    countOfQueryOrZero(
      admin.from('imported_games' as never).select('id', { count: 'exact', head: true }),
    ),
    // Each name gets the table it says: news drafts from `news_articles`, cheat reports
    // from `cheat_reports`, flagged analyses from `game_strength_analyses`. The block as
    // first written had these queries rotated one position against the names — the news
    // card read the cheat-report count, the reports figure read news drafts, and
    // "suspicious logins" read the flagged analyses, a number whose own table does not
    // exist anywhere in the schema — so `suspiciousUserLogins` is gone from the Overview
    // and the dashboard card reads the cheat-report count instead.
    countOfQuery(
      admin
        .from('news_articles' as never)
        .select('key', { count: 'exact', head: true })
        .is('approved_at', null),
    ),
    countOfQueryOrZero(admin.from('cheat_reports').select('id', { count: 'exact', head: true })),
    countOfQuery(
      admin
        .from('game_strength_analyses')
        .select('room_id', { count: 'exact', head: true })
        .neq('verdict', 'clean'),
    ),
    // The two reads for the newest cards sit beside the counters rather than under
    // them: either can come back empty, and both degrade to null rather than to zero,
    // because zero claims "nobody used it" when a missing migration says "cannot know".
    (admin.from('feature_usage' as never).select('feature, uses') as unknown) as Promise<{
      data: Array<{ feature?: unknown; uses?: unknown }> | null
      error: { message: string } | null
    }>,
    (admin.rpc('popular_time_controls_by_source' as 'prune_stale_games') as unknown) as Promise<{
      data: Array<Record<string, unknown>> | null
      error: { message: string } | null
    }>,
    countOrNull(
      admin
        .from('client_events')
        .select('id', { count: 'exact', head: true })
        .gte('created_at', dayAgo),
    ),
    admin
      .from('backup_runs' as never)
      .select(
        'id,kind,status,requested_at,started_at,finished_at,duration_ms,size_bytes,checksum_sha256,file_path,offsite,error,details',
      )
      .order('requested_at', { ascending: false })
      .limit(1),
    // One row per open tab, so this stays small: only tabs that polled in the last
    // 45 seconds come back, and the room ids are folded into a count below.
    admin
      .from('classroom_participants')
      .select('room_id')
      .gte('last_seen_at', classroomPresenceCutoff),
    // Seconds of engine search already spent today. The RPC is the one the
    // engine budget itself reads before each search.
    (admin.rpc('read_engine_seconds' as never) as unknown) as Promise<{
      data: unknown
      error: { message: string } | null
    }>,
    countOfQuery(
      admin
        .from('profiles')
        .select('id', { count: 'exact', head: true })
        .in('plan', ['bronze', 'silver', 'gold']),
    ),
    // Distinct online browsers, signups and purchases per window, counted in
    // one SQL call: PostgREST can count rows but not distinct values, and the
    // nine summary windows plus every chart bucket would otherwise be hundreds
    // of round trips. One call for both keeps the dashboard at one query.
    ((admin.rpc as unknown) as (
      fn: string,
      args: Record<string, unknown>,
    ) => Promise<{
      data: Array<Record<string, unknown>> | null
      error: { message: string } | null
    }>)('admin_audience_counts', {
      p_windows: [
        ...windows.map(({ id, since, until }) => ({ id, since, until })),
        ...(['hourly', 'daily', 'weekly', 'monthly'] as const).flatMap((group) =>
          buckets[group].map(({ id, since, until }) => ({ id, since, until })),
        ),
      ],
    }),
    // The same nine windows over the usage timeline, so the analysis panel's
    // numbers change with the range selector instead of being running totals.
    ((admin.rpc as unknown) as (
      fn: string,
      args: Record<string, unknown>,
    ) => Promise<{
      data: Array<Record<string, unknown>> | null
      error: { message: string } | null
    }>)('admin_usage_counts', {
      p_windows: windows.map(({ id, since, until }) => ({ id, since, until })),
    }),
  ])

  const { data: settingsRow, error: settingsError } = await admin
    .from('anti_cheat_settings' as never)
    .select('armed')
  if (settingsError) throw new AdminDataUnavailableError(settingsError.message)

  // Seven small counts in one parallel round trip: enough for the dashboard's
  // activity shape without reading every recent game row into the server.
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const activityDays = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(today)
    day.setDate(day.getDate() - (6 - index))
    return day
  })
  const activityCounts = await Promise.all(
    activityDays.map((day) => {
      const end = new Date(day)
      end.setDate(end.getDate() + 1)
      return countOfQuery(
        admin
          .from('games')
          .select('room_id', { count: 'exact', head: true })
          .gte('created_at', day.toISOString())
          .lt('created_at', end.toISOString()),
      )
    }),
  )
  const activityLast7Days = activityDays.map((day, index) => ({
    date: day.toISOString(),
    label: day.toLocaleDateString('fa-IR', { weekday: 'short' }),
    games: activityCounts[index] ?? 0,
  }))

  // The beacon's counters, with the migration's absence reported as "unknown" rather
  // than as two zeroes: a card that reads 0 while the table is not there lies about
  // the tools, and a dash does not.
  const usageRows = usageResult.data ?? []
  if (usageResult.error) {
    console.warn('[admin/overview] feature_usage unreadable', usageResult.error.message)
  }
  const usageOf = (feature: string): number | null => {
    if (usageResult.error || !Array.isArray(usageResult.data)) return null
    const row = usageRows.find((entry) => entry.feature === feature)
    return typeof row?.uses === 'number' ? row.uses : null
  }

  const controlRows = controlsResult.data ?? []
  if (controlsResult.error) {
    console.warn(
      '[admin/overview] popular_time_controls_by_source unreadable',
      controlsResult.error.message,
    )
  }
  // One row per (control, source); the card reads one entry per control. The
  // sources are exactly these three: our own games, and the two providers the
  // imported_games provider check allows.
  const controlsByKey = new Map<
    string,
    { label: string; site: number; lichess: number; chesscom: number }
  >()
  for (const row of controlRows) {
    const timeControlMs = Number(row.time_control_ms ?? 0)
    const incrementMs = Number(row.increment_ms ?? 0)
    const key = `${timeControlMs}:${incrementMs}`
    const entry = controlsByKey.get(key) ?? {
      label: formatLobbyTimeControl(timeControlMs, incrementMs),
      site: 0,
      lichess: 0,
      chesscom: 0,
    }
    const games = Number(row.games ?? 0)
    const source = String(row.source ?? '')
    if (source === 'site') entry.site += games
    else if (source === 'lichess') entry.lichess += games
    else if (source === 'chesscom') entry.chesscom += games
    controlsByKey.set(key, entry)
  }
  const popularTimeControls = Array.isArray(controlsResult.data)
    ? [...controlsByKey.values()]
        .map((entry) => ({
          ...entry,
          games: entry.site + entry.lichess + entry.chesscom,
        }))
        .sort((a, b) => b.games - a.games)
    : null

  const latestBackupRows = ((latestBackupResult.data ?? []) as unknown) as BackupRunRow[]
  const backups: Overview['backups'] = latestBackupResult.error
    ? { readable: false, latest: null }
    : {
        readable: true,
        latest: latestBackupRows[0] ? toBackupRun(latestBackupRows[0]) : null,
      }

  // The counter is a numeric column and may arrive as a string; a read failure
  // is reported as unknown rather than as zero spent.
  const engineSpent = Number(engineSecondsResult.data)
  const engineSeconds: Overview['engineSeconds'] =
    engineSecondsResult.error || !Number.isFinite(engineSpent)
      ? null
      : { spent: Math.round(engineSpent), budget: ENGINE_DAILY_BUDGET_SECONDS }

  const classroomRows = classroomPresenceResult.data
  const classrooms: Overview['classrooms'] =
    classroomPresenceResult.error || !Array.isArray(classroomRows)
      ? null
      : {
          rooms: new Set(classroomRows.map((row) => row.room_id)).size,
          people: classroomRows.length,
        }

  // The audience numbers. The nine summary windows and every chart bucket came
  // back from one SQL call; a failed call leaves the summary metrics as dashes
  // and the chart empty rather than drawing zeroes that would claim nobody ever
  // showed up.
  const audienceRows = audienceResult.data ?? []
  if (audienceResult.error) {
    console.warn(
      '[admin/overview] admin_audience_counts unreadable',
      audienceResult.error.message,
    )
  }
  const audienceByWindow = new Map(
    audienceRows.map((row) => [String(row.window_id ?? ''), row]),
  )
  const readMetric = (id: string, metric: string): number | null => {
    const row = audienceByWindow.get(id)
    return audienceResult.error || !row ? null : Number(row[metric] ?? 0)
  }
  const audience: Overview['audience'] = windows.map((window) => ({
    id: window.id,
    label: window.label,
    since: window.since,
    until: window.until,
    online: readMetric(window.id, 'online'),
    signups: readMetric(window.id, 'signups'),
    purchases: readMetric(window.id, 'purchases'),
  }))
  const toSeries = (group: keyof typeof buckets): AudienceSeriesPoint[] =>
    audienceResult.error
      ? []
      : buckets[group].map((bucket) => ({
          id: bucket.id,
          label: bucket.label,
          at: bucket.since,
          online: readMetric(bucket.id, 'online') ?? 0,
          signups: readMetric(bucket.id, 'signups') ?? 0,
          purchases: readMetric(bucket.id, 'purchases') ?? 0,
        }))
  const audienceSeries: Overview['audienceSeries'] = {
    hourly: toSeries('hourly'),
    daily: toSeries('daily'),
    weekly: toSeries('weekly'),
    monthly: toSeries('monthly'),
  }

  // The usage timeline, windowed the same way. A failed call leaves every
  // metric null (a dash) rather than drawing zeroes that would claim the tools
  // were never used.
  const usageWindowRows = usageWindowsResult.data ?? []
  if (usageWindowsResult.error) {
    console.warn(
      '[admin/overview] admin_usage_counts unreadable',
      usageWindowsResult.error.message,
    )
  }
  const usageByWindow: Overview['usageByWindow'] = usageWindowsResult.error
    ? null
    : windows.map((window) => {
        const rows = usageWindowRows.filter(
          (row) => String(row.window_id ?? '') === window.id,
        )
        const sum = (feature: string, source: string | null): number =>
          rows.reduce(
            (total, row) =>
              String(row.feature ?? '') === feature &&
              (source === null || String(row.source ?? '') === source)
                ? total + Number(row.uses ?? 0)
                : total,
            0,
          )
        return {
          id: window.id,
          analysisBrowser: sum('analysis.answer', 'browser'),
          analysisServer: sum('analysis.answer', 'server'),
          analysisOpen: sum('analysis.open', null),
          bestMoveKey: sum('best-move.key', null),
        }
      })

  const analyses = reviewActivity()

  return {
    games: {
      total,
      waiting,
      active,
      checkmate,
      draw,
      timeout,
      activeWithBot,
      withBot: botGames,
    },
    sessionsLastFiveMinutes: sessions,
    onlineUsers: onlineUsers || 0,
    puzzleActive: puzzleActive || 0,
    profiles,
    guestRatings: guests,
    importedGames,
    newsDrafts,
    cheat: {
      reports: cheatReports,
      flaggedAnalyses,
      antiCheatArmed:
        ((settingsRow as unknown) as Array<{ armed: boolean } | null> | null)?.[0]?.armed ?? null,
    },
    usage: {
      analysisOpen: usageOf('analysis.open'),
      bestMoveKey: usageOf('best-move.key'),
    },
    popularTimeControls,
    activityLast7Days,
    audience,
    audienceSeries,
    usageByWindow,
    paidProfiles,
    live: {
      analysesRunning: analyses.active,
      analysesQueued: analyses.queued,
      keysRunning: liveTaskCount('key'),
    },
    classrooms,
    clientErrors24h,
    backups,
    engineSeconds,
  }
}

// ---------------------------------------------------------------------------
// Games
// ---------------------------------------------------------------------------

export type AdminGameRow = {
  roomId: string
  status: string
  turn: string
  moveCount: number
  timeControlMs: number
  incrementMs: number
  whiteName: string | null
  blackName: string | null
  whiteRating: number | null
  blackRating: number | null
  whitePlayerId: string | null
  blackPlayerId: string | null
  opponentIsBot: boolean
  botRating: number | null
  spectators: number
  correspondence: boolean
  voided: boolean
  winner: string | null
  drawReason: string | null
  createdAt: string
  updatedAt: string
  endedAt: string | null
}

export type GameListFilters = {
  // `finished` covers the three terminal statuses at once; the dashboard's finished
  // count links here, and querying them one at a time it is not.
  status: 'all' | 'waiting' | 'active' | 'checkmate' | 'draw' | 'timeout' | 'finished'
  bot: 'all' | 'human' | 'bot'
  search: string
  page: number
  perPage: number
}

const GAME_COLUMNS = [
  'room_id',
  'status',
  'turn',
  'move_count',
  'time_control_ms',
  'increment_ms',
  'white_player',
  'black_player',
  'white_player_id',
  'black_player_id',
  'opponent_is_bot',
  'bot_rating',
  'spectator_count',
  'correspondence',
  'rating_voided',
  'winner',
  'draw_reason',
  'created_at',
  'updated_at',
  'ended_at',
].join(', ')

function playerName(value: unknown): string | null {
  if (value === null || typeof value !== 'object') return null
  const name = (value as { name?: unknown }).name
  return typeof name === 'string' && name.length > 0 ? name : null
}

function toGameRow(
  row: Record<string, unknown>,
  ratings: Map<string, number>,
): AdminGameRow {
  const whiteName = playerName(row.white_player)
  const blackName = playerName(row.black_player)
  const botRating = typeof row.bot_rating === 'number' ? row.bot_rating : null
  // Bot games are always created the same way: the human takes white, the bot is seated
  // black through the normal join path — so the bot seat is black whenever the room's
  // opponent is a bot, and the other seat is an ordinary human.
  const botSeat = row.opponent_is_bot === true
  return {
    roomId: String(row.room_id),
    status: String(row.status ?? ''),
    turn: String(row.turn ?? ''),
    moveCount: Number(row.move_count ?? 0),
    timeControlMs: Number(row.time_control_ms ?? 0),
    incrementMs: Number(row.increment_ms ?? 0),
    whiteName,
    blackName,
    whiteRating: seatRating(whiteName, false, botRating, ratings),
    blackRating: seatRating(blackName, botSeat, botRating, ratings),
    whitePlayerId: typeof row.white_player_id === 'string' ? row.white_player_id : null,
    blackPlayerId: typeof row.black_player_id === 'string' ? row.black_player_id : null,
    opponentIsBot: Boolean(row.opponent_is_bot),
    botRating,
    spectators: Number(row.spectator_count ?? 0),
    correspondence: Boolean(row.correspondence),
    voided: Boolean(row.rating_voided),
    winner: typeof row.winner === 'string' ? row.winner : null,
    drawReason: typeof row.draw_reason === 'string' ? row.draw_reason : null,
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
    endedAt: typeof row.ended_at === 'string' ? row.ended_at : null,
  }
}

/**
 * The rating a seat shows next to its name.
 *
 * A bot carries the level's stored rating; a named human is looked up in `profiles` by
 * name. A guest (no profile row) shows a dash rather than a fabricated number — the
 * sample panels on the site only print a rating when one is known, and guessing one in
 * an administrative view is worse than showing none.
 */
function seatRating(
  name: string | null,
  isBotSeat: boolean,
  botRating: number | null,
  profiles: Map<string, number>,
): number | null {
  if (isBotSeat) return botRating
  if (!name) return null
  return profiles.get(name.toLowerCase()) ?? null
}

/** One bulk read of the profile ratings this page's seat names match exactly. */
async function profileRatingsBySeatName(
  admin: NonNullable<ReturnType<typeof getSupabaseAdmin>>,
  names: string[],
): Promise<Map<string, number>> {
  const ratings = new Map<string, number>()
  const unique = [...new Set(names.filter((name) => name.length > 0))]
  if (unique.length === 0) return ratings

  const { data, error } = await admin
    .from('profiles')
    .select('username, rating')
    .in('username', unique)
  if (error) {
    // A missing rating shows a dash; the list itself must not fold because of it.
    console.warn('[admin/games] could not read seat ratings', error)
    return ratings
  }
  for (const row of ((data ?? []) as unknown) as Array<{ username?: unknown; rating?: unknown }>) {
    if (typeof row.username === 'string' && typeof row.rating === 'number') {
      ratings.set(row.username.toLowerCase(), row.rating)
    }
  }
  return ratings
}

export async function listGames(
  filters: GameListFilters,
): Promise<{ games: AdminGameRow[]; total: number }> {
  const admin = requireClient()

  // The voiding columns are not in the generated types yet, so this read is typed
  // through the table-name cast and the columns it selects are the truth.
  let query = admin
    .from('games' as never)
    .select(GAME_COLUMNS, { count: 'exact' })

  if (filters.status === 'finished') {
    query = query.in('status', ['checkmate', 'draw', 'timeout'])
  } else if (filters.status !== 'all') {
    query = query.eq('status', filters.status)
  }
  if (filters.bot === 'human') {
    query = query.eq('opponent_is_bot', false)
  } else if (filters.bot === 'bot') {
    query = query.eq('opponent_is_bot', true)
  }
  const search = filters.search.trim().toLowerCase()
  if (search.length > 0) {
    query = query.ilike('room_id', `%${search}%`)
  }

  const offset = Math.max(0, (filters.page - 1) * filters.perPage)
  const { data, error, count } = await query
    .order('updated_at', { ascending: false })
    .range(offset, offset + filters.perPage - 1)

  if (error) throw new AdminDataUnavailableError(error.message)
  const rows = ((data ?? []) as unknown) as Array<Record<string, unknown>>
  const seatNames = rows
    .flatMap((row) => [playerName(row.white_player), playerName(row.black_player)])
    .filter((name): name is string => name !== null)
  const ratings = await profileRatingsBySeatName(admin, seatNames)
  return {
    games: rows.map((row) => toGameRow(row, ratings)),
    total: count ?? rows.length,
  }
}

export type CloseStaleResult = {
  closedWaiting: number
  closedFlagFall: number
  closedAbandoned: number
  closedNoContest: number
}

/**
 * Closes games the site's own maintenance path considers over: waiting rooms nobody
 * joined, games whose flag fell, and games abandoned for a given number of hours.
 *
 * The interval, not a list of rooms, is what is handed over — the decision of which
 * games qualify belongs to the database function and not to the panel, and a bot game
 * is never scored by a flag fall because the function skips bot seats for that.
 */
export async function closeStaleGames(hours: number): Promise<CloseStaleResult> {
  const admin = requireClient()
  const clamped = Math.min(720, Math.max(1, Math.round(hours) || 24))
  const { data, error } = await admin.rpc('close_stale_games', {
    p_abandoned_after: `${clamped} hours`,
    p_batch_limit: 500,
  })
  if (error) throw new AdminDataUnavailableError(error.message)
  const row = data?.[0]
  return {
    closedWaiting: row?.closed_waiting ?? 0,
    closedFlagFall: row?.closed_flag_fall ?? 0,
    closedAbandoned: row?.closed_abandoned ?? 0,
    closedNoContest: row?.closed_no_contest ?? 0,
  }
}

/** Deletes rooms the maintenance path considers abandoned. Destructive; the rows go. */
export async function pruneAbandonedRooms(hours: number): Promise<number> {
  const admin = requireClient()
  const clamped = Math.min(720, Math.max(1, Math.round(hours) || 24))
  const { data, error } = await admin.rpc('prune_abandoned_rooms', {
    p_interval: `${clamped} hours`,
  })
  if (error) throw new AdminDataUnavailableError(error.message)
  return data ?? 0
}

/**
 * Marks a room's rating outcome as not to be trusted, or takes the mark off again.
 *
 * The voiding columns are not in the generated types yet, so the patch is typed
 * through never: the columns exist in the database and the site reads them back.
 */
export async function setRatingVoid(
  roomId: string,
  voided: boolean,
  reason?: string,
): Promise<void> {
  const admin = requireClient()
  const room = roomId.trim().toLowerCase()
  if (!room) throw new AdminDataUnavailableError('شناسه اتاق نامعتبر است.')

  const patch: Record<string, unknown> = voided
    ? {
        rating_voided: true,
        rating_void_reason: reason?.trim() || 'retracted by administrator',
        rating_voided_at: new Date().toISOString(),
      }
    : {
        rating_voided: false,
        rating_void_reason: null,
        rating_voided_at: null,
      }

  const { error } = await admin.from('games').update(patch as never).eq('room_id', room)
  if (error) throw new AdminDataUnavailableError(error.message)
}

// ---------------------------------------------------------------------------
// Sessions (who has been around the site lately)
// ---------------------------------------------------------------------------

export type AdminSessionRow = {
  roomId: string
  playerId: string
  playerName: string
  color: string | null
  clientId: string
  createdAt: string
  lastSeenAt: string
}

/**
 * The session table, read one way: who held a room open recently.
 *
 * `token_hash` is deliberately not read at all — it is an identity credential and the
 * panel has no business echoing it anywhere. `last_seen_at` is what a session row says
 * about presence: there is no other "online" record on the site to consult.
 */
export async function listSessions(filters: {
  minutes: number
  limit: number
}): Promise<AdminSessionRow[]> {
  const admin = requireClient()
  const since = new Date(Date.now() - Math.min(1440, Math.max(1, Math.round(filters.minutes))) * 60 * 1000).toISOString()

  const { data, error } = await admin
    .from('game_sessions')
    .select('room_id, player_id, player_name, color, client_id, created_at, last_seen_at')
    .gte('last_seen_at', since)
    .order('last_seen_at', { ascending: false })
    .limit(Math.min(500, Math.max(1, filters.limit)))

  if (error) throw new AdminDataUnavailableError(error.message)
  return (((data ?? []) as unknown) as Array<Record<string, unknown>>).map((row) => ({
    roomId: String(row.room_id),
    playerId: String(row.player_id ?? ''),
    playerName: String(row.player_name ?? ''),
    color: typeof row.color === 'string' ? row.color : null,
    clientId: String(row.client_id ?? ''),
    createdAt: String(row.created_at ?? ''),
    lastSeenAt: String(row.last_seen_at ?? ''),
  }))
}

// ---------------------------------------------------------------------------
// Players
// ---------------------------------------------------------------------------

export type AdminPlayerRow = {
  id: string
  username: string
  rating: number
  gamesPlayed: number
  createdAt: string | null
  lastActiveAt: string | null
}

export async function listPlayers(filters: {
  search: string
  order: 'rating' | 'games_played' | 'recent'
  page: number
  perPage: number
}): Promise<{ players: AdminPlayerRow[]; total: number }> {
  const admin = requireClient()

  const query = admin
    .from('profiles')
    .select('id, username, rating, games_played, created_at, last_active_at', { count: 'exact' })

  const search = filters.search.trim()
  const filtered = search.length > 0 ? query.ilike('username', `%${search}%`) : query

  const ordered =
    filters.order === 'rating'
      ? filtered.order('rating', { ascending: false })
      : filters.order === 'games_played'
        ? filtered.order('games_played', { ascending: false })
        : filtered.order('last_active_at', { ascending: false, nullsFirst: false })

  const offset = Math.max(0, (filters.page - 1) * filters.perPage)
  const { data, error, count } = await ordered.range(offset, offset + filters.perPage - 1)

  if (error) throw new AdminDataUnavailableError(error.message)
  const rows = ((data ?? []) as unknown) as Array<Record<string, unknown>>
  return {
    players: rows.map((row) => ({
      id: String(row.id),
      username: String(row.username ?? ''),
      rating: Number(row.rating ?? 0),
      gamesPlayed: Number(row.games_played ?? 0),
      createdAt: typeof row.created_at === 'string' ? row.created_at : null,
      lastActiveAt: typeof row.last_active_at === 'string' ? row.last_active_at : null,
    })),
    total: count ?? rows.length,
  }
}

export type AdminGuestRow = {
  clientId: string
  rating: number
  gamesPlayed: number
  updatedAt: string | null
}

/**
 * The guests' ladder, read straight from `guest_ratings`.
 *
 * A guest has no profile row — their rating sits against the browser's `client_id`, the
 * only identity that survives a reload. The two lookups in this file (seat ratings in
 * the games list, guests here) can therefore disagree about one person, and the panel
 * shows them as the two populations they are rather than pretending one lookup covers
 * both.
 */
export async function listGuests(filters: {
  page: number
  perPage: number
}): Promise<{ guests: AdminGuestRow[]; total: number }> {
  const admin = requireClient()

  const { data, error, count } = await admin
    .from('guest_ratings')
    .select('client_id, rating, games_played, updated_at', { count: 'exact' })
    .order('rating', { ascending: false })
    .range(
      Math.max(0, (filters.page - 1) * filters.perPage),
      Math.max(0, (filters.page - 1) * filters.perPage) + filters.perPage - 1,
    )

  if (error) throw new AdminDataUnavailableError(error.message)
  const rows = ((data ?? []) as unknown) as Array<Record<string, unknown>>
  return {
    guests: rows.map((row) => ({
      clientId: String(row.client_id ?? ''),
      rating: Number(row.rating ?? 0),
      gamesPlayed: Number(row.games_played ?? 0),
      updatedAt: typeof row.updated_at === 'string' ? row.updated_at : null,
    })),
    total: count ?? rows.length,
  }
}

// ---------------------------------------------------------------------------
// Anti-cheat
// ---------------------------------------------------------------------------

export type AdminAnalysisRow = {
  roomId: string
  analyzedAt: string
  verdict: string
  whiteKey: string | null
  blackKey: string | null
  whiteP50: number | null
  blackP50: number | null
  whiteScore: number | null
  blackScore: number | null
  whiteMeanCpLoss: number | null
  blackMeanCpLoss: number | null
}

export type AdminCheatReportRow = {
  id: number
  roomId: string
  reporterKey: string
  reportedKey: string
  reason: string | null
  createdAt: string
}

export type AdminFlaggedPlayerRow = {
  playerKey: string
  baselineElo: number | null
  cleanPlays: number
  flaggedPlays: number
  reportsReceived: number
  warningsIssued: number
  lastWarnedAt: string | null
}

export async function listAntiCheat(filters: {
  analysisFilter: 'all' | 'suspicious' | 'watch' | 'flagged'
  limit: number
}): Promise<{
  analyses: AdminAnalysisRow[]
  reports: AdminCheatReportRow[]
  topFlagged: AdminFlaggedPlayerRow[]
}> {
  const admin = requireClient()

  let analysisQuery = admin
    .from('game_strength_analyses')
    .select(
      [
        'room_id',
        'analyzed_at',
        'verdict',
        'white_key',
        'black_key',
        'white_p50_elo',
        'black_p50_elo',
        'white_score',
        'black_score',
        'white_mean_cp_loss',
        'black_mean_cp_loss',
      ].join(', '),
    )

  if (filters.analysisFilter === 'suspicious') {
    // Both bands are review candidates: `watch` is a single signal and `flagged` is
    // two agreeing ones, and a manager looking for suspicious players needs the whole
    // queue rather than only the band that is rare enough to flag on its own.
    analysisQuery = analysisQuery.in('verdict', ['watch', 'flagged'])
  } else if (filters.analysisFilter === 'watch') {
    analysisQuery = analysisQuery.eq('verdict', 'watch')
  } else if (filters.analysisFilter === 'flagged') {
    analysisQuery = analysisQuery.eq('verdict', 'flagged')
  }

  const [analyses, reports, topFlagged] = await Promise.all([
    analysisQuery
      .order('analyzed_at', { ascending: false })
      .limit(Math.min(200, Math.max(1, filters.limit))),
    admin
      .from('cheat_reports')
      .select('id, room_id, reporter_key, reported_key, reason, created_at')
      .order('created_at', { ascending: false })
      .limit(100),
    admin
      .from('player_strength_profiles')
      .select(
        [
          'player_key',
          'baseline_elo',
          'clean_plays',
          'flagged_plays',
          'reports_received',
          'warnings_issued',
          'last_warned_at',
        ].join(', '),
      )
      .gt('flagged_plays', 0)
      .order('flagged_plays', { ascending: false })
      .limit(20),
  ])

  if (analyses.error) throw new AdminDataUnavailableError(analyses.error.message)
  if (reports.error) throw new AdminDataUnavailableError(reports.error.message)
  if (topFlagged.error) throw new AdminDataUnavailableError(topFlagged.error.message)

  return {
    analyses: (((analyses.data ?? []) as unknown) as Array<Record<string, unknown>>).map((row) => ({
      roomId: String(row.room_id),
      analyzedAt: String(row.analyzed_at ?? ''),
      verdict: String(row.verdict ?? ''),
      whiteKey: typeof row.white_key === 'string' ? row.white_key : null,
      blackKey: typeof row.black_key === 'string' ? row.black_key : null,
      whiteP50: typeof row.white_p50_elo === 'number' ? row.white_p50_elo : null,
      blackP50: typeof row.black_p50_elo === 'number' ? row.black_p50_elo : null,
      whiteScore: typeof row.white_score === 'number' ? row.white_score : null,
      blackScore: typeof row.black_score === 'number' ? row.black_score : null,
      whiteMeanCpLoss: typeof row.white_mean_cp_loss === 'number' ? row.white_mean_cp_loss : null,
      blackMeanCpLoss: typeof row.black_mean_cp_loss === 'number' ? row.black_mean_cp_loss : null,
    })),
    reports: (((reports.data ?? []) as unknown) as Array<Record<string, unknown>>).map((row) => ({
      id: Number(row.id),
      roomId: String(row.room_id),
      reporterKey: String(row.reporter_key ?? ''),
      reportedKey: String(row.reported_key ?? ''),
      reason: typeof row.reason === 'string' ? row.reason : null,
      createdAt: String(row.created_at ?? ''),
    })),
    topFlagged: (((topFlagged.data ?? []) as unknown) as Array<Record<string, unknown>>).map(
      (row) => ({
        playerKey: String(row.player_key ?? ''),
        baselineElo: typeof row.baseline_elo === 'number' ? row.baseline_elo : null,
        cleanPlays: Number(row.clean_plays ?? 0),
        flaggedPlays: Number(row.flagged_plays ?? 0),
        reportsReceived: Number(row.reports_received ?? 0),
        warningsIssued: Number(row.warnings_issued ?? 0),
        lastWarnedAt: typeof row.last_warned_at === 'string' ? row.last_warned_at : null,
      }),
    ),
  }
}

// ---------------------------------------------------------------------------
// Chat
// ---------------------------------------------------------------------------

export type AdminChatRow = {
  id: string
  roomId: string
  senderColor: string
  senderName: string
  type: string
  value: string
  createdAt: string
}

export async function listChat(filters: {
  roomId: string
  limit: number
}): Promise<AdminChatRow[]> {
  const admin = requireClient()

  const query = admin
    .from('game_chat')
    .select('id, room_id, sender_color, sender_name, type, value, created_at')

  const room = filters.roomId.trim().toLowerCase()
  const scoped = room.length > 0 ? query.eq('room_id', room) : query

  const { data, error } = await scoped
    .order('created_at', { ascending: false })
    .limit(Math.min(200, Math.max(1, filters.limit)))

  if (error) throw new AdminDataUnavailableError(error.message)
  return (((data ?? []) as unknown) as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id),
    roomId: String(row.room_id),
    senderColor: String(row.sender_color ?? ''),
    senderName: String(row.sender_name ?? ''),
    type: String(row.type ?? ''),
    value: String(row.value ?? ''),
    createdAt: String(row.created_at ?? ''),
  }))
}

export async function deleteChatMessage(id: string): Promise<number> {
  const admin = requireClient()
  // A delete with no `.select` reports nothing back, so "not found" and "deleted" would
  // look identical; selecting the ids of the deleted rows is how the difference shows.
  const { data, error } = await admin
    .from('game_chat')
    .delete()
    .eq('id', id)
    .select('id')
  if (error) throw new AdminDataUnavailableError(error.message)
  return ((data ?? []) as Array<Record<string, unknown>>).length
}

// ---------------------------------------------------------------------------
// Unanswered quick matches
// ---------------------------------------------------------------------------

export type AdminUnmatchedRow = {
  roomId: string
  playerName: string | null
  playerId: string | null
  timeControl: string
  requestedAt: string
  closedAt: string | null
  /** True when the request is still 'waiting' with its expiry past — closed in the view, open in the table. */
  stillWaiting: boolean
}

/**
 * The quick-match requests nobody accepted, newest first.
 *
 * One read through the `unaccepted_quick_matches` function, which holds both the closed
 * and the expired-but-not-yet-closed cases — the second so a panel refresh soon after a
 * request expires still shows it, before maintenance has folded it. A guest has no
 * profile to resolve, so the name in the seat ('Guest-K7F2Q9', or the username a signed
 * in player carried) is shown as the table holds it rather than being chased further.
 */
export async function listUnmatchedQuickMatches(): Promise<AdminUnmatchedRow[]> {
  const admin = requireClient()

  // The function is newer than the generated types the service is typed against, so
  // the call is typed through the same escape the schema-newer-than-types reads use.
  const { data, error } = await (admin.rpc as unknown as (
    fn: 'prune_abandoned_rooms',
  ) => Promise<{
    data: Array<Record<string, unknown>> | null
    error: { message: string } | null
  }>)('unaccepted_quick_matches' as 'prune_abandoned_rooms')
  if (error) throw new AdminDataUnavailableError(error.message)
  return (((data ?? []) as unknown) as Array<Record<string, unknown>>).map((row) => ({
    roomId: String(row.room_id),
    playerName:
      typeof row.player_name === 'string' && row.player_name.length > 0
        ? row.player_name
        : null,
    playerId: typeof row.player_id === 'string' ? row.player_id : null,
    timeControl: formatLobbyTimeControl(
      Number(row.time_control_ms ?? 0),
      Number(row.increment_ms ?? 0),
    ),
    requestedAt: String(row.requested_at ?? ''),
    closedAt: typeof row.closed_at === 'string' ? row.closed_at : null,
    stillWaiting: Boolean(row.still_waiting),
  }))
}

// ---------------------------------------------------------------------------
// Client errors
// ---------------------------------------------------------------------------

export type AdminClientEventRow = {
  id: number
  createdAt: string
  source: string
  kind: string
  name: string
  fingerprint: string
  message: string | null
  stack: string | null
  route: string | null
  roomId: string | null
  clientId: string | null
  detail: Json
}

export type AdminClientEventGroup = {
  fingerprint: string
  kind: string
  name: string
  /** Events in the window, capped by the read below. */
  count: number
  /** Distinct browsers (`client_id`) behind the group. */
  clients: number
  firstSeen: string
  lastSeen: string
  route: string | null
  message: string | null
  stack: string | null
  detail: Json
}

export type ClientEventSummary = {
  days: number
  total: number
  distinctClients: number
  groups: AdminClientEventGroup[]
  recent: AdminClientEventRow[]
  /** True when the grouping read hit its row cap and counts are lower bounds. */
  truncated: boolean
}

/**
 * The browser's errors, grouped the way a person fixes them.
 *
 * The read is capped rather than paged: this panel is for "what is broken now",
 * and the newest two thousand events cover that window even on a bad day. The
 * exact total comes from the same query's count, so the page can say when the
 * grouping is a lower bound instead of quietly under-reporting.
 */
export async function getClientEvents(days: number): Promise<ClientEventSummary> {
  const admin = requireClient()
  const safeDays = [1, 7, 30].includes(days) ? days : 7
  const since = new Date(Date.now() - safeDays * 24 * 60 * 60 * 1000).toISOString()

  const { data, error, count } = await admin
    .from('client_events')
    .select(
      'id,created_at,source,kind,name,fingerprint,message,stack,route,room_id,client_id,detail',
      { count: 'exact' }
    )
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(2000)
  if (error) throw new AdminDataUnavailableError(error.message)

  const rows: AdminClientEventRow[] = ((data ?? []) as Array<{
    id: number
    created_at: string
    source: string
    kind: string
    name: string
    fingerprint: string
    message: string | null
    stack: string | null
    route: string | null
    room_id: string | null
    client_id: string | null
    detail: Json
  }>).map((row) => ({
    id: row.id,
    createdAt: row.created_at,
    source: row.source,
    kind: row.kind,
    name: row.name,
    fingerprint: row.fingerprint,
    message: row.message,
    stack: row.stack,
    route: row.route,
    roomId: row.room_id,
    clientId: row.client_id,
    detail: row.detail,
  }))

  const groups = new Map<
    string,
    AdminClientEventGroup & { clients: number; clientIds: Set<string> }
  >()
  const allClients = new Set<string>()

  for (const row of rows) {
    if (row.clientId) allClients.add(row.clientId)
    const existing = groups.get(row.fingerprint)
    if (existing) {
      existing.count += 1
      existing.lastSeen = row.createdAt
      if (row.clientId) existing.clientIds.add(row.clientId)
      existing.clients = existing.clientIds.size
      continue
    }
    const clientIds = new Set<string>()
    if (row.clientId) clientIds.add(row.clientId)
    groups.set(row.fingerprint, {
      fingerprint: row.fingerprint,
      kind: row.kind,
      name: row.name,
      count: 1,
      clients: clientIds.size,
      clientIds,
      firstSeen: row.createdAt,
      lastSeen: row.createdAt,
      route: row.route,
      message: row.message,
      stack: row.stack,
      detail: row.detail,
    })
  }

  return {
    days: safeDays,
    total: count ?? rows.length,
    distinctClients: allClients.size,
    groups: [...groups.values()]
      .map(({ clientIds: _clientIds, ...group }) => group)
      .sort((a, b) => b.count - a.count || b.lastSeen.localeCompare(a.lastSeen)),
    recent: rows.slice(0, 50),
    truncated: (count ?? rows.length) > rows.length,
  }
}

// ---------------------------------------------------------------------------
// Backups
// ---------------------------------------------------------------------------

export type BackupRun = {
  id: string
  kind: 'backup' | 'restore_test'
  status: 'requested' | 'running' | 'succeeded' | 'failed'
  requestedAt: string
  startedAt: string | null
  finishedAt: string | null
  durationMs: number | null
  sizeBytes: number | null
  checksumSha256: string | null
  filePath: string | null
  offsite: string | null
  error: string | null
  details: Json
}

type BackupRunRow = {
  id: string
  kind: 'backup' | 'restore_test'
  status: 'requested' | 'running' | 'succeeded' | 'failed'
  requested_at: string
  started_at: string | null
  finished_at: string | null
  duration_ms: number | null
  size_bytes: number | null
  checksum_sha256: string | null
  file_path: string | null
  offsite: string | null
  error: string | null
  details: Json
}

function toBackupRun(row: BackupRunRow): BackupRun {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    requestedAt: row.requested_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    durationMs: row.duration_ms,
    sizeBytes: row.size_bytes,
    checksumSha256: row.checksum_sha256,
    filePath: row.file_path,
    offsite: row.offsite,
    error: row.error,
    details: row.details,
  }
}

/** The newest backup and restore-test rows, newest first. */
export async function listBackupRuns(limit = 20): Promise<BackupRun[]> {
  const admin = requireClient()
  const { data, error } = await admin
    .from('backup_runs' as never)
    .select(
      'id,kind,status,requested_at,started_at,finished_at,duration_ms,size_bytes,checksum_sha256,file_path,offsite,error,details',
    )
    .order('requested_at', { ascending: false })
    .limit(Math.min(100, Math.max(1, Math.floor(limit))))
  if (error) throw new AdminDataUnavailableError(error.message)
  return ((data ?? []) as unknown as BackupRunRow[]).map(toBackupRun)
}

export class BackupAlreadyQueuedError extends Error {
  constructor() {
    super('یک بکاپ یا تست ریستور از قبل در صف است.')
    this.name = 'BackupAlreadyQueuedError'
  }
}

/**
 * Queues a job for the host-side script.
 *
 * The web container cannot run `pg_dump` — it has no database password and no host
 * filesystem — so the button only writes a row. The script on the host claims it on its
 * next tick, which keeps the slow, disk-writing part out of the request.
 */
export async function requestBackupRun(
  kind: 'backup' | 'restore_test',
): Promise<BackupRun> {
  const admin = requireClient()
  const { data, error } = await admin
    .from('backup_runs' as never)
    .insert({ kind, status: 'requested' } as never)
    .select(
      'id,kind,status,requested_at,started_at,finished_at,duration_ms,size_bytes,checksum_sha256,file_path,offsite,error,details',
    )
    .single()

  if (error) {
    if (error.code === '23505') throw new BackupAlreadyQueuedError()
    throw new AdminDataUnavailableError(error.message)
  }
  if (!data) throw new AdminDataUnavailableError('ردیف بکاپ ساخته نشد.')
  return toBackupRun(data as unknown as BackupRunRow)
}
