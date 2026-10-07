import { randomUUID } from 'crypto'
import { Chess, type Move } from 'chess.js'
import {
  RoomFullError,
  StaleGameVersionError,
  abandonWaitingRoom,
  abortExpiredFirstMoves,
  abortFirstMoveByPlayer,
  applyGameMove,
  applyRatedResult,
  createGame,
  findClientWaitingRoomIds,
  finishGame,
  gameRowToSnapshotParts,
  joinGame,
  readFirstMoveState,
  readGame,
  readRating,
  readGameChat,
  readGameMoves,
  setGameOffer,
  NO_FIRST_MOVE_TIMER,
  type FirstMoveState,
  type GameRow,
} from './supabase-game-store'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import type {
  ChatMessage,
  ChatMessageType,
  MoveHistoryEntry,
  PieceCode,
  PlayerColor,
  RoomPlayer,
  RoomSession,
  RoomSnapshot,
} from './types'
import { ChessApiError } from './api-error'
import { getMaiaLevel, MAIA_OPPONENT_NAME } from './maia/levels'
import { resolveOutcome, type MoveOutcome } from './outcome'

/**
 * Stateless room service.
 *
 * The previous implementation kept every room in a process-level Map. That breaks
 * on serverless, where the next request may run on a different instance with an
 * empty Map. Here every operation reads the current row, recomputes the resulting
 * state with chess.js, and writes it back through a version-guarded RPC. The
 * durable state lives in Postgres; this class holds nothing.
 *
 * Two guarantees come from the database, not from this code:
 *   - `version = p_expected_version` rejects a write built on a stale read.
 *   - `pg_advisory_xact_lock` serializes two writers on the same room.
 */
export class SupabaseRoomService {
  async createRoom(input: {
    name: string
    timeControlMs: number
    incrementMs: number
    clientId?: string
    /**
     * Invite rooms default to closed. Only a room created because somebody asked
     * to be matched should be offered to the matchmaking queue.
     */
    matchmakingOpen?: boolean
    /**
     * Seat the Maia bot as Black instead of waiting for a stranger. Bot games are
     * never rated: the bot's moves are produced in the player's own browser, so
     * there is no opponent rating that a result could honestly be attributed to.
     */
    botLevelId?: string
    /**
     * A waiting room this client created and is now giving up, so that switching to
     * the bot does not leave the abandoned search behind in the queue where the same
     * player could be matched into it later. Only honoured before the new room is
     * created, and only for a room the caller actually owns.
     */
    abandonRoomId?: string
  }): Promise<{ snapshot: RoomSnapshot; session: RoomSession }> {
    const name = input.name.trim()
    if (name.length < 2) {
      throw new ChessApiError(400, 'INVALID_NAME', 'Player name must be at least 2 characters.')
    }

    // Released first: if this fails, the caller is left where they were rather than
    // in two rooms at once, with only the original one still queued.
    if (input.abandonRoomId && input.clientId) {
      await abandonWaitingRoom(input.abandonRoomId, input.clientId)
    }

    const roomId = randomRoomId()
    const playerId = randomUUID()
    const token = randomUUID()
    const bot = input.botLevelId ? getMaiaLevel(input.botLevelId) : null

    const row = await createGame({
      roomId,
      fen: new Chess().fen(),
      timeControlMs: input.timeControlMs,
      incrementMs: input.incrementMs,
      status: 'waiting',
      matchmakingOpen: input.matchmakingOpen ?? false,
      opponentIsBot: bot !== null,
      // Resolved from the level here rather than passed through from the client,
      // so the number stored is the one this server considers that level to be.
      // The client's id is resolved too, but a client that sent a rating directly
      // would be storing its own claim about the bot rather than ours.
      botRating: bot?.rating ?? null,
    })

    // The creator always takes white, so a room is never published as open while
    // its own session already claims a colour.
    await joinGame({
      roomId,
      playerId,
      playerName: name,
      expectedVersion: row.version,
    })
    await insertSession({ token, roomId, playerId, playerName: name, color: 'white', clientId: input.clientId })

    if (bot) {
      // The bot takes the black seat through the same guarded path a person would,
      // so the game goes active and starts both clocks exactly as it normally would.
      const botPlayerId = randomUUID()
      await seatPlayer({
        roomId,
        playerId: botPlayerId,
        playerName: `${MAIA_OPPONENT_NAME} ${bot.rating}`,
      })
    }

    return {
      snapshot: await this.getRoomSnapshot(roomId),
      session: { token, playerId, color: 'white', name },
    }
  }

  async joinRoom(input: {
    roomId: string
    name: string
    clientId?: string
  }): Promise<{ snapshot: RoomSnapshot; session: RoomSession }> {
    const name = input.name.trim()
    if (name.length < 2) {
      throw new ChessApiError(400, 'INVALID_NAME', 'Player name must be at least 2 characters.')
    }

    const playerId = randomUUID()
    const token = randomUUID()
    const color = await seatPlayer({
      roomId: input.roomId,
      playerId,
      playerName: name,
    })

    await insertSession({
      token,
      roomId: input.roomId,
      playerId,
      playerName: name,
      color,
      clientId: input.clientId,
    })

    return {
      snapshot: await this.getRoomSnapshot(input.roomId),
      session: { token, playerId, color, name },
    }
  }

