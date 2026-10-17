import type { Database, Json, Tables } from '@/lib/profile/database.types'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { ChessApiError } from '@/lib/chess/http'
import { decryptToken, encryptToken } from './crypto'
import type {
  ImportedGame,
  LinkedAccount,
  LinkedAccountProfile,
  LinkedRating,
  SyncProvider,
  TimeClass,
} from './types'

/**
 * Reading and writing what a sync has brought in.
 *
 * Everything here goes through the service role, the same way the rest of this schema is
 * reached, and nothing is keyed off a browser-supplied identity alone: a caller names an
 * owner and the queries are always narrowed to that owner as well as the provider, so one
 * player cannot read another's history by asking for their row.
 */

/**
 * `Tables<...>` in the generated file resolves to each table's `Update` shape, which is
 * the wrong half for anything that writes. The `Insert` shapes are reached through the
 * schema directly instead.
 */
type LinkInsert = Database['public']['Tables']['account_links']['Insert']
type LinkUpdate = Database['public']['Tables']['account_links']['Update']
type GameInsert = Database['public']['Tables']['imported_games']['Insert']

type LinkRow = Tables<'account_links'>
type GameRow = Tables<'imported_games'>

/** The account categories both platforms publish, in the order a reader scans them. */
export const TIME_CLASSES: TimeClass[] = [
  'bullet',
  'blitz',
  'rapid',
  'classical',
  'correspondence',
  'daily',
]

function admin() {
  const client = getSupabaseAdmin()
  if (!client) {
    throw new ChessApiError(
      503,
      'PERSISTENCE_UNAVAILABLE',
      'ذخیره‌سازی همگام‌سازی در دسترس نیست.'
    )
  }
  return client
}

/** Tells a caller that produced no rows apart from one that failed to look. */
function unwrap<T>(result: { data: T | null; error: { message: string } | null }): T | null {
  if (result.error) {
    throw new ChessApiError(500, 'SYNC_STORE_FAILED', result.error.message)
  }
  return result.data
}

/**
 * The games one import may bring in.
 *
 * A ceiling rather than a default: an import is a single request that reads other
 * people's servers, so an unbounded one is a way to hold a worker open for as long as the
 * platform keeps answering. Both providers are told the number up front rather than being
 * interrupted part way, so a capped run is a shorter history and not a broken one.
 */
export const MAX_IMPORT_GAMES = 500
export const DEFAULT_IMPORT_GAMES = 200

/** Reads a requested count and holds it to the ceiling. */
export function clampImportCount(requested: unknown): number {
  const value = Number(requested)
  if (!Number.isFinite(value)) return DEFAULT_IMPORT_GAMES
  return Math.min(MAX_IMPORT_GAMES, Math.max(1, Math.floor(value)))
}

/* -------------------------------------------------------------------------- */
/* Reading                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The speed categories present on a row, whatever shape they were stored in.
 *
 * Stored as JSON rather than as columns because the two platforms disagree on the set —
 * lichess reports ultra-bullet and lichess studies, chess.com reports none of either —
 * and a table that had to hold both would be mostly empty columns.
 */
function readRatings(raw: Json): Partial<Record<TimeClass, LinkedRating>> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const source = raw as Record<string, unknown>

  const ratings: Partial<Record<TimeClass, LinkedRating>> = {}
  for (const timeClass of TIME_CLASSES) {
    const entry = source[timeClass]
    if (!entry || typeof entry !== 'object') continue
    const value = entry as Record<string, unknown>
    const rating = readNumber(value.rating)
    if (rating === null) continue
    const record = (value.record ?? {}) as Record<string, unknown>
    ratings[timeClass] = {
      rating,
      deviation: readNumber(value.deviation),
      games: readNumber(value.games) ?? 0,
      record: {
        win: readNumber(record.win) ?? 0,
        loss: readNumber(record.loss) ?? 0,
        draw: readNumber(record.draw) ?? 0,
      },
    }
  }
  return ratings
}

/**
 * Reads a number out of stored JSON, or null when it is absent.
 *
 * Not `Number(value)` with a finiteness check: `Number(null)` is 0, so a column that was
 * never filled in would come back as a confident zero — a rating of zero and a game count
 * of zero are both wrong answers to "we do not know this".
 */
function readNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/**
 * The provider-side facts that are not a rating and not a column.
 *
 * Held as one JSON blob rather than as columns because none of them is worth indexing and
 * the set is different on the two platforms — lichess has no game total on the profile
 * endpoint and chess.com has no correspondence ladder. What is kept is what each publishes
 * and the other does not.
 */
