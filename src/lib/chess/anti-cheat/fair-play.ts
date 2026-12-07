import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'

/**
 * The fair-play record: browser claims, their server check, and play bans.
 *
 * Nothing here decides that somebody cheated. A browser submission is a claim
 * stored beside the server's own measurement, and a ban is an administrator's
 * decision after reading the disagreement. The only automatic step is marking a
 * claim as checked once the server's engine has measured the same game.
 */

function admin() {
  const client = getSupabaseAdmin()
  if (!client) throw new Error('Supabase is not configured on this server.')
  return client
}

export interface ActivePlayBan {
  until: Date
  reason: string
}

/** The running ban for one identity, read on every room action. */
export async function readActivePlayBan(playerKey: string): Promise<ActivePlayBan | null> {
  const { data, error } = await (admin().rpc as unknown as (
    fn: 'prune_abandoned_rooms',
    args: Record<string, unknown>,
  ) => Promise<{
    data: Array<Record<string, unknown>> | null
    error: { message: string } | null
  }>)('active_play_ban' as 'prune_abandoned_rooms', { p_player_key: playerKey })
  if (error) throw new Error(error.message)
  const row = (data ?? [])[0]
  if (!row || typeof row.banned_until !== 'string') return null
  return { until: new Date(row.banned_until), reason: String(row.reason ?? '') }
}

export interface PlayBanRow {
  id: number
  playerKey: string
  bannedUntil: string
  reason: string
  createdAt: string
  liftedAt: string | null
  liftedReason: string | null
}

const BAN_COLUMNS = 'id, player_key, banned_until, reason, created_at, lifted_at, lifted_reason'

function toBanRow(row: Record<string, unknown>): PlayBanRow {
  return {
    id: Number(row.id),
    playerKey: String(row.player_key ?? ''),
    bannedUntil: String(row.banned_until ?? ''),
    reason: String(row.reason ?? ''),
    createdAt: String(row.created_at ?? ''),
    liftedAt: typeof row.lifted_at === 'string' ? row.lifted_at : null,
    liftedReason: typeof row.lifted_reason === 'string' ? row.lifted_reason : null,
  }
}

export async function listPlayBans(limit = 50): Promise<PlayBanRow[]> {
  const { data, error } = await admin()
    .from('online_play_bans' as never)
    .select(BAN_COLUMNS)
    .order('created_at', { ascending: false })
    .limit(Math.min(200, Math.max(1, Math.round(limit))))
  if (error) throw new Error(error.message)
  return ((data ?? []) as unknown as Array<Record<string, unknown>>).map(toBanRow)
}

/**
 * Issues a ban. Six months unless the caller says otherwise.
 *
 * The months are calendar months: a ban from the seventh of December ends on the
 * seventh of June, not on a day shifted by the lengths of the months between.
 */
export async function issuePlayBan(input: {
  playerKey: string
  months?: number
  reason: string
}): Promise<PlayBanRow> {
  const months = Math.min(120, Math.max(1, Math.round(input.months ?? 6)))
  const until = new Date()
  until.setMonth(until.getMonth() + months)
  const { data, error } = await admin()
    .from('online_play_bans' as never)
    .insert({
      player_key: input.playerKey,
      banned_until: until.toISOString(),
      reason: input.reason,
    } as never)
    .select(BAN_COLUMNS)
    .single()
  if (error) throw new Error(error.message)
  return toBanRow(data as unknown as Record<string, unknown>)
}

export async function liftPlayBan(id: number, reason: string): Promise<void> {
  const { error } = await admin()
    .from('online_play_bans' as never)
    .update({ lifted_at: new Date().toISOString(), lifted_reason: reason } as never)
    .eq('id', id)
  if (error) throw new Error(error.message)
}