  /**
   * Finds an open room that nobody else has claimed and seats the player in it.
   * The row lock inside the matching RPC is what makes two simultaneous seekers
   * land in different rooms instead of colliding on the same seat.
   */
  async quickMatch(input: {
    name: string
    timeControlMs: number
    incrementMs: number
    matchAnyTimeControl: boolean
    excludeRoomId?: string
    abandonRoomId?: string
    clientId?: string
  }): Promise<{ snapshot: RoomSnapshot; session: RoomSession; matchedRoom: boolean }> {
    const name = input.name.trim()
    if (name.length < 2) {
      throw new ChessApiError(400, 'INVALID_NAME', 'Player name must be at least 2 characters.')
    }

    const playerId = randomUUID()

    // Releasing the room the caller is giving up comes first: otherwise a player
    // who retries still owns a waiting seat, and the guard below would keep them
    // from ever matching again.
    if (input.abandonRoomId && input.clientId) {
      await abandonWaitingRoom(input.abandonRoomId, input.clientId)
    }

    // A client that already holds a waiting seat must never claim another room.
    // claim_waiting_room also refuses the caller's own rooms inside the locked
    // scan, which is what closes the race between two simultaneous retries; this
    // service-level check simply avoids the round trip in the common case.
    let ownedRoomIds: string[] = []
    if (input.clientId) {
      ownedRoomIds = await findClientWaitingRoomIds(input.clientId)
    }

    // Best effort: without a rating the queue falls back to first-come ordering,
    // which is the behaviour from before ratings existed.
    let playerRating: number | null = null
    if (input.clientId) {
      try {
        playerRating = (await readRating(input.clientId))?.rating ?? null
      } catch {
        playerRating = null
      }
    }

    // The RPC both finds and seats the player atomically, so it must not be
    // followed by a second join: that would try to take a seat already held.
    const claimed =
      ownedRoomIds.length === 0
        ? await claimWaitingRoom({
            playerId,
            playerName: name,
            timeControlMs: input.timeControlMs,
            incrementMs: input.incrementMs,
            matchAnyTimeControl: input.matchAnyTimeControl,
            excludeRoomId: input.excludeRoomId,
            clientId: input.clientId,
            playerRating,
          })
        : null

    if (!claimed) {
      const created = await this.createRoom({
        name,
        timeControlMs: input.timeControlMs,
        incrementMs: input.incrementMs,
        clientId: input.clientId,
        // This room exists precisely to be matched, so it joins the queue.
        matchmakingOpen: true,
      })
      return { ...created, matchedRoom: false }
    }

    const token = randomUUID()
    await insertSession({
      token,
      roomId: claimed.roomId,
      playerId,
      playerName: name,
      color: claimed.color,
      clientId: input.clientId,
    })

    return {
      snapshot: await this.getRoomSnapshot(claimed.roomId),
      session: { token, playerId, color: claimed.color, name },
      matchedRoom: true,
    }
  }

  /**
   * Reads a room snapshot.
   *
   * When a token is supplied the session is resolved first, so an invalid token
   * fails before any room data is returned. Internal callers that already
   * authorised the caller pass nothing and skip that round trip.
   */
  async getRoomSnapshot(roomId: string, token?: string): Promise<RoomSnapshot> {
    const settled = await this.readSettledRow(roomId, token)
    return this.hydrate(settled.row, settled.firstMove)
  }

  /**
   * Reads a room snapshot, or reports that the caller already holds it.
   *
   * `clientVersion` is the version the caller last received. When the settled row
   * still carries that version, `null` comes back and the snapshot is never
   * assembled: a quiet poll then costs two round trips instead of five. Doing this
   * here rather than in the route means the answer is decided from the row, before
   * paying for the moves, chat and opening-timer reads that a 304 would discard —
   * and those are the majority of polls, since a player spends far longer waiting
   * for a move than making one.
   *
   * Settling happens before the comparison on purpose. An expired clock or opening
   * timer bumps the version itself, and a player waiting to be told they won must
   * still receive that snapshot rather than be told nothing has changed.
   */
  async getRoomSnapshotIfChanged(
    roomId: string,
    token: string | undefined,
    clientVersion: number | undefined
  ): Promise<RoomSnapshot | null> {
    const settled = await this.readSettledRow(roomId, token)
    if (clientVersion !== undefined && settled.row.version === clientVersion) {
      return null
    }
    return this.hydrate(settled.row, settled.firstMove)
  }

  /**
   * Reads the room row and settles any clock or opening-timer expiry against it.
   *
   * The session and the row are read together because neither depends on the
   * other, and each costs a Supabase round trip. `allSettled` rather than `all` so
   * that the error order is decided here rather than by whichever query happens to
   * answer first: a rejected token must surface before the room is known to exist.
   */
  private async readSettledRow(
    roomId: string,
    token?: string
  ): Promise<{ row: GameRow; firstMove: FirstMoveState | null }> {
    const [sessionOutcome, rowOutcome] = await Promise.allSettled([
      token === undefined ? Promise.resolve(null) : requireSession(roomId, token),
      readGame(roomId),
    ])
    if (sessionOutcome.status === 'rejected') throw sessionOutcome.reason
    if (rowOutcome.status === 'rejected') throw rowOutcome.reason
    const row = rowOutcome.value
    if (!row) {
      throw new ChessApiError(404, 'ROOM_NOT_FOUND', 'Room not found.')
    }
    const settled = await this.settleExpiredFirstMove(row)
    return {
      row: await this.settleExpiredTimeout(settled.row),
      firstMove: settled.firstMove,
    }
  }