function readStats(raw: Json): {
  totalGames: number | null
  lastOnlineAt: string | null
  followCount: number | null
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { totalGames: null, lastOnlineAt: null, followCount: null }
  }
  const source = raw as Record<string, unknown>
  return {
    totalGames: readNumber(source.totalGames),
    lastOnlineAt: typeof source.lastOnlineAt === 'string' ? source.lastOnlineAt : null,
    followCount: readNumber(source.followCount),
  }
}

function toLinkedAccount(row: LinkRow): LinkedAccount {
  const stats = readStats(row.stats)
  const profile: LinkedAccountProfile = {
    username: row.external_username,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    country: row.country,
    title: row.title,
    joinedAt: row.joined_at,
    lastOnlineAt: stats.lastOnlineAt,
    followCount: stats.followCount,
  }

  return {
    id: row.id,
    provider: row.provider as SyncProvider,
    externalUsername: row.external_username,
    verified: row.verified,
    verificationMethod: row.verification_method as LinkedAccount['verificationMethod'],
    profile,
    ratings: readRatings(row.ratings),
    totalGames: stats.totalGames,
    importedGameCount: row.imported_game_count,
    lastSyncedAt: row.last_synced_at,
    lastImportedAt: row.last_imported_at,
    lastSyncError: row.last_sync_error,
  }
}

/** Every profile attached to one of our players, both platforms at once. */
export async function listLinkedAccounts(ownerUsername: string): Promise<LinkedAccount[]> {
  const { data, error } = await admin()
    .from('account_links')
    .select('*')
    .eq('owner_username', ownerUsername)
    .order('provider', { ascending: true })
  const rows = unwrap<LinkRow[]>({ data, error }) ?? []
  return rows.map(toLinkedAccount)
}

/** One profile, by platform. Null when that platform is not linked. */
export async function getLinkedAccount(
  ownerUsername: string,
  provider: SyncProvider
): Promise<LinkedAccount | null> {
  const { data, error } = await admin()
    .from('account_links')
    .select('*')
    .eq('owner_username', ownerUsername)
    .eq('provider', provider)
    .maybeSingle()
  const row = unwrap<LinkRow | null>({ data, error })
  return row ? toLinkedAccount(row) : null
}

/**
 * The row behind a link, with the fields the interface must never see.
 *
 * Separate from `getLinkedAccount` because the access token lives on the row, and a type
 * that carried it would be one refactor away from reaching a response body.
 */
export async function getLinkWithToken(
  ownerUsername: string,
  provider: SyncProvider
): Promise<{ link: LinkedAccount; accessToken: string | null } | null> {
  const { data, error } = await admin()
    .from('account_links')
    .select('*')
    .eq('owner_username', ownerUsername)
    .eq('provider', provider)
    .maybeSingle()
  const row = unwrap<LinkRow | null>({ data, error })
  if (!row) return null
  return { link: toLinkedAccount(row), accessToken: decryptToken(row.token_ciphertext) }
}

/** The filter the game list accepts. All of it optional. */
export interface GameQuery {
  limit: number
  offset: number
  timeClass?: TimeClass | null
  eco?: string | null
  result?: string | null
}

/**
 * Every column a stored game has, which is every column it has.
 *
 * Written out rather than `select('*')` so that a column added to the table later is not
 * handed to the browser until someone decides it should be. There is no `pgn` on this list
 * and no `pgn` on the table.
 */
const GAME_LIST_COLUMNS =
  'external_game_id, provider, played_at, rated, time_class, time_control, result, owner_color, opponent_username, opponent_rating, owner_rating, opening, eco, accuracy, move_count, url'

function toImportedGame(row: Partial<GameRow>): ImportedGame {
  return {
    externalGameId: row.external_game_id ?? '',
    provider: (row.provider ?? 'lichess') as SyncProvider,
    playedAt: row.played_at ?? null,
    rated: row.rated ?? null,
    timeClass: (row.time_class as TimeClass | null) ?? null,
    timeControl: row.time_control ?? null,
    result: (row.result as ImportedGame['result']) ?? 'unknown',
    ownerColor: (row.owner_color as 'white' | 'black' | null) ?? null,
    opponentUsername: row.opponent_username ?? null,
    opponentRating: row.opponent_rating ?? null,
    ownerRating: row.owner_rating ?? null,
    opening: row.opening ?? null,
    eco: row.eco ?? null,
    accuracy: row.accuracy === null || row.accuracy === undefined ? null : Number(row.accuracy),
    moveCount: row.move_count ?? null,
    url: row.url ?? null,
    // Read back as null rather than as a value: a stored game has no moves, and the only
    // way to get them is to ask the provider for the game again.
    pgn: null,
  }
}

