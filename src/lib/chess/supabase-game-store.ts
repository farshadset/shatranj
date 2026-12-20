import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import type { Tables } from '@/lib/profile/database.types'
import type { Json } from '@/lib/profile/database.types'
import type { RoomSnapshot, PlayerColor, RoomStatus } from '@/lib/chess/types'
import { notifyRoomChanged } from '@/lib/chess/realtime-notify'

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

/**
 * A lobby request whose window has passed.
 *
 * Its own error rather than ROOM_FULL because the two need opposite things said about
 * them. A full room is somebody else's game that arrived first, and the answer is to
 * pick another row. A lapsed request is one that has been withdrawn and should never
 * have been offerable, and the answer is to pick another row too — but telling somebody
 * their own advertisement is "full" would send them looking for an opponent who was
 * never in it.
 */
export class LobbyRequestExpiredError extends Error {
  readonly code = 'LOBBY_REQUEST_EXPIRED'
  readonly status = 409
  constructor() {
    super('This lobby request has expired.')
    this.name = 'LobbyRequestExpiredError'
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
  /**
   * When the matchmaking ticket on this room lapses.
   *
   * Only meaningful alongside `matchmakingOpen`: it is the seat's expiry in the
   * public queue, enforced by claim_waiting_room rather than by the room page. A
   * player who stops watching the waiting panel must stop being matchable, and a
   * browser timer cannot decide that — the tab can be closed, backgrounded or
   * offline while the row keeps answering the queue.
   *
   * Omitted means no deadline. That is the right answer for an invite room and
   * for a rematch, neither of which is looking for a stranger.
   */
  matchmakingExpiresAt?: string | null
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
  /**
   * Whether this waiting game is listed in the public lobby, where any visitor may
   * take the second seat.
   *
   * Separate from `matchmakingOpen` because the two answer different questions. The
   * quick-match queue is a one-shot ticket that expires on its own, because a seeker
   * who has walked away must stop being matchable; a lobby game has no deadline,
   * because its creator opened it to be joined whenever somebody turns up. Folding
   * the two together would give lobby games the queue's expiry, and lobby games the
   * queue's automatic matching, which is not what the lobby tab does.
   */
  lobbyOpen?: boolean
  /**
   * Whether this game is played over days rather than minutes.
   *
   * Stored rather than derived from `timeControlMs` because the flag is what puts the
   * game in the correspondence lobby and gives it a window measured in days, and a
   * range test on the clock would also catch any long control that arrived from
   * somewhere else — which is a fast lobby row with an unusable number on it.
   */
  correspondence?: boolean
}): Promise<GameRow> {
  const admin = requireAdmin()
  const { data, error } = await admin.rpc('create_game', {
    p_room_id: input.roomId,
    p_fen: input.fen,
    p_time_control_ms: input.timeControlMs,
    p_increment_ms: input.incrementMs,
    p_status: input.status ?? 'waiting',
    p_matchmaking_open: input.matchmakingOpen ?? false,
    p_matchmaking_expires_at: input.matchmakingExpiresAt ?? null,
    p_opponent_is_bot: input.opponentIsBot ?? false,
    p_bot_rating: input.botRating ?? null,
    p_lobby_open: input.lobbyOpen ?? false,
    p_correspondence: input.correspondence ?? false,
  })
  if (error) throw new GamePersistenceError(error.message)
  return data as GameRow
}

/** One row of the public lobby: a waiting game anybody may take the second seat in. */
export interface LobbyGameRow {
  roomId: string
  /** The creator's display name, empty when the row predates the lobby list. */
  playerName: string
  timeControlMs: number
  incrementMs: number
  createdAt: string
  /**
   * Whether the caller opened this game, resolved from its own seat.
   *
   * Decided server-side for the same reason the quick-match queue resolves ownership
   * server-side: a flag the browser supplied would be a flag the browser could lie
   * about, and the thing it gates is sitting on both sides of the same board.
   */
  isOwn: boolean
}

/**
 * The waiting games open to anybody, newest first.
 *
 * `correspondence` chooses the list rather than widening it. The two lobbies are read
 * separately because they answer different questions — one is a game somebody could sit
 * down in this afternoon, the other is a game that has been on offer for days — and a
 * single merged list would put a `10080+0` row beside a `10+2` one and leave the reader
 * to work out which is which.
 *
 * The list is advisory rather than a promise of a free seat: between this read and the
 * join, somebody else may take it, and the seat attempt is what settles that. So the
 * rows are read through a partial index and capped, rather than by loading every waiting
 * game the site has ever had.
 */