  /**
   * Materialises a loss on time without waiting for a move.
   *
   * A flag can fall while neither side attempts a move: the winner simply keeps
   * polling. If the stored row keeps saying `active`, the winner is never told
   * they won. The write is version-guarded, so running it from a read path is
   * safe — if the side to move got a move in first, the CAS rejects and the newer
   * row is returned instead.
   */
  /**
 * Records a rated result, best effort.
 *
 * A rating write must never cost a player their game: the result is already
 * committed by finishGame before this runs, so a failure here is logged and
 * swallowed. That also covers the window before the migration has been applied,
 * where the RPC does not exist yet.
 */
private async recordRating(roomId: string, result: 'white' | 'black' | 'draw'): Promise<void> {
    try {
      // A game involving a player who has been warned does not change ratings.
      //
      // This is what stops the loop where a detected cheater opens a new account
      // and farms rating against honest players one clean identity at a time: their
      // games can still be won, but the wins are worth nothing. It is also the one
      // response to ban evasion that survives a new account, because it depends on
      // the flagged player being the one already flagged rather than on any identity
      // of their own.
      const { ratingMayChange } = await import('@/lib/chess/anti-cheat/containment')
      const seats = await this.ratingSeatKeys(roomId)
      if (!(await ratingMayChange(seats.white, seats.black))) {
        console.info(
          '[ratings] game against a flagged player, no rating change:',
          roomId
        )
        return
      }

      await applyRatedResult(roomId, result)
    } catch (error) {
      console.warn('[ratings] could not apply result for room', roomId, error)
    }
  }

  /**
   * The rating identity of each seat, which is what the anti-cheat tables key on.
   *
   * Read from game_sessions rather than from the seat's player id, because a seat id
   * is an auth user id for a registered player and a client id for a guest, while
   * the strength profile is keyed by the rating identity that readRating uses.
   */
  private async ratingSeatKeys(
    roomId: string
  ): Promise<{ white: string | null; black: string | null }> {
    const admin = getSupabaseAdmin()
    if (!admin) return { white: null, black: null }
    const { data } = await admin
      .from('game_sessions')
      .select('color, client_id')
      .eq('room_id', roomId)
    const rows = (data ?? []) as Array<{ color: string | null; client_id: string | null }>
    const pick = (color: PlayerColor) => {
      const raw = rows.find((row) => row.color === color)?.client_id?.trim()
      if (!raw) return null
      return raw.startsWith('u:') || raw.startsWith('g:') ? raw : `g:${raw}`
    }
    return { white: pick('white'), black: pick('black') }
  }

  private async settleExpiredTimeout(row: GameRow): Promise<GameRow> {
    if (row.status !== 'active' || !row.active_since) return row

    const elapsed = Math.max(0, Date.now() - new Date(row.active_since).getTime())
    const turn = row.turn as PlayerColor
    const remaining = turn === 'white' ? row.white_time_ms - elapsed : row.black_time_ms - elapsed
    if (remaining > 0) return row

    try {
      return await applyGameMove({
        roomId: row.room_id,
        from: '',
        to: '',
        san: '',
        piece: '',
        fen: row.fen,
        pgn: row.pgn,
        turn,
        whiteTimeMs: turn === 'white' ? 0 : row.white_time_ms,
        blackTimeMs: turn === 'black' ? 0 : row.black_time_ms,
        incrementMs: row.increment_ms,
        expectedVersion: row.version,
        status: 'timeout',
        winner: turn === 'white' ? 'black' : 'white',
        drawReason: `${turn === 'white' ? 'White' : 'Black'} ran out of time`,
        lastMove: null,
      })
    } catch (error: unknown) {
      if (error instanceof StaleGameVersionError) {
        const fresh = await readGame(row.room_id)
        if (fresh) return fresh
      }
      throw error
    }
  }

  /**
   * Records the Maia bot's move.
   *
   * The bot has no session of its own, so this reuses the human's token and acts as
   * the bot's colour. That is only allowed in a game that was created against the
   * bot: in any other room this would be a way to move the opponent's pieces, which is
   * the whole reason a seat is normally protected by a token the opponent never sees.
   *
   * The move still goes through the same validation as a human's. The browser chose
   * it, so it is untrusted input, and a bug in the model must not be able to produce
   * an illegal position.
   */
  async makeBotMove(input: {
    roomId: string
    token: string
    from: string
    to: string
    promotion?: 'q' | 'r' | 'b' | 'n'
  }): Promise<RoomSnapshot> {
    const session = await requireSession(input.roomId, input.token)
    const row = await readGame(input.roomId)
    if (!row) {
      throw new ChessApiError(404, 'ROOM_NOT_FOUND', 'Room not found.')
    }
    if (!row.opponent_is_bot) {
      throw new ChessApiError(403, 'NOT_A_BOT_GAME', 'This game has no bot opponent.')
    }
    if (row.status !== 'active') {
      return this.hydrate(row)
    }
    const botColor: PlayerColor =
      row.white_player_id === session.player_id ? 'black' : 'white'
    if ((row.turn as PlayerColor) !== botColor) {
      throw new ChessApiError(409, 'NOT_BOT_TURN', "It is not the bot's turn.")
    }

    return this.makeMove({ ...input, actingColor: botColor })
  }

