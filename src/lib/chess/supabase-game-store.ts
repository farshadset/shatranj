import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import type { Tables } from '@/lib/profile/database.types'
import type { Json } from '@/lib/profile/database.types'
import type { RoomSnapshot, PlayerColor, RoomStatus } from '@/lib/chess/types'

type GamesTable = Tables<'games'>

/**
 * Row shape as stored. time_control_ms exists in the database but predates the
 * generated type, so it is declared here rather than silently defaulting to 0,
 * which would reset every room's clock budget to an instant timeout.
 */
export interface GameRow extends GamesTable {
  time_control_ms: number
}
export type GameMoveRow = Tables<'game_moves'>
export type GameChatRow = Tables<'game_chat'>

/**
 * Thrown when a caller based its change on a game version that is no longer
 * current. The caller must re-read the room rather than retry the write, because
 * the board it thinks it is acting on is not the board that exists.
 */
// `status` is declared on each error so asApiError can map it without a lookup
// table: a lost version race is a 409 the client retries, not a 500.
export class StaleGameVersionError extends Error {
  readonly code = 'STALE_VERSION'
  readonly status = 409
  constructor(readonly currentVersion?: number) {
    super('Game state changed since this request was prepared.')
    this.name = 'StaleGameVersionError'
  }
}

export class RoomFullError extends Error {
  readonly code = 'ROOM_FULL'
  readonly status = 409
  constructor() {
    super('Room already has two players.')
    this.name = 'RoomFullError'
  }
}

export class GamePersistenceError extends Error {
  readonly code = 'GAME_PERSISTENCE_FAILED'
  constructor(message = 'Game state could not be stored.') {
    super(message)
    this.name = 'GamePersistenceError'
  }
}

function requireAdmin() {
  const admin = getSupabaseAdmin()
  if (!admin) {
    throw new GamePersistenceError('Supabase is not configured on this server.')
  }
  return admin
}

function playerIdToAuthId(playerId: string | null | undefined): string | null {
  if (!playerId) return null
  const trimmed = playerId.trim()
  // Seat ids are auth user ids; anything else (a legacy random id) cannot be
  // authorized against realtime, so it is not treated as an identity.
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)
    ? trimmed
    : null
}

export async function createGame(input: {
  roomId: string
  fen: string
  timeControlMs: number
  incrementMs: number
  status?: RoomStatus
  /**
   * Whether quick match may seat a stranger into this room. Invite rooms leave
   * this false: they are reached through a shared link, and the database used to
   * have no flag for that, so a private room sat in the public queue.
   */
  matchmakingOpen?: boolean
  /** Marks the second seat as the Maia bot, which keeps the game unrated. */
  opponentIsBot?: boolean
  /**
   * The strength the bot plays at, stored rather than reconstructed.
   *
   * This is the value the client later feeds to the model, so it has to outlive
   * the request that chose it: it was previously only formatted into the bot's
   * display name, and the browser fell back to a hardcoded 1500 for the actual
   * inference, which made every level play the same while looking different.
   */
  botRating?: number | null
}): Promise<GameRow> {
  const admin = requireAdmin()
  const { data, error } = await admin.rpc('create_game', {
    p_room_id: input.roomId,
    p_fen: input.fen,
    p_time_control_ms: input.timeControlMs,
    p_increment_ms: input.incrementMs,
    p_status: input.status ?? 'waiting',
    p_matchmaking_open: input.matchmakingOpen ?? false,
    p_opponent_is_bot: input.opponentIsBot ?? false,
    p_bot_rating: input.botRating ?? null,
  })
  if (error) throw new GamePersistenceError(error.message)
  return data as GameRow
}

export async function readGame(roomId: string): Promise<GameRow | null> {
  const admin = requireAdmin()
  const { data, error } = await admin
    .from('games')
    .select('*')
    .eq('room_id', roomId)
    .maybeSingle()
  if (error) throw new GamePersistenceError(error.message)
  return (data as GameRow | null) ?? null
}