export async function listLobbyGames(
  limit: number,
  clientId: string | null,
  correspondence = false,
): Promise<LobbyGameRow[]> {
  const admin = requireAdmin()
  const { data, error } = await admin.rpc('list_lobby_games', {
    p_limit: limit,
    p_client_id: clientId,
    p_correspondence: correspondence,
  })
  if (error) throw new GamePersistenceError(error.message)
  return ((data ?? []) as Array<{
    out_room_id: string
    out_player_name: string
    out_time_control_ms: number
    out_increment_ms: number
    out_created_at: string
    out_is_own: boolean
  }>).map((row) => ({
    roomId: row.out_room_id,
    playerName: row.out_player_name ?? '',
    timeControlMs: row.out_time_control_ms,
    incrementMs: row.out_increment_ms,
    createdAt: row.out_created_at,
    isOwn: Boolean(row.out_is_own),
  }))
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
/**
 * A browser's unfinished games against the bot, newest first.
 *
 * A bot game has no clock, so it is still worth coming back to after any amount of
 * time — which makes it the one kind of game on the site that can be resumed rather
 * than restarted. This is how the ladder finds it again.
 */
export type OpenBotGame = {
  roomId: string
  botRating: number | null
  opponentName: string | null
  ply: number
  updatedAt: string
}

export async function listOpenBotGames(
  clientId: string,
  limit = 5
): Promise<OpenBotGame[]> {
  const admin = requireAdmin()
  const { data, error } = await admin.rpc('list_open_bot_games', {
    p_client_id: clientId,
    p_limit: limit,
  })
  if (error) {
    throw new GamePersistenceError(error.message)
  }
  const rows = (data ?? []) as Array<{
    room_id: string
    bot_rating: number | null
    opponent_name: string | null
    ply: number
    updated_at: string
  }>
  return rows.map((row) => ({
    roomId: row.room_id,
    botRating: row.bot_rating,
    opponentName: row.opponent_name,
    ply: row.ply,
    updatedAt: row.updated_at,
  }))
}

/**
 * Closes the bot games this browser already has open, keeping one.
 *
 * A player who picks a second opponent while a game is still on means the new one, and
 * the old game becomes history rather than a second open table the ladder cannot tell
 * them apart from. `exceptRoomId` is the room just created, so calling this after the
 * new room exists cannot close the game being sent to.
 *
 * Best effort by design: failing to close the previous game must not stop the new one
 * from being played, and the 24-hour sweep closes whatever this misses.
 */
export async function closePreviousBotGames(
  clientId: string,
  exceptRoomId?: string | null
): Promise<number> {
  const admin = requireAdmin()
  const { data, error } = await admin.rpc('close_previous_bot_games', {
    p_client_id: clientId,
    p_except_room_id: exceptRoomId ?? null,
  })
  if (error) {
    // Not thrown: failing to tidy up an old game must not stop the new one being
    // played, and the sweep closes whatever this misses. But not silent either —
    // swallowed, this looked exactly like the call never happening, which is what it
    // did for a while.
    console.error('[games] could not close previous bot games', error.message)
    return 0
  }
  return (data as number | null) ?? 0
}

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
 * The quick-match tickets this client still owns.
 *
 * A ticket room is a row the queue may seat a stranger into, and only that kind of
 * room is withdrawn when the same client asks to be matched again: lobby and
 * private rooms are advertisements or invitations the player made on purpose, and
 * deleting them because a search started would be the server deciding something
 * nobody asked it to decide.
 *
 * Expired tickets are included. They are no longer claimable, but they are still
 * this client's stale rows, and leaving them behind is what let one browser own a
 * trail of ghost rooms.
 */
export async function findClientQueueRoomIds(clientId: string): Promise<string[]> {
  const admin = requireAdmin()
  const { data, error } = await admin
    .from('game_sessions')
    .select('room_id, games!inner(status, matchmaking_open)')
    .eq('client_id', clientId)
    .eq('color', 'white')
    .eq('games.status', 'waiting')
    .eq('games.matchmaking_open', true)
  if (error) {
    // Fail closed: an unreadable list is not permission to open another ticket
    // next to rows this client may still own.
    throw new GamePersistenceError(error.message)
  }
  const rows = (data ?? []) as Array<{ room_id: string }>
  return [...new Set(rows.map((row) => row.room_id))]
}

/**
 * The waiting games this client has published to the lobby.
 *
 * Narrower than `findClientWaitingRoomIds` on purpose. A client can also be sitting in
 * a quick-match ticket room, and that one is not something the player published and
 * can withdraw: it is a claim the queue is working on, and releasing it would take
 * them out of the matchmaking they are actually in. Only `lobby_open` rows are an
 * advertisement a person put up, so only those are withdrawn.
 *
 * `correspondence` keeps the two lobbies from withdrawing each other. A player asking
 * again on the correspondence tab replaces the row they had there, not the fast game
 * they put up an hour ago and have not found an opponent for yet — those are two
 * advertisements they made on purpose, and withdrawing one because they touched the
 * other would be the server deciding something nobody asked it to decide.
 */
export async function findClientLobbyRoomIds(
  clientId: string,
  correspondence = false,
): Promise<string[]> {
  const admin = requireAdmin()
  const { data, error } = await admin
    .from('game_sessions')
    .select('room_id, games!inner(status, lobby_open, correspondence)')
    .eq('client_id', clientId)
    .eq('color', 'white')
    .eq('games.status', 'waiting')
    .eq('games.lobby_open', true)
    .eq('games.correspondence', correspondence)
  if (error) {
    throw new GamePersistenceError(error.message)
  }
  const rows = (data ?? []) as Array<{ room_id: string }>
  return [...new Set(rows.map((row) => row.room_id))]
}

/** A game this client still holds a seat in, and has not finished. */
export interface ClientOpenGame {
  roomId: string
  status: 'waiting' | 'active'
  correspondence: boolean
}

/**
 * The open game this client is already in, if any.
 *
 * A client that already holds a seat must not open another one: a waiting room
 * left behind is a seat two strangers can be handed to, and a second live game
 * is one the page no longer watches. Bot games are left out on purpose - they
 * are resumed rather than timed, and starting a new one replaces the previous
 * one (`close_previous_bot_games`). Private invitation rooms are left out too:
 * they are links waiting for a friend, not rows the queue or the lobby can
 * match into, so they cannot double-book anybody.
 *
 * A running game wins over a waiting one when a client holds both: the waiting
 * row could still be cancelled, the running game cannot.
 */
export async function findClientOpenGame(clientId: string): Promise<ClientOpenGame | null> {
  const admin = requireAdmin()
  const { data, error } = await admin
    .from('game_sessions')
    .select(
      'room_id, games!inner(status, opponent_is_bot, matchmaking_open, lobby_open, correspondence)'
    )
    .eq('client_id', clientId)
    .in('games.status', ['waiting', 'active'])
  if (error) {
    // Fail closed: an unreadable list is not permission to open a second room.
    throw new GamePersistenceError(error.message)
  }
  interface SeatedGame {
    status: string
    opponent_is_bot: boolean | null
    matchmaking_open: boolean | null
    lobby_open: boolean | null
    correspondence: boolean | null
  }
  const rows = (data ?? []) as unknown as Array<{
    room_id: string
    games: SeatedGame | SeatedGame[]
  }>
  let waiting: ClientOpenGame | null = null
  for (const row of rows) {
    const game = Array.isArray(row.games) ? row.games[0] : row.games
    if (!game || game.opponent_is_bot) continue
    if (game.status === 'active') {
      return {
        roomId: row.room_id,
        status: 'active',
        correspondence: Boolean(game.correspondence),
      }
    }
    if (game.status === 'waiting' && (game.matchmaking_open || game.lobby_open)) {
      waiting ??= {
        roomId: row.room_id,
        status: 'waiting',
        correspondence: Boolean(game.correspondence),
      }
    }
  }
  return waiting
}

/**
 * Closes this client's private waiting rooms, keeping the rows and sessions.
 *
 * A private room is a link for a friend. Once its host is in another game the
 * link must stop seating people, but the friend who opens it should be told
 * where the host went - so the row is closed, not deleted, and its session
 * (which names the host's client) survives.
 */
export async function closePrivateWaitingRooms(clientId: string): Promise<number> {
  const admin = requireAdmin()
  const { data, error } = await admin.rpc('close_private_waiting_rooms', {
    p_client_id: clientId,
  })
  if (error) throw new GamePersistenceError(error.message)
  return (data as number | null) ?? 0
}

/**
 * The client id behind a room's host seat, if one is recorded.
 *
 * Read by an invite link, which has no seat of its own and has to find the
 * host's current game from the old room.
 */
export async function readRoomHostClientId(roomId: string): Promise<string | null> {
  const admin = requireAdmin()
  const { data, error } = await admin
    .from('game_sessions')
    .select('client_id')
    .eq('room_id', roomId)
    .neq('client_id', '')
    .order('created_at')
    .limit(1)
  if (error) throw new GamePersistenceError(error.message)
  return ((data ?? []) as Array<{ client_id: string }>)[0]?.client_id ?? null
}

/**
 * Whether this client already holds a seat in this room.
 *
 * `seatPlayer` keys a seat on the player id it is handed, and that id is minted fresh
 * on every join call, so nothing downstream can tell a creator from a second tab of
 * the same browser. This is the check that can, and it is read before the seat is
 * claimed rather than after, because by then the seat is taken.
 */
export async function clientHoldsSeat(roomId: string, clientId: string): Promise<boolean> {
  const admin = requireAdmin()
  // limit(1) rather than maybeSingle: one browser can hold more than one session
  // in the same room (a carried-over token beside the one the match minted), and
  // maybeSingle turns that legitimate pair into an error.
  const { data, error } = await admin
    .from('game_sessions')
    .select('room_id')
    .eq('room_id', roomId)
    .eq('client_id', clientId)
    .limit(1)
  if (error) throw new GamePersistenceError(error.message)
  return ((data ?? []) as Array<{ room_id: string }>).length > 0
}

/**
 * How recently the player at this seat was last known to be at the board.
 *
 * `last_seen_at` is rewritten by every authenticated read a session makes, so a
 * poll-aged value is the cheapest form of presence there is: a seat whose
 * timestamp is recent has somebody still listening to this room, and one whose
 * timestamp froze had their page leave and never come back. Null means there is
 * no session row at all — a seat that was never entered, or an entry this
 * browser can no longer prove.
 */
export async function readSessionPresence(
  roomId: string,
  playerId: string | null,
): Promise<{ present: boolean; lastSeenAt: Date | null }> {
  if (!playerId) return { present: false, lastSeenAt: null }
  const admin = requireAdmin()
  // limit(1): a player may hold two sessions in one room after a matchmaking
  // handoff, and the presence question is about the seat, not about the row.
  const { data, error } = await admin
    .from('game_sessions')
    .select('last_seen_at')
    .eq('room_id', roomId)
    .eq('player_id', playerId)
    .limit(1)
  if (error) throw new GamePersistenceError(error.message)
  const row = ((data ?? []) as Array<{ last_seen_at: string | null }>)[0]
  if (!row) return { present: false, lastSeenAt: null }
  return {
    present: true,
    lastSeenAt: row.last_seen_at ? new Date(row.last_seen_at) : null,
  }
}

/**
 * Releases a waiting room this client created and is giving up, deleting the room
 * outright because a `waiting` game has no moves, no clock running and no second
 * player: nothing about it is worth preserving.
 *
 * Refuses unless the caller actually holds the white seat, so a client cannot use
 * this to delete somebody else's room, and refuses once the game has started so a
 * live game can never be removed by a retrying player.
 *
 * The return value is the answer to "was this room released", not "did the caller
 * own it". Those are different questions and conflating them is what let a retry
 * through on a game that had already started: the ownership check passed, the
 * scoped delete then matched no rows because the room was no longer waiting, and
 * the function still answered yes. A caller that trusts the answer goes on to open
 * a fresh room while the player it thought it had replaced is mid-game.
 *
 * The session delete is conditional for the same reason, and it has to be. Sessions
 * cascade from the game row, so the delete below is redundant while the foreign key
 * stands — but running it unconditionally meant that a retry against a live game
 * removed the player's own seat from it. The game survived with both seats filled
 * and one session, which the other player can see and neither can finish.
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

  // Asked which rows it removed, because "the room was still waiting" is the whole
  // condition this function is guarding on and the response is the only place it
  // can be learned.
  const { data: released, error: deleteGameError } = await admin
    .from('games')
    .delete()
    .eq('room_id', roomId)
    .eq('status', 'waiting')
    .select('room_id')
  if (deleteGameError) throw new GamePersistenceError(deleteGameError.message)
  if ((released ?? []).length === 0) {
    // Still there and no longer waiting: an opponent was seated between the caller
    // reading its snapshot and acting on it. The room is left exactly as it is,
    // session included.
    return false
  }

  // Sessions cascade with the game row, but remove ours explicitly so the delete
  // is correct even if the foreign key is ever relaxed. Reached only for a room
  // that really was released.
  const { error: deleteSessionError } = await admin
    .from('game_sessions')
    .delete()
    .eq('room_id', roomId)
    .eq('client_id', clientId)
  if (deleteSessionError) throw new GamePersistenceError(deleteSessionError.message)

  return true
}

/**
 * The session tokens this client holds in these rooms, read before they are released.
 *
 * A claim deletes the claimant's waiting room, and its token is the only proof of
 * that seat the browser still carries. Read first, then handed to the room the
 * search landed in, so a lost response is recoverable instead of stranding the
 * player in a game whose screen never opened.
 */
export async function readSessionTokenHashes(
  roomIds: string[],
  clientId: string
): Promise<Array<{ roomId: string; tokenHash: string }>> {
  if (roomIds.length === 0 || !clientId) return []
  const admin = requireAdmin()
  const { data, error } = await admin
    .from('game_sessions')
    .select('room_id, token_hash')
    .in('room_id', roomIds)
    .eq('client_id', clientId)
  if (error) throw new GamePersistenceError(error.message)
  return ((data ?? []) as Array<{ room_id: string; token_hash: string }>).map((row) => ({
    roomId: row.room_id,
    tokenHash: row.token_hash,
  }))
}

/**
 * Re-points tokens the browser already holds at the room it was just seated in.
 *
 * The token is the credential, so this moves the credential rather than minting
 * another one the client would only learn from a response that may never arrive.
 * The row keeps its token hash and takes the new seat's identity, which is what
 * makes a later "where is this token?" lookup answer with the matched room.
 */
export async function handOffSessionTokens(input: {
  roomId: string
  tokenHashes: string[]
  playerId: string
  playerName: string
  color: PlayerColor
  clientId: string
}): Promise<void> {
  const tokenHashes = [...new Set(input.tokenHashes)]
  if (tokenHashes.length === 0) return
  const admin = requireAdmin()
  const { error } = await admin.from('game_sessions').upsert(
    tokenHashes.map((tokenHash) => ({
      token_hash: tokenHash,
      room_id: input.roomId,
      player_id: input.playerId,
      player_name: input.playerName,
      color: input.color,
      client_id: input.clientId,
    })),
    { onConflict: 'token_hash' }
  )
  if (error) throw new GamePersistenceError(error.message)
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

/**
 * How many messages of a room's chat are read back.
 *
 * The same hundred `add_game_chat` keeps, so a room can never exceed it. Restated here
 * so that a room written before the cap existed still reads as a bounded room rather
 * than as whatever it accumulated: the read is what goes into every snapshot, and a
 * snapshot that grows with the length of a conversation is the thing the cap exists to
 * prevent.
 *
 * Ascending with a limit therefore returns the *oldest* hundred, which is not what a
 * reader wants — but it is only reachable for a room that predates the cap, and for
 * those the oldest hundred is a defensible answer to a question nobody can ask.
 */
export const CHAT_MESSAGE_LIMIT = 100

export async function readGameChat(roomId: string): Promise<GameChatRow[]> {
  const admin = requireAdmin()
  const { data, error } = await admin
    .from('game_chat')
    .select('*')
    .eq('room_id', roomId)
    .order('created_at', { ascending: true })
    .limit(CHAT_MESSAGE_LIMIT)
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
  // Seating the second player is what starts both clocks, so this write is the
  // moment a waiting player becomes someone on the clock. Rung here because this
  // function is the only path into `join_game`.
  notifyRoomChanged(input.roomId)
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
  /**
   * The clocks are the database's business now.
   *
   * A real move writes none of these: the RPC charges the mover against the
   * database's own clock, grants the increment and judges the flag itself, so
   * the numbers that land on the row were measured where `active_since` was
   * stamped rather than carried across from a wall that may not agree with it.
   * They stay optional for the writes that have no clock to judge — a bot
   * game's pass-through, a finish that touches nothing — where omitting them
   * keeps the stored values.
   */
  whiteTimeMs?: number
  blackTimeMs?: number
  incrementMs: number
  /** The colour that made the move, sent only by the move path. */
  movedColor?: PlayerColor | null
  /**
   * How much of the mover's elapsed time the server has bounded to connection
   * lag. The database subtracts it from the elapsed it measured, before both
   * the charge and the flag verdict, and never below zero.
   */
  lagRefundMs?: number
  /**
   * What the mover last claimed its own round trip was. It decides nothing
   * here; it is recorded on the move alongside the refund so the policy can
   * be read back instead of trusted.
   */
  lagClaimMs?: number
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
    p_white_time_ms: input.whiteTimeMs ?? null,
    p_black_time_ms: input.blackTimeMs ?? null,
    p_increment_ms: input.incrementMs,
    p_expected_version: input.expectedVersion,
    p_winner: input.winner ?? null,
    p_draw_reason: input.drawReason ?? null,
    p_last_move: input.lastMove ?? null,
    p_active_since: toIso(input.activeSince),
    p_clear_draw_offer: input.clearDrawOffer ?? false,
    p_status: input.status ?? 'active',
    p_moved_color: input.movedColor ?? null,
    p_lag_refund_ms: Math.max(0, Math.round(input.lagRefundMs ?? 0)),
    p_lag_claim_ms: Math.max(0, Math.round(input.lagClaimMs ?? 0)),
  })
  if (error) throw translateRpcError(error.message, error.code)
  // Every path that changes what a client would see goes through this write, so
  // this is the one place the room needs to be told: the move itself, a timeout
  // settled on a read path, and a resignation all land here.
  notifyRoomChanged(input.roomId)

  // A finished game is measured only if someone reported it: the players' review is
  // built in the browser, and queueReportedGame is one indexed count that finds the
  // rare room with a report. Queuing every ending here was the expensive path — a
  // full engine pass on games nobody had questioned — and checkmate, the most common
  // ending, arrives through this write rather than through finishGame.
  if (input.status && input.status !== 'active') {
    const { queueReportedGame } = await import('@/lib/chess/anti-cheat/reports')
    await queueReportedGame(input.roomId)
  }

  return data as GameRow
}