  async makeMove(input: {
    roomId: string
    token: string
    from: string
    to: string
    promotion?: 'q' | 'r' | 'b' | 'n'
    /** Set when a caller has already established which seat it is acting for. */
    actingColor?: PlayerColor
  }): Promise<RoomSnapshot> {
    // Neither read depends on the other, and each costs a Supabase round trip, so
    // they are issued together. `allSettled` keeps the session error authoritative:
    // a rejected token must surface before the room is known to exist.
    const [sessionOutcome, rowOutcome] = await Promise.allSettled([
      requireSession(input.roomId, input.token),
      readGame(input.roomId),
    ])
    if (sessionOutcome.status === 'rejected') throw sessionOutcome.reason
    if (rowOutcome.status === 'rejected') throw rowOutcome.reason
    const session = sessionOutcome.value
    const row = rowOutcome.value
    if (!row) {
      throw new ChessApiError(404, 'ROOM_NOT_FOUND', 'Room not found.')
    }

    // The bot acts with the human's token, so its colour comes from the caller rather
    // than from the session, and the seat check is skipped: in that path the session
    // legitimately belongs to the other side. Every rule below still applies.
    const color = input.actingColor ?? requiredColor(session.color)
    if (input.actingColor === undefined) {
      assertPlayerMayAct(row, session.player_id, color)
    }

    // The side to move must be the caller, and its clock must still be alive.
    // Both checks were present in the in-memory store and are part of the contract.
    if ((row.turn as PlayerColor) !== color) {
      throw new ChessApiError(403, 'NOT_YOUR_TURN', 'It is not your turn.')
    }
    // A flag runs on until someone acts on it, so the timeout has to be recorded
    // here rather than just reported. Without this write the room would stay
    // `active` forever and the opponent would never be told they won.
    const preClocks = this.clocksAfterMove(row, color, Date.now())
    if (preClocks.timedOut) {
      const winner: PlayerColor = color === 'white' ? 'black' : 'white'
      const finished = await finishGame({
        roomId: input.roomId,
        winner,
        status: 'timeout',
        drawReason: `${color === 'white' ? 'White' : 'Black'} ran out of time`,
      })
      await this.recordRating(input.roomId, winner)
      if (finished) {
        throw new ChessApiError(
          409,
          'TIMEOUT',
          `Time is up. ${winner === 'white' ? 'White' : 'Black'} wins.`,
          { snapshot: await this.hydrate(finished) }
        )
      }
      throw new ChessApiError(409, 'TIMEOUT', 'Current player lost on time.')
    }

    // The opening window closed before anybody played. The game is over as an
    // abort before the move is even considered, so this is checked ahead of the
    // legality work: accepting the move would hand out a game that both sides
    // already agreed, by sitting still, not to play.
    const aborted = await this.settleExpiredFirstMove(row)
    if (aborted.row.status !== 'active') {
      throw new ChessApiError(
        409,
        'GAME_ABORTED',
        'The game was abandoned because neither side made the first move.',
        { snapshot: await this.hydrate(aborted.row, aborted.firstMove) }
      )
    }

    const chess = new Chess()
    try {
      chess.load(row.fen)
    } catch {
      throw new ChessApiError(500, 'INVALID_STATE', 'Stored position could not be loaded.')
    }

    let move: Move
    try {
      move = chess.move({
        from: input.from,
        to: input.to,
        promotion: input.promotion ?? 'q',
      })
    } catch {
      throw new ChessApiError(400, 'INVALID_MOVE', 'Illegal move.')
    }

    const now = Date.now()
    const clocks = this.clocksAfterMove(row, color, now)
    const outcome = resolveOutcome(chess)

    const updated = await applyGameMove({
      roomId: input.roomId,
      from: move.from,
      to: move.to,
      san: move.san,
      piece: `${move.color}${move.piece}` as PieceCode,
      fen: chess.fen(),
      pgn: chess.pgn(),
      turn: normalizeColor(chess.turn()),
      winner: outcome.winner,
      drawReason: outcome.drawReason,
      lastMove: { from: move.from, to: move.to, san: move.san },
      whiteTimeMs: clocks.whiteTimeMs,
      blackTimeMs: clocks.blackTimeMs,
      incrementMs: row.increment_ms,
      expectedVersion: row.version,
      status: outcome.status,
      // A move declines a pending draw offer, matching the in-memory rules.
      clearDrawOffer: true,
    })

    // A game can also end on the board itself: checkmate, stalemate, insufficient
    // material, threefold repetition or the fifty-move rule. Without this the most
    // ordinary way a game finishes would award nothing to either player, because
    // only the timeout, resignation and agreed-draw paths were rating results.
    if (outcome.status !== 'active') {
      const result = outcome.winner ?? 'draw'
      await this.recordRating(input.roomId, result)
    }

    return this.hydrate(updated)
  }

  async abortFirstMove(input: { roomId: string; token: string }): Promise<RoomSnapshot> {
    const session = await requireSession(input.roomId, input.token)
    const row = await readGame(input.roomId)
    if (!row) {
      throw new ChessApiError(404, 'ROOM_NOT_FOUND', 'Room not found.')
    }
    if (row.status !== 'active') {
      return this.hydrate(row)
    }
    await abortFirstMoveByPlayer(input.roomId, session.player_id)
    const finished = await readGame(input.roomId)
    return this.hydrate(finished ?? row)
  }

  async resign(input: { roomId: string; token: string }): Promise<RoomSnapshot> {
    const session = await requireSession(input.roomId, input.token)
    const row = await readGame(input.roomId)
    if (!row) {
      throw new ChessApiError(404, 'ROOM_NOT_FOUND', 'Room not found.')
    }
    if (row.status !== 'active') {
      return this.hydrate(row)
    }
    const color = requiredColor(session.color)

    // If nobody has made the first move yet (opening not complete), treating a
    // resignation as abandoning the opening keeps the result unrated and avoids
    // penalising a player for leaving before the game actually starts.
    const moves = await readGameMoves(input.roomId)
    if (moves.length < 2) {
      await abortFirstMoveByPlayer(input.roomId, session.player_id)
      const finished = await readGame(input.roomId)
      return this.hydrate(finished ?? row)
    }

    assertPlayerMayAct(row, session.player_id, color)

    const winner: PlayerColor = color === 'white' ? 'black' : 'white'
    const finished = await finishGame({
      roomId: input.roomId,
      winner,
      // chess-room.tsx renders a checkmate whose drawReason contains "resigned"
      // as a resignation message, so both fields must be set that way.
      drawReason: `${session.player_name} resigned`,
      status: 'checkmate',
    })
    await this.recordRating(input.roomId, winner)
    return this.hydrate(finished ?? row)
  }