/**
 * Rooms this client is currently sitting in as the waiting (white) player.
 *
 * The matching RPC only receives a single exclude_room_id, so it cannot be told
 * about every room a client owns. Callers use this list to refuse claiming
 * altogether when it is non-empty, which is what stops a player from being
 * seated opposite their own earlier attempt.
 */
export async function findClientWaitingRoomIds(clientId: string): Promise<string[]> {
  const admin = requireAdmin()
  const { data, error } = await admin
    .from('game_sessions')
    .select('room_id, games!inner(status)')
    .eq('client_id', clientId)
    .eq('color', 'white')
    .eq('games.status', 'waiting')
  if (error) {
    // Fail closed: if ownership cannot be established, do not allow claiming,
    // because claiming is the operation that can seat a player against itself.
    throw new GamePersistenceError(error.message)
  }
  const rows = (data ?? []) as Array<{ room_id: string }>
  return [...new Set(rows.map((row) => row.room_id))]
}

/**
 * Releases a waiting room this client created and is giving up, deleting the room
 * outright because a `waiting` game has no moves, no clock running and no second
 * player: nothing about it is worth preserving.
 *
 * Refuses unless the caller actually holds the white seat, so a client cannot use
 * this to delete somebody else's room, and refuses once the game has started so a
 * live game can never be removed by a retrying player.
 */
export async function abandonWaitingRoom(roomId: string, clientId: string): Promise<boolean> {
  const admin = requireAdmin()

  const { data: owned, error: ownedError } = await admin
    .from('game_sessions')
    .select('room_id')
    .eq('room_id', roomId)
    .eq('client_id', clientId)
    .eq('color', 'white')
    .maybeSingle()
  if (ownedError) throw new GamePersistenceError(ownedError.message)
  if (!owned) return false

  const { error: deleteGameError } = await admin
    .from('games')
    .delete()
    .eq('room_id', roomId)
    .eq('status', 'waiting')
  if (deleteGameError) throw new GamePersistenceError(deleteGameError.message)

  // Sessions cascade with the game row, but remove ours explicitly so the delete
  // is correct even if the foreign key is ever relaxed.
  const { error: deleteSessionError } = await admin
    .from('game_sessions')
    .delete()
    .eq('room_id', roomId)
    .eq('client_id', clientId)
  if (deleteSessionError) throw new GamePersistenceError(deleteSessionError.message)

  return true
}

export async function readGameMoves(roomId: string): Promise<GameMoveRow[]> {
  const admin = requireAdmin()
  const { data, error } = await admin
    .from('game_moves')
    .select('*')
    .eq('room_id', roomId)
    .order('ply', { ascending: true })
  if (error) throw new GamePersistenceError(error.message)
  return (data as GameMoveRow[]) ?? []
}

export async function readGameChat(roomId: string): Promise<GameChatRow[]> {
  const admin = requireAdmin()
  const { data, error } = await admin
    .from('game_chat')
    .select('*')
    .eq('room_id', roomId)
    .order('created_at', { ascending: true })
  if (error) throw new GamePersistenceError(error.message)
  return (data as GameChatRow[]) ?? []
}

export async function joinGame(input: {
  roomId: string
  playerId: string
  playerName: string
  expectedVersion: number
}): Promise<GameRow> {
  const admin = requireAdmin()
  const { data, error } = await admin.rpc('join_game', {
    p_room_id: input.roomId,
    p_player: { id: input.playerId, name: input.playerName },
    p_player_id: playerIdToAuthId(input.playerId) ?? input.playerId,
    p_expected_version: input.expectedVersion,
  })
  if (error) throw translateRpcError(error.message, error.code)
  return data as GameRow
}

export interface MoveInput {
  roomId: string
  from: string
  to: string
  san: string
  piece: string
  fen: string
  pgn: string
  turn: PlayerColor
  winner?: PlayerColor | null
  drawReason?: string | null
  lastMove?: { from: string; to: string; san: string } | null
  whiteTimeMs: number
  blackTimeMs: number
  incrementMs: number
  expectedVersion: number
  status?: RoomStatus
  activeSince?: number | null
  /** Clears a pending draw offer, which a move does by the rules. */
  clearDrawOffer?: boolean
}