/**
 * What the clock reads, judged by the database itself.
 *
 * `whiteMs`/`blackMs` are the seat's remaining time drained to `now()` in
 * Postgres — the only numbers a snapshot should be built from, because every
 * other arithmetic compares two walls that never met. `settledRow` is the
 * finished game when the flag has fallen in the same read, already written
 * under the room's advisory lock so concurrent polls cannot finish it twice.
 *
 * Null clocks mean there was nothing to read: a waiting room, a bot game with
 * no clock, a game already over. The caller keeps what it has.
 */
export interface GameClockRead {
  whiteMs: number
  blackMs: number
  settledRow: GameRow | null
}

export async function readGameClock(
  roomId: string
): Promise<GameClockRead | null> {
  const admin = requireAdmin()
  const { data, error } = await admin.rpc('read_game_clock', {
    p_room_id: roomId,
  })
  if (error) throw translateRpcError(error.message, error.code)
  const payload = data as {
    white_ms: number | null
    black_ms: number | null
    settled: GameRow | null
  } | null
  if (!payload || payload.white_ms === null || payload.black_ms === null) {
    return null
  }
  return {
    whiteMs: payload.white_ms,
    blackMs: payload.black_ms,
    settledRow: payload.settled,
  }
}

/**
 * The database's time right now, in milliseconds.
 *
 * The midpoint of the caller's own timestamps around the call bounds the
 * reading to half a round trip; the overlay uses it to measure how far its
 * wall sits from the wall that stamps `active_since`.
 */