  async offerDraw(input: { roomId: string; token: string; accept: boolean }): Promise<RoomSnapshot> {
    const session = await requireSession(input.roomId, input.token)
    const row = await readGame(input.roomId)
    if (!row) {
      throw new ChessApiError(404, 'ROOM_NOT_FOUND', 'Room not found.')
    }
    const color = requiredColor(session.color)
    assertPlayerMayAct(row, session.player_id, color)

    if (!input.accept) {
      const offer = {
        fromPlayerId: session.player_id,
        fromPlayerName: session.player_name,
      }
      const updated = await setGameOffer({
        roomId: input.roomId,
        kind: 'draw',
        offer,
        expectedVersion: row.version,
      })
      return this.hydrate(updated)
    }

    const current = (row.draw_offer ?? null) as { fromPlayerId?: string } | null
    if (!current?.fromPlayerId || current.fromPlayerId === session.player_id) {
      throw new ChessApiError(400, 'NO_DRAW_OFFER', 'There is no draw offer to accept.')
    }

    const finished = await finishGame({
      roomId: input.roomId,
      drawReason: 'Draw by agreement',
      status: 'draw',
    })
    await this.recordRating(input.roomId, 'draw')
    return this.hydrate(finished ?? row)
  }

  async offerRematch(input: { roomId: string; token: string }): Promise<RoomSnapshot> {
    const session = await requireSession(input.roomId, input.token)
    const row = await readGame(input.roomId)
    if (!row) {
      throw new ChessApiError(404, 'ROOM_NOT_FOUND', 'Room not found.')
    }
    const color = requiredColor(session.color)
    assertPlayerMayRematch(row, session.player_id, color)

    const offer = {
      fromPlayerId: session.player_id,
      fromPlayerName: session.player_name,
      timeControlMs: row.time_control_ms,
      incrementMs: row.increment_ms,
    }
    const updated = await setGameOffer({
      roomId: input.roomId,
      kind: 'rematch',
      offer,
      expectedVersion: row.version,
    })
    return this.hydrate(updated)
  }

  /**
   * Both players are seated and both session tokens are re-pointed inside a single
   * SQL transaction, so neither side can observe a half-created rematch room.
   * Colours swap: whoever accepted takes white.
   */
  async acceptRematch(input: {
    roomId: string
    token: string
  }): Promise<{ snapshot: RoomSnapshot; session: RoomSession }> {
    const session = await requireSession(input.roomId, input.token)
    const row = await readGame(input.roomId)
    if (!row) {
      throw new ChessApiError(404, 'ROOM_NOT_FOUND', 'Room not found.')
    }

    // The accepting side must hold a seat, otherwise a stale token could swap the
    // room out from under two players who are both waiting for their turn.
    assertPlayerIsSeated(row, session.player_id, requiredColor(session.color))

    const offer = (row.rematch_offer ?? null) as
      | { fromPlayerId?: string; timeControlMs?: number; incrementMs?: number }
      | null
    if (!offer?.fromPlayerId || offer.fromPlayerId === session.player_id) {
      throw new ChessApiError(400, 'NO_REMATCH_OFFER', 'There is no rematch offer to accept.')
    }

    const opponentIsWhite = row.white_player_id === offer.fromPlayerId
    const opponentSlot = (opponentIsWhite ? row.white_player : row.black_player) as RoomPlayer | null
    const opponentName = opponentSlot?.name ?? 'Player'
    const opponentId = offer.fromPlayerId

    const accepterId = session.player_id
    const accepterName = session.player_name

    const nextRoomId = randomRoomId()
    const nextTimeControl = offer.timeControlMs ?? row.time_control_ms
    const nextIncrement = offer.incrementMs ?? row.increment_ms

    await acceptRematchRpc({
      oldRoomId: input.roomId,
      newRoomId: nextRoomId,
      // Accepting player takes white; the opponent who offered keeps black.
      whitePlayerId: accepterId,
      whitePlayerName: accepterName,
      blackPlayerId: opponentId,
      blackPlayerName: opponentName,
      timeControlMs: nextTimeControl,
      incrementMs: nextIncrement,
      startFen: new Chess().fen(),
    })

    // The token is unchanged: SQL re-pointed the existing session row at the new
    // room, so the caller keeps its credential and only the colour swaps.
    const snapshot = await this.getRoomSnapshot(nextRoomId)
    const nextColor: PlayerColor = snapshot.players.white?.id === accepterId ? 'white' : 'black'
    return {
      snapshot,
      session: { token: input.token, playerId: accepterId, color: nextColor, name: accepterName },
    }
  }

  /**
   * Records a report that the opponent used an engine.
   *
   * A report is never treated as evidence on its own. It is counted as a third
   * independent signal alongside the timing and rating measurements, and it only
   * matters because those two can corroborate it. A player losing to a strong
   * opponent is not evidence of anything, so the report is stored against the
   * opponent and never shown to them: telling someone they were reported would
   * let them work out who reported them.
   *
   * A spectator cannot report. There is no seat for them, and their identity is a
   * client id that any opponent could avoid reporting by.
   */
  async reportOpponent(input: {
    roomId: string
    token: string
    reason?: string
  }): Promise<{ reported: boolean }> {
    const session = await requireSession(input.roomId, input.token)
    const row = await readGame(input.roomId)
    if (!row) {
      throw new ChessApiError(404, 'ROOM_NOT_FOUND', 'Room not found.')
    }
    if (!session.color) {
      throw new ChessApiError(403, 'NOT_A_PLAYER', 'Only a player can report an opponent.')
    }
    if (row.opponent_is_bot) {
      throw new ChessApiError(
        400,
        'NOT_A_HUMAN_OPPONENT',
        'There is no opponent to report in a game against the bot.'
      )
    }

    const reporterColor = requiredColor(session.color)
    const reportedKey =
      reporterColor === 'white' ? row.black_player_id : row.white_player_id
    if (!reportedKey) {
      throw new ChessApiError(409, 'OPPONENT_LEFT', 'The other player is not in this game.')
    }

    const { submitReport } = await import('@/lib/chess/anti-cheat/reports')
    await submitReport({
      roomId: input.roomId,
      reporterKey: session.player_id,
      reportedKey,
      reason: input.reason ?? null
    })

    return { reported: true }
  }