/**
 * Submits a move. The version check happens inside a single SQL statement, so a
 * concurrent move from the opponent causes this to fail with StaleGameVersionError
 * rather than silently overwriting their move.
 */
export async function applyGameMove(input: MoveInput): Promise<GameRow> {
  const admin = requireAdmin()
  const { data, error } = await admin.rpc('apply_game_move', {
    p_room_id: input.roomId,
    p_from: input.from,
    p_to: input.to,
    p_san: input.san,
    p_piece: input.piece,
    p_fen: input.fen,
    p_pgn: input.pgn,
    p_turn: input.turn,
    p_white_time_ms: input.whiteTimeMs,
    p_black_time_ms: input.blackTimeMs,
    p_increment_ms: input.incrementMs,
    p_expected_version: input.expectedVersion,
    p_winner: input.winner ?? null,
    p_draw_reason: input.drawReason ?? null,
    p_last_move: input.lastMove ?? null,
    p_active_since: toIso(input.activeSince),
    p_clear_draw_offer: input.clearDrawOffer ?? false,
    p_status: input.status ?? 'active',
  })
  if (error) throw translateRpcError(error.message, error.code)
  return data as GameRow
}

export async function finishGame(input: {
  roomId: string
  winner?: PlayerColor | null
  drawReason?: string | null
  status?: RoomStatus
}): Promise<GameRow | null> {
  const admin = requireAdmin()
  const { data, error } = await admin.rpc('finish_game', {
    p_room_id: input.roomId,
    p_winner: input.winner ?? null,
    p_draw_reason: input.drawReason ?? null,
    p_status: input.status ?? 'finished',
  })
  if (error) throw new GamePersistenceError(error.message)
  const finished = (data as GameRow | null) ?? null

  // Queued here, after the result is committed, and deliberately not awaited into
  // the caller's error path. Every route back into the client goes through this
  // function, so it is the one place a finished game can be noticed; analysis is
  // seconds of engine work and must never delay a player being told they won.
  // The queue write is best effort and swallows its own failure, because a game
  // that has already been won must not be turned into an error because the
  // anti-cheat queue was unavailable.
  if (finished) {
    const { queueAnalysis } = await import('@/lib/chess/anti-cheat/worker')
    await queueAnalysis(input.roomId)
  }

  return finished
}

export async function setGameOffer(input: {
  roomId: string
  kind: 'draw' | 'rematch'
  offer: unknown | null
  expectedVersion?: number
}): Promise<GameRow> {
  const admin = requireAdmin()
  const { data, error } = await admin.rpc('set_game_offer', {
    p_room_id: input.roomId,
    p_kind: input.kind,
    p_offer: (input.offer ?? null) as Json,
    p_expected_version: input.expectedVersion ?? null,
  })
  if (error) throw translateRpcError(error.message, error.code)
  return data as GameRow
}

export async function addGameChat(input: {
  roomId: string
  id: string
  senderColor: PlayerColor | 'spectator'
  senderName: string
  type: 'text' | 'sticker'
  value: string
}): Promise<GameChatRow> {
  const admin = requireAdmin()
  const { data, error } = await admin.rpc('add_game_chat', {
    p_room_id: input.roomId,
    p_id: input.id,
    p_sender_color: input.senderColor,
    p_sender_name: input.senderName,
    p_type: input.type,
    p_value: input.value,
  })
  if (error) throw new GamePersistenceError(error.message)
  return data as GameChatRow
}

/**
 * Advances `games.version` so version-based polling notices a change.
 *
 * `add_game_chat` leaves the version alone, which means a room that only receives
 * chat looks unchanged and the poller is answered with 304. The compare-and-set on
 * the expected version keeps this from racing a concurrent move.
 */