/**
 * One link's imported games, newest first, and how many there are in total.
 *
 * The total is asked for separately rather than as a count over the same filtered set,
 * because the list is paginated and a page length is not a history size.
 */
export async function listImportedGames(
  linkId: string,
  query: GameQuery
): Promise<{ games: ImportedGame[]; total: number }> {
  const scoped = admin()
    .from('imported_games')
    .select(GAME_LIST_COLUMNS, { count: 'exact' })
    .eq('link_id', linkId)

  if (query.timeClass) scoped.eq('time_class', query.timeClass)
  if (query.eco) scoped.eq('eco', query.eco)
  if (query.result) scoped.eq('result', query.result)

  const { data, error, count } = await scoped
    .order('played_at', { ascending: false, nullsFirst: false })
    .range(query.offset, query.offset + query.limit - 1)
  const rows = unwrap<Partial<GameRow>[]>({ data, error }) ?? []

  return { games: rows.map(toImportedGame), total: count ?? rows.length }
}

/** The opening breakdown shown beside the list: how often each opening was played. */
export async function listTopOpenings(
  linkId: string,
  limit = 12
): Promise<Array<{ eco: string | null; opening: string | null; count: number }>> {
  const { data, error } = await admin()
    .from('imported_games')
    .select('eco, opening')
    .eq('link_id', linkId)
  const rows = unwrap<Array<{ eco: string | null; opening: string | null }>>({ data, error }) ?? []

  const counts = new Map<string, { eco: string | null; opening: string | null; count: number }>()
  for (const row of rows) {
    const key = row.eco ?? row.opening ?? 'unknown'
    const existing = counts.get(key)
    if (existing) {
      existing.count += 1
      continue
    }
    counts.set(key, { eco: row.eco, opening: row.opening, count: 1 })
  }

  return [...counts.values()].sort((a, b) => b.count - a.count).slice(0, limit)
}

/* -------------------------------------------------------------------------- */
/* Writing                                                                     */
/* -------------------------------------------------------------------------- */

/** Everything a freshly attached profile is described by. */
export interface LinkUpsert {
  provider: SyncProvider
  ownerUsername: string
  ownerKind: 'account' | 'guest'
  externalId: string | null
  externalUsername: string
  profile: LinkedAccountProfile
  ratings: Partial<Record<TimeClass, LinkedRating>>
  totalGames: number | null
  verified: boolean
  verificationMethod: 'oauth' | 'username_only'
  /** Only ever set for a provider that issued one. Stored encrypted. */
  accessToken?: string | null
}

/**
 * Attaches a profile, or refreshes the one already attached.
 *
 * Keyed on (provider, owner) rather than on the provider's username, so re-linking a
 * different profile replaces the old one rather than leaving two rows for one player, and
 * so re-running the same link is a refresh instead of a second copy.
 */
export async function upsertLinkedAccount(input: LinkUpsert): Promise<LinkedAccount> {
  const now = new Date().toISOString()

  const payload: LinkInsert = {
    provider: input.provider,
    owner_username: input.ownerUsername,
    owner_kind: input.ownerKind,
    external_id: input.externalId,
    external_username: input.externalUsername,
    display_name: input.profile.displayName,
    avatar_url: input.profile.avatarUrl,
    country: input.profile.country,
    title: input.profile.title,
    joined_at: input.profile.joinedAt,
    ratings: input.ratings as unknown as Json,
    stats: {
      totalGames: input.totalGames,
      lastOnlineAt: input.profile.lastOnlineAt,
      followCount: input.profile.followCount,
    } as Json,
    verified: input.verified,
    verification_method: input.verificationMethod,
    token_ciphertext: input.accessToken ? encryptToken(input.accessToken) : null,
    token_created_at: input.accessToken ? now : null,
    last_synced_at: now,
    updated_at: now,
  }

  const { data, error } = await admin()
    .from('account_links')
    .upsert(payload, { onConflict: 'provider,owner_username' })
    .select('*')
    .maybeSingle()

  const row = unwrap<LinkRow | null>({ data, error })
  if (!row) {
    throw new ChessApiError(500, 'SYNC_STORE_FAILED', 'ذخیره اتصال ممکن نشد.')
  }
  return toLinkedAccount(row)
}