  /**
   * Tells the caller whether they, and only they, have been warned about this game.
   *
   * The token is checked first so a player cannot read somebody else's warning by
   * asking about a room id they were not in. A spectator asking gets false rather
   * than an error: they were not warned, there is simply nothing to show, and an
   * error would make the banner look broken on every room someone watches.
   */
  async readMyWarning(input: { roomId: string; token: string }): Promise<{
    warned: boolean
    acknowledged: boolean
  }> {
    const session = await requireSession(input.roomId, input.token)
    const { readWarningForRoom } = await import('@/lib/chess/anti-cheat/notify')
    const warning = await readWarningForRoom(session.player_id, input.roomId)
    return warning ?? { warned: false, acknowledged: true }
  }

  /**
   * Records that the caller has seen their warning.
   *
   * Separate from reading it so the banner is dismissed by an explicit act rather
   * than by the page having loaded once, which would hide a warning the player
   * never actually saw.
   */
  async acknowledgeMyWarning(input: { roomId: string; token: string }): Promise<void> {
    const session = await requireSession(input.roomId, input.token)
    const { acknowledgeWarning } = await import('@/lib/chess/anti-cheat/notify')
    await acknowledgeWarning(session.player_id, input.roomId)
  }

  async sendChatMessage(input: {
    roomId: string
    token: string
    kind: ChatMessageType
    value: string
  }): Promise<RoomSnapshot> {
    const session = await requireSession(input.roomId, input.token)
    const row = await readGame(input.roomId)
    if (!row) {
      throw new ChessApiError(404, 'ROOM_NOT_FOUND', 'Room not found.')
    }

    const value = input.value.trim().slice(0, 500)
    if (!value) {
      throw new ChessApiError(400, 'INVALID_MESSAGE', 'Message cannot be empty.')
    }

    // A spectator has `color = null`; the schema column is not nullable, so they are
    // recorded as white (the "from white's side" label in the UI) while every
    // mutation stays blocked by requiredColor.
    const color = (session.color ?? 'white') as PlayerColor
    const { addGameChat } = await import('./supabase-game-store')
    await addGameChat({
      roomId: input.roomId,
      id: randomUUID(),
      senderColor: color,
      senderName: session.player_name,
      type: input.kind,
      value,
    })

    // `add_game_chat` does not bump `games.version`, and polling answers 304 when
    // the version is unchanged, so an opponent watching their own version never
    // learns a message arrived. Nudging the version is what makes chat visible to
    // the other player; the CAS keeps concurrent writers from clobbering a move.
    const { bumpGameVersion } = await import('./supabase-game-store')
    await bumpGameVersion(input.roomId, row.version)

    return this.getRoomSnapshot(input.roomId, input.token)
  }

  /**
   * Applies elapsed clock time, declaring a timeout when a side runs out.
   *
   * Only the player on move is charged, and the stored anchor is advanced to
   * `now` so the next tick charges only the new span. This mirrors
   * applyTurnClock in the in-memory store.
   */
  async tickClock(roomId: string): Promise<RoomSnapshot> {
    const row = await readGame(roomId)
    if (!row) {
      throw new ChessApiError(404, 'ROOM_NOT_FOUND', 'Room not found.')
    }
    if (row.status !== 'active' || !row.active_since) {
      return this.hydrate(row)
    }

    const now = Date.now()
    const elapsed = Math.max(0, now - new Date(row.active_since).getTime())
    const turn = row.turn as PlayerColor

    const whiteTimeMs = turn === 'white' ? Math.max(0, row.white_time_ms - elapsed) : row.white_time_ms
    const blackTimeMs = turn === 'black' ? Math.max(0, row.black_time_ms - elapsed) : row.black_time_ms
    const timedOut = (turn === 'white' ? whiteTimeMs : blackTimeMs) === 0

    const updated = await applyGameMove({
      roomId,
      from: '',
      to: '',
      san: '',
      piece: '',
      fen: row.fen,
      pgn: row.pgn,
      turn,
      whiteTimeMs,
      blackTimeMs,
      incrementMs: row.increment_ms,
      expectedVersion: row.version,
      status: timedOut ? 'timeout' : 'active',
      winner: timedOut ? (turn === 'white' ? 'black' : 'white') : null,
      drawReason: null,
      lastMove: null,
    })

    return this.hydrate(updated)
  }

  /**
   * Charges the mover for the time since the anchor and applies Fischer increment.
   * Returns the timeout decision separately because a side reaching zero must be
   * reported as a loss before any increment is granted.
   */
  private clocksAfterMove(
    row: GameRow,
    movedColor: PlayerColor,
    now: number
  ): { whiteTimeMs: number; blackTimeMs: number; timedOut: boolean } {
    const anchor = row.active_since ? new Date(row.active_since).getTime() : null
    const elapsed = anchor === null ? 0 : Math.max(0, now - anchor)

    // The side that was on move burned the time; the waiting side did not.
    let whiteTimeMs = row.white_time_ms
    let blackTimeMs = row.black_time_ms
    if (anchor !== null) {
      if (row.turn === 'white') whiteTimeMs = Math.max(0, whiteTimeMs - elapsed)
      else blackTimeMs = Math.max(0, blackTimeMs - elapsed)
    }

    const timedOut = anchor !== null && (row.turn === 'white' ? whiteTimeMs : blackTimeMs) === 0

    if (movedColor === 'white') whiteTimeMs += row.increment_ms
    else blackTimeMs += row.increment_ms

    return { whiteTimeMs, blackTimeMs, timedOut }
  }