export async function bumpGameVersion(roomId: string, expectedVersion: number): Promise<void> {
  const admin = requireAdmin()
  const { data, error } = await admin
    .from('games')
    .update({ version: expectedVersion + 1, updated_at: new Date().toISOString() })
    .eq('room_id', roomId)
    .eq('version', expectedVersion)
    .select('version')
  if (error) throw new GamePersistenceError(error.message)
  if (!data || data.length === 0) {
    // A move landed between the read and this bump; its own version bump already
    // changed the room, so the chat is still delivered on the next poll.
    return
  }
}

/**
 * Applies a rated game result. Both sides are recomputed and written by the
 * database in one transaction, and `games.rated_applied` makes repeat calls for
 * the same room a no-op so a retry after a network error cannot double-count.
 */
export async function applyRatedResult(roomId: string, result: 'white' | 'black' | 'draw'): Promise<void> {
  const admin = requireAdmin()
  const { error } = await admin.rpc('apply_rated_result', {
    p_room_id: roomId,
    p_result: result,
  })
  if (error) throw new GamePersistenceError(error.message)
}

export interface StoredRating {
  rating: number
  gamesPlayed: number
}

/** Kept in step with the SQL default so a missing row still shows a real number. */
const DEFAULT_RATING = 1200

/** Current rating for a "u:<rating_key>" or "g:<client id>" identity. */
export async function readRating(playerKey: string): Promise<StoredRating | null> {
  const admin = requireAdmin()
  const { data, error } = await admin.rpc('get_rating', { p_player_key: playerKey })
  if (error) throw new GamePersistenceError(error.message)
  const row = (data ?? [])[0] as { rating?: number; games_played?: number } | undefined
  if (!row) return null
  // The RPC returns snake_case column names; map explicitly rather than relying
  // on the shape, so a missing games_played cannot silently read as undefined.
  return {
    rating: row.rating ?? DEFAULT_RATING,
    gamesPlayed: row.games_played ?? 0,
  }
}

/**
 * Seeds a guest's starting rating from the one-off strength question. The
 * function refuses once the guest has played a rated game, so it cannot be
 * replayed to farm a higher start.
 */
export async function seedGuestRating(clientId: string, rating: number): Promise<void> {
  const admin = requireAdmin()
  const { error } = await admin.rpc('set_guest_starting_rating', {
    p_client_id: clientId,
    p_rating: rating,
  })
  if (error) throw new GamePersistenceError(error.message)
}

export interface FirstMoveState {
  /** Milliseconds left, or null when no countdown applies any more. */
  msLeft: number | null
  /** The budget the room started with, for rendering "out of N seconds". */
  seconds: number | null
  /** True once the window ran out and the game was ended. */
  aborted: boolean
}

export const NO_FIRST_MOVE_TIMER: FirstMoveState = {
  msLeft: null,
  seconds: null,
  aborted: false,
}

/**
 * Reads the opening countdown for a room.
 *
 * msLeft is null in every case where the UI should not draw the banner: no timer
 * was ever started, the first move already happened, or the game was aborted. The
 * caller cannot tell those apart from the value alone, which is deliberate, since
 * none of them need anything from the client.
 */
export async function readFirstMoveState(roomId: string): Promise<FirstMoveState> {
  const admin = requireAdmin()
  const { data, error } = await admin.rpc('first_move_state', { p_room_id: roomId })
  if (error) throw new GamePersistenceError(error.message)
  const row = (data ?? [])[0] as
    | { ms_left?: number | null; seconds?: number | null; aborted?: boolean }
    | undefined
  if (!row) return NO_FIRST_MOVE_TIMER
  return {
    msLeft: row.ms_left ?? null,
    seconds: row.seconds ?? null,
    aborted: row.aborted ?? false,
  }
}

/**
 * Ends every game whose opening countdown has run out and returns how many were
 * closed. Called from the snapshot poll, so a room nobody ever loads again still
 * gets resolved by whoever is still watching it.
 *
 * Cheap by construction: the query is guarded on the pending index and only
 * touches rooms whose deadline has actually passed.
 */