/** Records a fresh profile read on an existing link, without touching its token. */
export async function refreshLinkedAccount(
  ownerUsername: string,
  provider: SyncProvider,
  patch: {
    externalId?: string | null
    externalUsername?: string
    profile?: Partial<LinkedAccountProfile>
    ratings?: Partial<Record<TimeClass, LinkedRating>>
    totalGames?: number | null
    lastSyncError?: string | null
  }
): Promise<LinkedAccount | null> {
  const existing = await getLinkedAccount(ownerUsername, provider)
  if (!existing) return null

  const merged: LinkedAccountProfile = { ...existing.profile, ...(patch.profile ?? {}) }
  const now = new Date().toISOString()

  // Only the columns the caller actually brought are written. `external_id` in particular
  // is left alone when it is not in the patch, because falling back to the link's own
  // primary key would overwrite the provider's stable id with a uuid and quietly lose the
  // one value that survives a username change.
  const update: LinkUpdate = {
    external_username: patch.externalUsername ?? existing.externalUsername,
    display_name: merged.displayName,
    avatar_url: merged.avatarUrl,
    country: merged.country,
    title: merged.title,
    joined_at: merged.joinedAt,
    ratings: (patch.ratings ?? existing.ratings) as unknown as Json,
    stats: {
      totalGames: patch.totalGames ?? existing.totalGames,
      lastOnlineAt: merged.lastOnlineAt,
      followCount: merged.followCount,
    } as Json,
    last_synced_at: now,
    last_sync_error: patch.lastSyncError ?? null,
    updated_at: now,
  }
  if (patch.externalId !== undefined) {
    update.external_id = patch.externalId
  }

  const { data, error } = await admin()
    .from('account_links')
    .update(update)
    .eq('owner_username', ownerUsername)
    .eq('provider', provider)
    .select('*')
    .maybeSingle()

  const row = unwrap<LinkRow | null>({ data, error })
  return row ? toLinkedAccount(row) : null
}

/** Notes a failed run, so a profile whose sync broke says so instead of going quiet. */
export async function recordLinkFailure(
  ownerUsername: string,
  provider: SyncProvider,
  message: string
): Promise<void> {
  await admin()
    .from('account_links')
    .update({ last_sync_error: message, updated_at: new Date().toISOString() })
    .eq('owner_username', ownerUsername)
    .eq('provider', provider)
}

/** Detaches a profile. Its imported games go with it, by cascade. */
export async function unlinkAccount(ownerUsername: string, provider: SyncProvider): Promise<boolean> {
  const { error } = await admin()
    .from('account_links')
    .delete()
    .eq('owner_username', ownerUsername)
    .eq('provider', provider)
  if (error) {
    throw new ChessApiError(500, 'SYNC_STORE_FAILED', error.message)
  }
  return true
}

/** The games an import is about to write, in the column names the table uses. */

/**
 * Writes a batch of games and says how many rows it wrote.
 *
 * Upserted on (link, external game id) so a second import over the same history updates
 * the rows rather than doubling them. The update list is deliberately empty: a game that
 * has not moved since last time is rewritten identically, and `end_time` never changes
 * for a finished game.
 *
 * Returned in one round trip rather than one per game, because a month of chess.com games
 * is a few thousand requests' worth of latency if asked for individually.
 */
export async function upsertImportedGames(
  linkId: string,
  provider: SyncProvider,
  games: GameInsert[]
): Promise<number> {
  if (games.length === 0) return 0

  const rows: GameInsert[] = games.map((game) => ({ ...game, link_id: linkId, provider }))

  const { error } = await admin()
    .from('imported_games')
    .upsert(rows, { onConflict: 'link_id,external_game_id', ignoreDuplicates: false })
  if (error) {
    throw new ChessApiError(500, 'SYNC_IMPORT_FAILED', error.message)
  }
  return rows.length
}

/** How many games a link already holds, written back onto the link itself. */
export async function recordImportFinished(
  ownerUsername: string,
  provider: SyncProvider,
  importedGameCount: number
): Promise<void> {
  await admin()
    .from('account_links')
    .update({
      imported_game_count: importedGameCount,
      last_imported_at: new Date().toISOString(),
      last_synced_at: new Date().toISOString(),
      last_sync_error: null,
      updated_at: new Date().toISOString(),
    })
    .eq('owner_username', ownerUsername)
    .eq('provider', provider)
}

/** The id of a link, for the queries that take one. Null when the platform is not linked. */
export async function findLinkId(ownerUsername: string, provider: SyncProvider): Promise<string | null> {
  const { data, error } = await admin()
    .from('account_links')
    .select('id')
    .eq('owner_username', ownerUsername)
    .eq('provider', provider)
    .maybeSingle()
  if (error) {
    throw new ChessApiError(500, 'SYNC_STORE_FAILED', error.message)
  }
  return (data as { id: string } | null)?.id ?? null
}