export async function readActivePlayBanRow(playerKey: string): Promise<PlayBanRow | null> {
  const { data, error } = await admin()
    .from('online_play_bans' as never)
    .select(BAN_COLUMNS)
    .eq('player_key', playerKey)
    .is('lifted_at', null)
    .gt('banned_until', new Date().toISOString())
    .order('banned_until', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data ? toBanRow(data as unknown as Record<string, unknown>) : null
}

export interface MultiAccountAlertRow {
  id: number
  kind: 'browser' | 'network'
  fingerprint: string
  playerKeys: string[]
  usernames: string[]
  distinctPlayers: number
  firstSeenAt: string
  lastSeenAt: string
  status: string
  reviewReason: string | null
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
}

function toAlertRow(row: Record<string, unknown>): MultiAccountAlertRow {
  return {
    id: Number(row.id),
    kind: row.kind === 'network' ? 'network' : 'browser',
    fingerprint: String(row.fingerprint ?? ''),
    playerKeys: stringArray(row.player_keys),
    usernames: stringArray(row.usernames),
    distinctPlayers: Number(row.distinct_players ?? 0),
    firstSeenAt: String(row.first_seen_at ?? ''),
    lastSeenAt: String(row.last_seen_at ?? ''),
    status: String(row.status ?? 'open'),
    reviewReason: typeof row.review_reason === 'string' ? row.review_reason : null,
  }
}

const ALERT_COLUMNS =
  'id, kind, fingerprint, player_keys, usernames, distinct_players, first_seen_at, last_seen_at, status, review_reason'

export async function listMultiAccountAlerts(limit = 50): Promise<MultiAccountAlertRow[]> {
  const { data, error } = await admin()
    .from('multi_account_alerts' as never)
    .select(ALERT_COLUMNS)
    .eq('status', 'open')
    .order('updated_at', { ascending: false })
    .limit(Math.min(200, Math.max(1, Math.round(limit))))
  if (error) throw new Error(error.message)
  return ((data ?? []) as unknown as Array<Record<string, unknown>>).map(toAlertRow)
}

export async function reviewMultiAccountAlert(
  id: number,
  status: 'confirmed' | 'dismissed',
  reason: string,
): Promise<void> {
  const { error } = await admin()
    .from('multi_account_alerts' as never)
    .update({
      status,
      reviewed_at: new Date().toISOString(),
      reviewed_by: 'admin',
      review_reason: reason.trim() || null,
    } as never)
    .eq('id', id)
  if (error) throw new Error(error.message)
}

export interface PlayBanAppealRow {
  id: number
  banId: number | null
  playerKey: string
  username: string | null
  message: string
  contact: string | null
  status: string
  createdAt: string
  decidedAt: string | null
  decidedBy: string | null
  decisionReason: string | null
}

const APPEAL_COLUMNS =
  'id, ban_id, player_key, username, message, contact, status, created_at, decided_at, decided_by, decision_reason'

function toAppealRow(row: Record<string, unknown>): PlayBanAppealRow {
  return {
    id: Number(row.id),
    banId: row.ban_id === null || row.ban_id === undefined ? null : Number(row.ban_id),
    playerKey: String(row.player_key ?? ''),
    username: typeof row.username === 'string' ? row.username : null,
    message: String(row.message ?? ''),
    contact: typeof row.contact === 'string' ? row.contact : null,
    status: String(row.status ?? 'open'),
    createdAt: String(row.created_at ?? ''),
    decidedAt: typeof row.decided_at === 'string' ? row.decided_at : null,
    decidedBy: typeof row.decided_by === 'string' ? row.decided_by : null,
    decisionReason: typeof row.decision_reason === 'string' ? row.decision_reason : null,
  }
}

export async function listPlayBanAppeals(limit = 50): Promise<PlayBanAppealRow[]> {
  const { data, error } = await admin()
    .from('play_ban_appeals' as never)
    .select(APPEAL_COLUMNS)
    .eq('status', 'open')
    .order('created_at', { ascending: true })
    .limit(Math.min(200, Math.max(1, Math.round(limit))))
  if (error) throw new Error(error.message)
  return ((data ?? []) as unknown as Array<Record<string, unknown>>).map(toAppealRow)
}

export async function listPlayerAppeals(
  playerKey: string,
  limit = 10,
): Promise<PlayBanAppealRow[]> {
  const { data, error } = await admin()
    .from('play_ban_appeals' as never)
    .select(APPEAL_COLUMNS)
    .eq('player_key', playerKey)
    .order('created_at', { ascending: false })
    .limit(Math.min(50, Math.max(1, Math.round(limit))))
  if (error) throw new Error(error.message)
  return ((data ?? []) as unknown as Array<Record<string, unknown>>).map(toAppealRow)
}

export async function createPlayBanAppeal(input: {
  banId: number | null
  playerKey: string
  username: string | null
  message: string
  contact: string | null
}): Promise<PlayBanAppealRow> {
  const { data, error } = await admin()
    .from('play_ban_appeals' as never)
    .insert({
      ban_id: input.banId,
      player_key: input.playerKey,
      username: input.username,
      message: input.message,
      contact: input.contact,
    } as never)
    .select(APPEAL_COLUMNS)
    .single()
  if (error) throw error
  return toAppealRow(data as unknown as Record<string, unknown>)
}

export async function decidePlayBanAppeal(
  id: number,
  decision: 'approved' | 'rejected',
  reason: string,
): Promise<void> {
  const client = admin()
  const { error } = await (
    client.rpc as unknown as (
      fn: 'prune_abandoned_rooms',
      args: Record<string, unknown>,
    ) => Promise<{ error: { message: string } | null }>
  )('decide_play_ban_appeal' as 'prune_abandoned_rooms', {
    p_id: id,
    p_decision: decision,
    p_reason: reason,
    p_by: 'admin',
  })
  if (error) throw new Error(error.message)
}

export interface ClientSideClaim {
  meanCpLoss: number | null
  p25Elo: number | null
  thinkCv: number | null
}

export interface ClientAnalysisClaim {
  roomId: string
  playerKey: string
  engine: string
  depth: number | null
  moveCount: number | null
  white: ClientSideClaim
  black: ClientSideClaim
  detail: Record<string, unknown> | null
}

/**
 * Stores a browser claim, one per room and player.
 *
 * A repeated submission replaces the earlier one: the browser retries and may
 * improve, and keeping every attempt would only make the checked row ambiguous.
 * The agreement columns are reset because the new claim has not been checked.
 */
export async function recordClientAnalysis(claim: ClientAnalysisClaim): Promise<void> {
  const { error } = await admin()
    .from('client_analysis_submissions' as never)
    .upsert(
      {
        room_id: claim.roomId,
        player_key: claim.playerKey,
        engine: claim.engine,
        depth: claim.depth,
        move_count: claim.moveCount,
        white_mean_cp_loss: claim.white.meanCpLoss,
        black_mean_cp_loss: claim.black.meanCpLoss,
        white_p25_elo: claim.white.p25Elo,
        black_p25_elo: claim.black.p25Elo,
        white_think_cv: claim.white.thinkCv,
        black_think_cv: claim.black.thinkCv,
        detail: claim.detail,
        submitted_at: new Date().toISOString(),
        server_verdict: null,
        server_white_mean_cp_loss: null,
        server_black_mean_cp_loss: null,
        server_white_deviation: null,
        server_black_deviation: null,
        agreement: null,
        checked_at: null,
      } as never,
      { onConflict: 'room_id,player_key' },
    )
  if (error) throw new Error(error.message)
}

export interface ClientAnalysisRow {
  id: number
  roomId: string
  playerKey: string
  submittedAt: string
  engine: string
  depth: number | null
  moveCount: number | null
  whiteMeanCpLoss: number | null
  blackMeanCpLoss: number | null
  whiteP25Elo: number | null
  blackP25Elo: number | null
  serverVerdict: string | null
  serverWhiteMeanCpLoss: number | null
  serverBlackMeanCpLoss: number | null
  agreement: string | null
  checkedAt: string | null
}

const CLIENT_COLUMNS =
  'id, room_id, player_key, submitted_at, engine, depth, move_count, white_mean_cp_loss, black_mean_cp_loss, white_p25_elo, black_p25_elo, server_verdict, server_white_mean_cp_loss, server_black_mean_cp_loss, agreement, checked_at'

function toClientRow(row: Record<string, unknown>): ClientAnalysisRow {
  const number = (value: unknown): number | null =>
    typeof value === 'number' ? value : value === null ? null : Number(value)
  return {
    id: Number(row.id),
    roomId: String(row.room_id ?? ''),
    playerKey: String(row.player_key ?? ''),
    submittedAt: String(row.submitted_at ?? ''),
    engine: String(row.engine ?? ''),
    depth: number(row.depth),
    moveCount: number(row.move_count),
    whiteMeanCpLoss: number(row.white_mean_cp_loss),
    blackMeanCpLoss: number(row.black_mean_cp_loss),
    whiteP25Elo: number(row.white_p25_elo),
    blackP25Elo: number(row.black_p25_elo),
    serverVerdict: typeof row.server_verdict === 'string' ? row.server_verdict : null,
    serverWhiteMeanCpLoss: number(row.server_white_mean_cp_loss),
    serverBlackMeanCpLoss: number(row.server_black_mean_cp_loss),
    agreement: typeof row.agreement === 'string' ? row.agreement : null,
    checkedAt: typeof row.checked_at === 'string' ? row.checked_at : null,
  }
}

export async function listClientAnalyses(limit = 50): Promise<ClientAnalysisRow[]> {
  const { data, error } = await admin()
    .from('client_analysis_submissions' as never)
    .select(CLIENT_COLUMNS)
    .order('submitted_at', { ascending: false })
    .limit(Math.min(200, Math.max(1, Math.round(limit))))
  if (error) throw new Error(error.message)
  return ((data ?? []) as unknown as Array<Record<string, unknown>>).map(toClientRow)
}

/**
 * Centipawn tolerance between the browser's mean loss and the server's.
 *
 * The two are not identical measurements: the review scores the opening while
 * the anti-cheat pass skips it, and the review depth follows the reader's plan
 * while the detector uses its own. Fifteen centipawns, or a third of the number
 * when that is larger, absorbs those differences and still catches the case that
 * matters: a claim that is materially *worse* than the play actually was.
 */
const CLAIM_TOLERANCE_CP = 15
const CLAIM_TOLERANCE_RATIO = 1 / 3

function disagreement(
  claimed: number | null,
  actual: number | null,
): 'none' | 'hiding' | 'overclaim' {
  if (claimed === null || actual === null) return 'none'
  const tolerance = Math.max(CLAIM_TOLERANCE_CP, Math.abs(actual) * CLAIM_TOLERANCE_RATIO)
  if (claimed - actual > tolerance) return 'hiding'
  if (actual - claimed > tolerance) return 'overclaim'
  return 'none'
}

/**
 * Marks every unchecked claim for one game against the server's own result.
 *
 * The comparison is deliberately one-sided about what counts as a disagreement:
 *
 *  - a claim that describes worse play than the server measured ('mismatch') is
 *    the case worth acting on: the browser's answer says the player played
 *    poorly while the server's engine says otherwise
 *  - a claim that describes better play than measured ('overclaim') is recorded
 *    but is not evidence of cheating; a different engine build or depth is the
 *    ordinary explanation
 *  - a different move count is always a mismatch: the claim is about a game the
 *    server did not see
 *
 * Nothing is banned here. The rows are evidence for a person.
 */
export async function compareClientAnalyses(
  roomId: string,
  server: {
    verdict: 'clean' | 'watch' | 'flagged'
    moveCount: number
    white: { meanCpLoss: number | null; deviation: number | null }
    black: { meanCpLoss: number | null; deviation: number | null }
  },
): Promise<void> {
  const { data, error } = await admin()
    .from('client_analysis_submissions' as never)
    .select('id, move_count, white_mean_cp_loss, black_mean_cp_loss')
    .eq('room_id', roomId)
    .is('agreement', null)
  if (error) throw new Error(error.message)

  const rows = (data ?? []) as unknown as Array<{
    id: number
    move_count: number | null
    white_mean_cp_loss: number | null
    black_mean_cp_loss: number | null
  }>
  for (const row of rows) {
    const countMismatch =
      row.move_count !== null && Number(row.move_count) !== server.moveCount
    const sides = [
      disagreement(
        row.white_mean_cp_loss === null ? null : Number(row.white_mean_cp_loss),
        server.white.meanCpLoss,
      ),
      disagreement(
        row.black_mean_cp_loss === null ? null : Number(row.black_mean_cp_loss),
        server.black.meanCpLoss,
      ),
    ]
    const agreement = countMismatch || sides.includes('hiding')
      ? 'mismatch'
      : sides.includes('overclaim')
        ? 'overclaim'
        : 'match'
    const { error: updateError } = await admin()
      .from('client_analysis_submissions' as never)
      .update({
        server_verdict: server.verdict,
        server_white_mean_cp_loss: server.white.meanCpLoss,
        server_black_mean_cp_loss: server.black.meanCpLoss,
        server_white_deviation: server.white.deviation,
        server_black_deviation: server.black.deviation,
        agreement,
        checked_at: new Date().toISOString(),
      } as never)
      .eq('id', row.id)
    if (updateError) throw new Error(updateError.message)
  }
}