  /**
   * Ends the game when the opening countdown has run out.
   *
   * The abort itself lives in the database so that two players whose windows
   * expire in the same instant cannot both close the room, and so a room nobody
   * is polling still gets resolved. This only reads the result back.
   *
   * Returns the finished snapshot when the game was aborted here, null when the
   * window is still open or was already dealt with.
   */
private async settleExpiredFirstMove(row: GameRow): Promise<SettledFirstMove> {
    if (row.status !== 'active') return { row, firstMove: null }

    try {
      const opening = await readFirstMoveState(row.room_id)
      // Still counting, or never counted: leave the row untouched.
      if (opening.msLeft === null && !opening.aborted) return { row, firstMove: opening }
      if (opening.msLeft !== null && opening.msLeft > 0) return { row, firstMove: opening }

      await abortExpiredFirstMoves()
      // The room just changed underneath us, so the timer read above no longer
      // describes it. Reported as absent, which makes the caller read it again.
      return { row: (await readGame(row.room_id)) ?? row, firstMove: null }
    } catch (error) {
      // The countdown is a courtesy to the players. A failure to resolve it must
      // not stop the board from loading, so the room is served as it stands.
      console.warn('[first-move] could not settle opening timer for room', row.room_id, error)
      return { row, firstMove: null }
    }
  }

  private async hydrate(row: GameRow, preloadedFirstMove?: FirstMoveState | null): Promise<RoomSnapshot> {
    // Read-only here: resolving an expired countdown is the job of
    // settleExpiredFirstMove, which runs before hydrate is reached on the read and
    // move paths. This just reports whatever state the room is in.
    //
    // All three reads depend only on the row already in hand, and a Supabase
    // round trip costs a few hundred milliseconds, so they are issued together
    // rather than in sequence: waiting on moves+chat first and only then asking
    // for the timer added a whole extra round trip to every snapshot the poll
    // and the move response returned.
    const [moves, chat, firstMove] = await Promise.all([
      readGameMoves(row.room_id),
      readGameChat(row.room_id),
      row.status === 'active'
        ? preloadedFirstMove ??
          readFirstMoveState(row.room_id).catch(() => NO_FIRST_MOVE_TIMER)
        : NO_FIRST_MOVE_TIMER,
    ])
    const parts = gameRowToSnapshotParts(row)

    return {
      roomId: row.room_id,
      ...parts,
      moves: moves.map(toMoveEntry),
      chatMessages: chat.map(toChatMessage),
      firstMove,
      createdAt: new Date(row.created_at).getTime(),
      updatedAt: new Date(row.updated_at).getTime(),
    }
  }
}

function normalizeColor(turn: 'w' | 'b'): PlayerColor {
  return turn === 'w' ? 'white' : 'black'
}

function requireAdmin() {
  const admin = getSupabaseAdmin()
  if (!admin) {
    throw new ChessApiError(
      503,
      'PERSISTENCE_UNAVAILABLE',
      'Game storage is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.'
    )
  }
  return admin
}

async function insertSession(input: {
  token: string
  roomId: string
  playerId: string
  playerName: string
  color: PlayerColor
  clientId?: string
}): Promise<void> {
  const admin = requireAdmin()
  const { error } = await admin.rpc('create_game_session', {
    p_token: input.token,
    p_room_id: input.roomId,
    p_player_id: input.playerId,
    p_player_name: input.playerName,
    p_color: input.color,
    p_client_id: input.clientId ?? '',
  })
  if (error) {
    throw new ChessApiError(503, 'SESSION_FAILED', 'Could not start the game session.')
  }
}

async function requireSession(roomId: string, token: string): Promise<GameSessionRow> {
  const admin = requireAdmin()
  const { data, error } = await admin.rpc('resolve_game_session', {
    p_room_id: roomId,
    p_token: token,
  })
  if (error || !data) {
    throw new ChessApiError(401, 'UNAUTHORIZED', 'Game session is not valid.')
  }
  return data as unknown as GameSessionRow
}

/**
 * The outcome of settling an opening countdown against a room row.
 *
 * `firstMove` carries the timer state that settling already had to read, so the
 * snapshot can reuse it instead of paying a second round trip for the same answer.
 * It is `null` when settling did not read it, or when the room changed underneath
 * the read and the value is no longer trustworthy.
 */
interface SettledFirstMove {
  row: GameRow
  firstMove: FirstMoveState | null
}

interface GameSessionRow {
  token_hash: string
  room_id: string
  player_id: string
  player_name: string
  color: PlayerColor | null
  client_id: string
}

function requiredColor(color: PlayerColor | null): PlayerColor {
  if (!color) {
    throw new ChessApiError(403, 'SPECTATOR', 'Spectators cannot act in this room.')
  }
  return color
}

function assertPlayerIsSeated(row: GameRow, playerId: string, color: PlayerColor): void {
  const seated = color === 'white' ? row.white_player_id : row.black_player_id
  if (seated !== playerId) {
    throw new ChessApiError(403, 'NOT_A_PLAYER', 'You are not a player in this room.')
  }
}

/**
 * Authorises a turn-taking action: the caller must hold the seat and the game must
 * still be running.
 */
function assertPlayerMayAct(row: GameRow, playerId: string, color: PlayerColor): void {
  assertPlayerIsSeated(row, playerId, color)
  if (row.status === 'waiting') {
    throw new ChessApiError(409, 'ROOM_NOT_ACTIVE', 'The game has not started yet.')
  }
  if (row.status !== 'active') {
    throw new ChessApiError(409, 'GAME_FINISHED', 'This game is already over.')
  }
}

/**
 * A rematch may only be offered once the game is over, and by a seated player.
 *
 * This is deliberately not `assertPlayerMayAct`: that guard rejects terminal states,
 * which would make rematch impossible exactly when it is wanted.
 */