export async function readDbClockMs(): Promise<number> {
  const admin = requireAdmin()
  const { data, error } = await admin.rpc('db_clock_ms')
  if (error) throw translateRpcError(error.message, error.code)
  const ms = typeof data === 'number' ? data : Number(data)
  if (!Number.isFinite(ms)) throw new GamePersistenceError('db_clock_ms returned no number')
  return ms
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

  // The anti-cheat pass is report-triggered, so a finished game costs no engine time
  // until someone complains about it; queueReportedGame only queues a room that has a
  // report, and swallows its own failure so the player being told they won is never
  // behind analysis.
  if (finished) {
    // The opponent is waiting to be told they won, and the clock they were on has
    // just stopped. Nothing else will move until they notice.
    notifyRoomChanged(input.roomId)
    const { queueReportedGame } = await import('@/lib/chess/anti-cheat/reports')
    await queueReportedGame(input.roomId)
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
  notifyRoomChanged(input.roomId)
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
  // A draw or rematch prompt, or a chat message, is something the opponent is
  // meant to see the moment it happens rather than on their next poll.
  notifyRoomChanged(roomId)
}

/**
 * Applies a rated game result. Both sides are recomputed and written by the
 * database in one transaction, and `games.rated_applied` makes repeat calls for
 * the same room a no-op so a retry after a network error cannot double-count.
 *
 * The row that comes back is the one written, deltas included, and the version is
 * advanced here on purpose: `apply_rated_result` leaves `games.version` alone, so a
 * reader already holding the finished snapshot would keep being answered "nothing
 * changed" and never learn what the result was worth. The bump is also the read —
 * the row it returns is handed straight to the snapshot — and the compare-and-set
 * keeps it from racing anything else that bumps the room.
 */
export async function applyRatedResult(
  roomId: string,
  result: 'white' | 'black' | 'draw',
  expectedVersion?: number,
): Promise<GameRow | null> {
  const admin = requireAdmin()
  const { error } = await admin.rpc('apply_rated_result', {
    p_room_id: roomId,
    p_result: result,
  })
  if (error) throw new GamePersistenceError(error.message)

  const version = expectedVersion ?? (await readGame(roomId))?.version
  if (typeof version !== 'number') return readGame(roomId)

  const { data, error: bumpError } = await admin
    .from('games')
    .update({ version: version + 1, updated_at: new Date().toISOString() })
    .eq('room_id', roomId)
    .eq('version', version)
    .select('*')
    .maybeSingle()
  if (bumpError) throw new GamePersistenceError(bumpError.message)
  if (data) {
    // Both seats are waiting for this number; the knock is what saves them a poll.
    notifyRoomChanged(roomId)
    return data as GameRow
  }
  // Another writer moved the version between the RPC and this bump, so the room has
  // already been rung. The read is the freshest row either way.
  return readGame(roomId)
}

export interface StoredRating {
  rating: number
  gamesPlayed: number
}

/** Kept in step with the SQL default so a missing row still shows a real number. */
const DEFAULT_RATING = 1200

/**
 * The stable identity behind a seat's `client_id`.
 *
 * A seat id is minted per room and means nothing after the game, while the
 * rating identity (`u:<rating key>` for an account, `g:<client id>` for a
 * browser) is what ratings, reports and anti-cheat history are keyed by. An
 * older client may have stored the bare guest id.
 */
export function normalizeSeatKey(raw: string | null | undefined): string | null {
  const value = raw?.trim()
  if (!value) return null
  return value.startsWith('u:') || value.startsWith('g:') ? value : `g:${value}`
}

/**
 * The rating identity of each seat in a room, read from `game_sessions`.
 *
 * Shared by the rating path (which must not move points between flagged
 * players) and the anti-cheat analyser (which accumulates history and warnings
 * per person), so the two can never disagree about who a seat is.
 */
export async function readSeatRatingKeys(
  roomId: string,
): Promise<{ white: string | null; black: string | null }> {
  const admin = requireAdmin()
  const { data, error } = await admin
    .from('game_sessions')
    .select('color, client_id')
    .eq('room_id', roomId)
  if (error) throw new GamePersistenceError(error.message)
  const rows = (data ?? []) as Array<{ color: string | null; client_id: string | null }>
  const pick = (color: PlayerColor) =>
    normalizeSeatKey(rows.find((row) => row.color === color)?.client_id)
  return { white: pick('white'), black: pick('black') }
}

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

/** The categories a signed-in player is rated under in parallel with the global Elo. */
const PLAYER_CATEGORY_IDS = ['bullet', 'blitz', 'rapid', 'daily'] as const

/**
 * Seeds a signed-in account's starting rating the same way the guest's is.
 *
 * A brand-new account has both places to record: the matchmaking Elo that
 * `profiles` holds, and the four per-category series the profile cards draw.
 * Both get the answer. The update carries its own guard — `games_played = 0` —
 * so the same server with the same admin key cannot hand an established player
 * a fresh start regardless of what the client claims; a count of zero rows
 * updated means the account has played, and nothing is written.
 */
export async function seedProfileStartingRating(
  ratingKey: string,
  rating: number,
): Promise<void> {
  const admin = requireAdmin()
  const playerKey = `u:${ratingKey}`
  const bounded = Math.max(100, Math.min(3000, Math.round(rating)))

  // `player_category_ratings` is not in the generated types this store reads
  // through, so the write goes by the same escape hatch the bot-star store uses:
  // the row shape is asserted by the values it sends, and nowhere else.
  // The count has to be asked for on the update itself: chained `.select()`
  // ignores a count option in this postgrest-js (the PATCH keeps count=null),
  // which read as "no rows matched" and skipped the category write every time —
  // the cards then kept the starting number however the seed was called.
  const guarded = admin.from('profiles').update({ rating: bounded }, { count: 'exact' })
    .eq('rating_key', ratingKey)
    .eq('games_played', 0)
    .select('rating_key')
  const { count, error } = (await guarded) as unknown as {
    count: number | null
    error: { message: string } | null
  }
  if (error) throw new GamePersistenceError(error.message)
  if ((count ?? 0) === 0) {
    // Played already — the ratings are the account's own, not ours to set.
    return
  }

  const rows = PLAYER_CATEGORY_IDS.map((category) => ({
    player_key: playerKey,
    category,
    rating: bounded,
    games_played: 0,
  }))
  const { error: categoryError } = await admin
    .from('player_category_ratings' as never)
    .upsert(rows as never, { onConflict: 'player_key,category' })
  if (categoryError) {
    throw new GamePersistenceError((categoryError as Error).message)
  }
}

export interface FirstMoveSideState {
  /** Milliseconds left in this side's window, or null when none applies. */
  msLeft: number | null
  /** The budget this side's window opened with. */
  seconds: number | null
  /** True once this side's window was recorded as aborted. */
  aborted: boolean
}

export interface FirstMoveState extends FirstMoveSideState {
  white: FirstMoveSideState
  black: FirstMoveSideState
}

const NO_FIRST_MOVE_SIDE: FirstMoveSideState = {
  msLeft: null,
  seconds: null,
  aborted: false,
}

export const NO_FIRST_MOVE_TIMER: FirstMoveState = {
  ...NO_FIRST_MOVE_SIDE,
  white: NO_FIRST_MOVE_SIDE,
  black: NO_FIRST_MOVE_SIDE,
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
    | {
        ms_left?: number | null
        seconds?: number | null
        aborted?: boolean
        white_ms_left?: number | null
        white_seconds?: number | null
        white_aborted?: boolean
        black_ms_left?: number | null
        black_seconds?: number | null
        black_aborted?: boolean
      }
    | undefined
  if (!row) return NO_FIRST_MOVE_TIMER
  const side = (
    msLeft: unknown,
    seconds: unknown,
    aborted: unknown,
  ): FirstMoveSideState => ({
    msLeft: typeof msLeft === 'number' ? msLeft : null,
    seconds: typeof seconds === 'number' ? seconds : null,
    aborted: aborted === true,
  })
  return {
    msLeft: row.ms_left ?? null,
    seconds: row.seconds ?? null,
    aborted: row.aborted ?? false,
    white: side(row.white_ms_left, row.white_seconds, row.white_aborted),
    black: side(row.black_ms_left, row.black_seconds, row.black_aborted),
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
  if (data === true) notifyRoomChanged(roomId)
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
  if (message.includes('LOBBY_REQUEST_EXPIRED')) return new LobbyRequestExpiredError()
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
  rematchRoomId: RoomSnapshot['rematchRoomId']
  drawOffer: RoomSnapshot['drawOffer']
  drawDeclines: RoomSnapshot['drawDeclines']
  ratingWhiteDelta: RoomSnapshot['ratingWhiteDelta']
  ratingBlackDelta: RoomSnapshot['ratingBlackDelta']
  ratedApplied: RoomSnapshot['ratedApplied']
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
    rematchRoomId: row.rematch_room_id ?? undefined,
    drawOffer: (row.draw_offer as RoomSnapshot['drawOffer']) ?? undefined,
    drawDeclines: (row.draw_declines as RoomSnapshot['drawDeclines']) ?? undefined,
    ratingWhiteDelta: row.rating_white_delta ?? null,
    ratingBlackDelta: row.rating_black_delta ?? null,
    ratedApplied: row.rated_applied === true,
  }
}