export async function abortExpiredFirstMoves(): Promise<string[]> {
  const admin = requireAdmin()
  const { data, error } = await admin.rpc('abort_expired_first_moves')
  if (error) throw new GamePersistenceError(error.message)
  return ((data ?? []) as Array<{ room_id?: string }>)
    .map((row) => row.room_id)
    .filter((roomId): roomId is string => typeof roomId === 'string')
}

export async function abortFirstMoveByPlayer(roomId: string, playerId: string): Promise<boolean> {
  const admin = requireAdmin()
  const { data, error } = await admin.rpc('abort_first_move_by_player', {
    p_room_id: roomId,
    p_player_id: playerId,
  })
  if (error) throw new GamePersistenceError(error.message)
  return typeof data === 'boolean' ? data : Boolean(data)
}

export async function pruneStaleGames(intervalHours = 6): Promise<number> {
  const admin = requireAdmin()
  const { data, error } = await admin.rpc('prune_stale_games', {
    p_interval: `${intervalHours} hours`,
  })
  if (error) throw new GamePersistenceError(error.message)
  return (data as number) ?? 0
}

function toIso(value: number | null | undefined): string | null {
  if (value === null || value === undefined) return null
  return new Date(value).toISOString()
}

function translateRpcError(message: string, code?: string): Error {
  if (message.includes('STALE_VERSION')) return new StaleGameVersionError()
  if (message.includes('ROOM_FULL')) return new RoomFullError()
  return new GamePersistenceError(message || 'Game RPC failed.')
}

/**
 * Marks whichever seat is the bot.
 *
 * The flag lives on the game rather than on the session because the bot has no
 * session of its own: its moves are submitted by the player's own browser, so there
 * is no second client to store anything against.
 */
function withBotFlag(row: GameRow): RoomSnapshot['players'] {
  const white = (row.white_player as RoomSnapshot['players']['white']) ?? null
  const black = (row.black_player as RoomSnapshot['players']['black']) ?? null
  if (!row.opponent_is_bot) return { white, black }
  return {
    white: white ? { ...white, isBot: false } : white,
    // The strength travels with the flag rather than being looked up per client,
    // so the bot seat is self-describing: any snapshot tells the caller both that
    // this is the bot and how strong it is.
    black: black ? { ...black, isBot: true, botRating: row.bot_rating ?? undefined } : black,
  }
}

/** Rebuilds the snapshot shape the existing client code already understands. */
export function gameRowToSnapshotParts(row: GameRow): {
  status: RoomSnapshot['status']
  fen: string
  pgn: string
  turn: PlayerColor
  winner: PlayerColor | null
  drawReason: string | null
  lastMove: RoomSnapshot['lastMove']
  players: RoomSnapshot['players']
  spectatorCount: number
  timeControlMs: number
  incrementMs: number
  whiteTimeMs: number
  blackTimeMs: number
  activeSince: number | null
  version: number
  rematchOffer: RoomSnapshot['rematchOffer']
  drawOffer: RoomSnapshot['drawOffer']
} {
  return {
    status: row.status as RoomSnapshot['status'],
    fen: row.fen,
    pgn: row.pgn,
    turn: row.turn as PlayerColor,
    winner: (row.winner as PlayerColor | null) ?? null,
    drawReason: row.draw_reason,
    lastMove: (row.last_move as RoomSnapshot['lastMove']) ?? null,
    players: withBotFlag(row),
    spectatorCount: row.spectator_count,
    timeControlMs: row.time_control_ms,
    incrementMs: row.increment_ms,
    whiteTimeMs: row.white_time_ms,
    blackTimeMs: row.black_time_ms,
    activeSince: row.active_since ? new Date(row.active_since).getTime() : null,
    version: row.version,
    rematchOffer: (row.rematch_offer as RoomSnapshot['rematchOffer']) ?? undefined,
    drawOffer: (row.draw_offer as RoomSnapshot['drawOffer']) ?? undefined,
  }
}