function assertPlayerMayRematch(row: GameRow, playerId: string, color: PlayerColor): void {
  assertPlayerIsSeated(row, playerId, color)
  if (row.status !== 'checkmate' && row.status !== 'draw' && row.status !== 'timeout') {
    throw new ChessApiError(409, 'GAME_NOT_FINISHED', 'A rematch can only be offered after the game ends.')
  }
}

/**
 * Claims a seat, retrying when the version moved underneath the read.
 *
 * Two players joining the same one-seat room at the same moment is normal, not an
 * error: exactly one must win, and the other should either take the second seat
 * or be told the room is full. Retrying is safe because the seat claim itself is
 * version-guarded in SQL, so a retry can never double-seat the same player.
 */
async function seatPlayer(input: {
  roomId: string
  playerId: string
  playerName: string
  attempts?: number
}): Promise<PlayerColor> {
  const attempts = input.attempts ?? 3

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const current = await readGame(input.roomId)
    if (!current) {
      throw new ChessApiError(404, 'ROOM_NOT_FOUND', 'Room not found.')
    }
    if (current.status !== 'waiting') {
      throw new RoomFullError()
    }
    if (current.white_player_id === input.playerId) return 'white'
    if (current.black_player_id === input.playerId) return 'black'
    if (current.white_player_id !== null && current.black_player_id !== null) {
      throw new RoomFullError()
    }

    const color: PlayerColor = current.white_player_id === null ? 'white' : 'black'
    try {
      await joinGame({
        roomId: input.roomId,
        playerId: input.playerId,
        playerName: input.playerName,
        expectedVersion: current.version,
      })
      return color
    } catch (error) {
      // Someone else committed first: re-read and try again.
      if (error instanceof StaleGameVersionError && attempt < attempts - 1) {
        continue
      }
      throw error
    }
  }

  throw new RoomFullError()
}

function toMoveEntry(row: {
  from_square: string
  to_square: string
  san: string
  piece: string | null
  created_at: string
  white_time_ms: number
  black_time_ms: number
  ply: number
}): MoveHistoryEntry {
  return {
    from: row.from_square,
    to: row.to_square,
    san: row.san,
    piece: (row.piece ?? 'wp') as PieceCode,
    createdAt: new Date(row.created_at).getTime(),
    whiteTimeMs: row.white_time_ms,
    blackTimeMs: row.black_time_ms,
  }
}

function toChatMessage(row: {
  id: string
  sender_color: string
  sender_name: string
  type: string
  value: string
  created_at: string
}): ChatMessage {
  return {
    id: row.id,
    senderColor: row.sender_color as PlayerColor,
    senderName: row.sender_name,
    type: (row.type as ChatMessageType) ?? 'text',
    value: row.value,
    createdAt: new Date(row.created_at).getTime(),
  }
}

function randomRoomId(): string {
  return randomUUID().replace(/-/g, '').slice(0, 10)
}

/**
 * Atomically finds and seats an open room. Doing the SELECT and the UPDATE in one
 * function is what stops two seekers from both reading the same waiting room.
 */
async function claimWaitingRoom(input: {
  playerId: string
  playerName: string
  timeControlMs: number
  incrementMs: number
  matchAnyTimeControl: boolean
  excludeRoomId?: string
  clientId?: string
  playerRating?: number | null
}): Promise<{ roomId: string; color: PlayerColor } | null> {
  const admin = requireAdmin()
  const { data, error } = await admin.rpc('claim_waiting_room', {
    p_player_id: input.playerId,
    p_player_name: input.playerName,
    p_time_control_ms: input.timeControlMs,
    p_increment_ms: input.incrementMs,
    p_match_any_time_control: input.matchAnyTimeControl,
    p_exclude_room_id: input.excludeRoomId ?? null,
    // Skipping the caller's own rooms has to happen inside the locked scan, or
    // two simultaneous retries can both pass a service-level check.
    p_client_id: input.clientId || null,
    // Lets the queue prefer an opponent of similar strength instead of whoever
    // happened to queue first.
    p_player_rating: input.playerRating ?? null,
  })
  if (error) {
    throw new ChessApiError(503, 'MATCH_FAILED', 'Could not join the matchmaking queue.')
  }
  const row = (data ?? []) as unknown as {
    out_room_id: string
    out_version: number
    out_color: PlayerColor
    out_status: string
  }[]
  const claim = row[0]
  if (!claim) return null
  return { roomId: claim.out_room_id, color: claim.out_color }
}

/**
 * Seats both players in a fresh room and repoints both session tokens in one
 * transaction. Splitting this across the route would let one client see a rematch
 * room where the other player is not yet seated.
 */
async function acceptRematchRpc(input: {
  oldRoomId: string
  newRoomId: string
  whitePlayerId: string
  whitePlayerName: string
  blackPlayerId: string
  blackPlayerName: string
  timeControlMs: number
  incrementMs: number
  startFen: string
}): Promise<void> {
  const admin = requireAdmin()
  const { error } = await admin.rpc('accept_rematch', {
    p_old_room_id: input.oldRoomId,
    p_new_room_id: input.newRoomId,
    p_white_player_id: input.whitePlayerId,
    p_white_player_name: input.whitePlayerName,
    p_black_player_id: input.blackPlayerId,
    p_black_player_name: input.blackPlayerName,
    p_time_control_ms: input.timeControlMs,
    p_increment_ms: input.incrementMs,
    p_start_fen: input.startFen,
  })
  if (error) {
    throw new ChessApiError(503, 'REMATCH_FAILED', 'Could not start the rematch.')
  }
}

export function getSupabaseRoomService(): SupabaseRoomService {
  const globalForService = globalThis as unknown as { supabaseRoomService?: SupabaseRoomService }
  globalForService.supabaseRoomService ??= new SupabaseRoomService()
  return globalForService.supabaseRoomService
}

export { StaleGameVersionError, RoomFullError }
