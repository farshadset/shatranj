import { createHash, randomUUID } from "crypto";
import { Chess, type Move } from "chess.js";
import {
  RoomFullError,
  StaleGameVersionError,
  LobbyRequestExpiredError,
  abandonWaitingRoom,
  abortExpiredFirstMoves,
  abortFirstMoveByPlayer,
  applyGameMove,
  applyRatedResult,
   clientHoldsSeat,
  readSessionPresence,
  closePreviousBotGames,
  closePrivateWaitingRooms,
  createGame,
  findClientLobbyRoomIds,
  findClientOpenGame,
  findClientQueueRoomIds,
  findClientWaitingRoomIds,
  readRoomHostClientId,
  finishGame,
  gameRowToSnapshotParts,
  handOffSessionTokens,
  joinGame,
  listLobbyGames,
  readFirstMoveState,
  normalizeSeatKey,
  readGame,
  readGameClock,
  readRating,
  readSeatRatingKeys,
  readGameChat,
  readGameMoves,
  readSessionTokenHashes,
  setGameOffer,
  NO_FIRST_MOVE_TIMER,
  type FirstMoveState,
  type GameRow,
} from "./supabase-game-store";
import { notifyRoomChanged } from "@/lib/chess/realtime-notify";
import { withdrawLobbyAdvertisements, withdrawQueueTickets } from "@/lib/chess/lobby-presence";
import { CHAT_BLOCKED_MESSAGE, filterChatText, NAME_BLOCKED_MESSAGE } from "@/lib/moderation/chat-filter";
import { recordModerationBlock } from "@/lib/moderation/events";
import { readActivePlayBan } from "@/lib/chess/anti-cheat/fair-play";
import { seatLag, recordSeatLag, opponentLag, startDisconnectSweeper } from "./connection-lag";
import { planLagRefund, commitLagRefund } from "./lag-compensation";
import {
  applyLiveMove,
  drainLiveClock,
  dropLiveRoom,
  flushLiveRoom,
  getLiveRoom,
  maybeReconcileLiveRow,
  liveChatRows,
  liveMoveEntries,
  rememberLiveChat,
  seedLiveRoom,
  type LiveRoom,
} from "./live-room-overlay";
import { unratedReason } from "@/lib/chess/rated-result";
import { dbClockNow } from "./db-clock";
import { chessFromStoredGame } from "./stored-position";
import { getSupabaseAdmin } from "@/lib/profile/supabase-persistence";
import type {
  ChatMessage,
  ChatMessageType,
  MoveHistoryEntry,
  PieceCode,
  PlayerColor,
  RoomPlayer,
  RoomSession,
  RoomSnapshot,
  LobbyGame,
} from "./types";
import { ChessApiError } from "./api-error";
import { REMATCH_OFFER_TTL_MS, DRAW_OFFER_DECLINE_LIMIT } from "./types";

/**
 * How long a seat may be unheard of before its player counts as gone.
 *
 * A session rewrites `last_seen_at` on every poll it makes, so a page that is
 * still on the room reports in every few seconds. Beyond this window — a page
 * closed, navigated away, or left in the background for many minutes — the seat
 * has nobody behind it to press بله or خیر.
 */
const OPPONENT_ABSENT_MS = 45_000;

/**
 * A waiting room can stop waiting because a game started or because it was
 * abandoned. The client follows the room itself, so the message only states the
 * fact; it must not tell the reader to refresh a page that can already recover.
 */
const SEARCH_NOT_WAITING_MESSAGE = "این جست‌وجو دیگر در حال انتظار نیست.";

/**
 * How old a waiting host's presence may be before their row stops being
 * joinable. Kept equal to claim_waiting_room's window in SQL: the page polls
 * every few seconds, and a browser that left must stop offering a game almost
 * at once rather than starting one against an empty chair.
 */
const WAITING_HOST_PRESENT_MS = 15_000;

/**
 * A click can already be on the wire when the prompt's own timer hides it, so the
 * server answers accepts with a second of slack past the client's dead line. Not
 * on the client — the prompt really must disappear at 15s — only here, so a
 * legitimate بله is never refused for being a few hundred milliseconds late.
 */
const EXPIRED_ACCEPT_GRACE_MS = 1_000;
import { getBotDisplayName, getBotTier } from "./bot-ladder";
import { resolveOutcome, type MoveOutcome } from "./outcome";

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
/**
 * How long a matchmaking ticket stays redeemable.
 *
 * This is the whole window a player gets to be found, and it is the number the
 * room page counts down. It lives here rather than in the browser because the
 * browser's copy is only ever a display: the queue is the database, so the
 * authority over when a player stops being matchable has to be the same code that
 * puts them in the queue.
 *
 * It was fifteen seconds, on the argument that the queue answers itself — two
 * people pressing play at the same moment find each other inside it. It did not
 * hold: on a site this size people rarely arrive within the same fifteen seconds,
 * and the queue's own record showed one guest alone in it for ten minutes while
 * the other kept cycling through the same expired window. A minute is what two
 * people opening the page around the same time actually need, and the page
 * re-queues them automatically when the ticket lapses, so the window is the first
 * chance to be found rather than the only one. The panel keeps offering retry,
 * share and the bot for the whole search, not just after it has failed.
 *
 * Five minutes now: a minute made the search restart itself (and its countdown)
 * every minute for somebody who was simply waiting, which reads as churn rather
 * than patience. The ticket is still a window, not an eternity, so a page that
 * walked away leaves a room the sweep can collect.
 *
 * The tests keep the old minute: playwright.config.ts starts the dev server with
 * MATCHMAKING_TICKET_SECONDS=60, so the specs that watch a ticket lapse (and wait
 * ~110 seconds for it) stay quick. Any code that assumes "a minute" is therefore
 * wrong in production and right only under tests - read the window from the room
 * snapshot instead.
 */
export const MATCHMAKING_TICKET_SECONDS = (() => {
  const fromEnv = Number(process.env.MATCHMAKING_TICKET_SECONDS ?? "");
  return Number.isFinite(fromEnv) && fromEnv >= 5 ? Math.floor(fromEnv) : 300;
})();

/**
 * The instant a matchmaking ticket minted now lapses, as an ISO timestamp.
 *
 * Sent to Postgres rather than added to a number there, so the deadline is
 * stamped against the same clock that decides whether it has passed. Comparing
 * against a time computed on the serverless instance would put the queue's idea
 * of now at the mercy of wherever that request happened to be scheduled.
 */
function matchmakingTicketDeadline(): string {
  return new Date(Date.now() + MATCHMAKING_TICKET_SECONDS * 1000).toISOString();
}

/**
 * How long a game published to the lobby stays on offer.
 *
 * Long enough for somebody who is mid-game to finish it and then come and look, short
 * enough that a request nobody ever answers is not still listed tomorrow. The quick-match
 * ticket is a minute because that queue is answering itself — somebody is always
 * arriving — and this list is not, so the number is much longer and is still a number:
 * a lobby row with no deadline is a row that is still there next week.
 */
export const LOBBY_REQUEST_TTL_SECONDS = 180;

/**
 * How long a correspondence game stays on offer, given how long the game itself is.
 *
 * Proportional rather than a single number, and the reasoning is the shape of the
 * pool. A flat fortnight sounds generous and is in practice the slowest way to fill a
 * lobby: a one-day game advertised for a fortnight is an advertisement that outlives
 * the game it is advertising by a factor of fourteen, and every one of those days it
 * is a row the lobby read has to walk past. The waiting-lobby corpus is the number of
 * offers published per day multiplied by how long each one sits there, so what the
 * corpus is made of is the *average* window — and the average correspondence pool is
 * a day or three, not a fortnight.
 *
 * So: twice the length of the game, which is long enough that somebody who opens the
 * tab tomorrow still sees it, and short enough that a game nobody answered in a
 * reasonable while stops being an advertisement. Bounded at both ends — three days
 * under, so a one-day game is not a game that has to be joined the same afternoon, and
 * fourteen over, which is the longest game on offer.
 */
const CORRESPONDENCE_REQUEST_FLOOR_SECONDS = 3 * 24 * 60 * 60;
const CORRESPONDENCE_REQUEST_CEILING_SECONDS = 14 * 24 * 60 * 60;

/**
 * The instant a published correspondence game lapses.
 *
 * The same column as the two shorter windows above, and for the same reason it is safe:
 * the row's own deadline is what the sweep and `join_game` read, so a longer one simply
 * takes longer to come due.
 *
 * `timeControlMs` is the game's own clock rather than the pool it came from, so a room
 * reached by the API rather than by a tile is given the same window as one reached by
 * the tile.
 */
function correspondenceRequestDeadline(timeControlMs: number): string {
  const twiceTheGame = Math.round((timeControlMs / 1000) * 2);
  const seconds = Math.min(
    CORRESPONDENCE_REQUEST_CEILING_SECONDS,
    Math.max(CORRESPONDENCE_REQUEST_FLOOR_SECONDS, twiceTheGame),
  );
  return new Date(Date.now() + seconds * 1000).toISOString();
}

/**
 * The instant a lobby request minted now lapses, as an ISO timestamp.
 *
 * Written to the same column as the matchmaking ticket, which is safe because the two
 * are told apart by `matchmaking_open`, and a published game never sets it. Stamped here
 * for the same reason as the ticket: the deadline is compared against Postgres's clock,
 * not against whichever instance happened to serve the request.
 */
function lobbyRequestDeadline(): string {
  return new Date(Date.now() + LOBBY_REQUEST_TTL_SECONDS * 1000).toISOString();
}

/**
 * Refuses to open another game while this client already holds one.
 *
 * A browser can only watch one room, so a second waiting room or a second live
 * game leaves the first one playing against nobody: the queue hands its seat to
 * a stranger who then sits opposite an empty chair, and the sweep has to clean
 * up a game that never was one. This holds for every kind of game - the
 * correspondence lobby is not an exception - and it is checked after the
 * caller's own replacements (a new lobby advertisement replaces the old one),
 * so asking again in the same lobby is not refused by the row it replaces.
 */
async function refuseSecondOpenGame(clientId: string | undefined): Promise<void> {
  if (!clientId) return;
  const open = await findClientOpenGame(clientId);
  // Waiting requests are withdrawn by the caller before this runs - a new
  // game supersedes an old search. What can remain is a running game, which
  // cannot be cancelled and must not be doubled: its seat is a real game the
  // player has to finish (or resign from) first.
  if (!open || open.status !== "active") return;
  throw new ChessApiError(
    409,
    "ALREADY_IN_GAME",
    "شما در حال یک بازی فعال هستید؛ اول آن را تمام کنید.",
    {
      details: {
        roomId: open.roomId,
        status: open.status,
        correspondence: open.correspondence,
      },
    },
  );
}

interface QuickMatchInput {
  name: string;
  timeControlMs: number;
  incrementMs: number;
  matchAnyTimeControl: boolean;
  excludeRoomId?: string;
  abandonRoomId?: string;
  clientId?: string;
}

interface QuickMatchResult {
  snapshot: RoomSnapshot;
  session: RoomSession;
  matchedRoom: boolean;
}

export class SupabaseRoomService {
  /**
   * Refuses a banned identity before a room is made or joined.
   *
   * A ban is an administrative decision recorded in `online_play_bans`; this is
   * the only place it is enforced for online play. A failed read lets the player
   * through rather than locking everyone out when the table cannot be read.
   */
  private async assertNotPlayBanned(clientId: string | null | undefined): Promise<void> {
    const playerKey = normalizeSeatKey(clientId);
    if (!playerKey) return;
    let ban: Awaited<ReturnType<typeof readActivePlayBan>> = null;
    try {
      ban = await readActivePlayBan(playerKey);
    } catch (error) {
      console.warn("[fair-play] could not read the play ban", error);
      return;
    }
    if (!ban) return;
    const until = ban.until.toLocaleDateString("fa-IR");
    throw new ChessApiError(
      403,
      "PLAY_BANNED",
      `بازی آنلاین برای این حساب تا ${until} مسدود شده است. برای اعتراض به /appeal بروید.`,
    );
  }

  async createRoom(input: {
    name: string;
    timeControlMs: number;
    incrementMs: number;
    clientId?: string;
    /**
     * Invite rooms default to closed. Only a room created because somebody asked
     * to be matched should be offered to the matchmaking queue.
     */
    matchmakingOpen?: boolean;
    /**
     * Marks the second seat as the Maia bot instead of waiting for a stranger. Bot games
     * are never rated: the bot's moves are produced in the player's own browser, so
     * there is no opponent rating that a result could honestly be attributed to.
     */
    botLevelId?: string;
    /**
     * Lists this waiting game publicly, so any visitor may take the second seat from
     * the lobby tab.
     *
     * Not the same as `matchmakingOpen`: a lobby game is entered by a person who picks
     * it out of a list, so it carries no ticket and no deadline of its own making. It
     * is however claimable by the quick-match queue (see 006_claim_can_match_lobby.sql):
     * a player searching from the retry buttons plays against a published waiter with
     * the exact same clock, which is the thing the lobby host is waiting for anyway.
     *
     * It does carry a window — `LOBBY_REQUEST_TTL_SECONDS`, or one scaled to the length
     * of the game for one played over days — because a row nobody ever clicks is not
     * waiting for an opponent, it is just left there. The two never overlap: the queue
     * scan requires `matchmakingOpen`, which this never sets.
     */
    lobbyOpen?: boolean;
    /**
     * A game played over days rather than minutes.
     *
     * Puts the game in the correspondence lobby instead of the fast one, gives it the
     * window a game measured in days is on offer for, and keeps the two lists from
     * withdrawing each other when the same player asks twice. Honoured only alongside
     * `lobbyOpen`: a correspondence game nobody is waiting for is a private room, and a
     * private room has no deadline because it is waiting for whoever follows the link.
     */
    correspondence?: boolean;
    /**
     * A waiting room this client created and is now giving up, so that switching to
     * the bot does not leave the abandoned search behind in the queue where the same
     * player could be matched into it later. Only honoured before the new room is
     * created, and only for a room the caller actually owns.
     */
    abandonRoomId?: string;
  }): Promise<{ snapshot: RoomSnapshot; session: RoomSession }> {
    const name = input.name.trim();
    if (name.length < 2) {
      throw new ChessApiError(
        400,
        "INVALID_NAME",
        "Player name must be at least 2 characters.",
      );
    }
    await assertAllowedPlayerName(name, input.clientId);
    await this.assertNotPlayBanned(input.clientId);

    // Released first: if this fails, the caller is left where they were rather than
    // in two rooms at once, with only the original one still queued.
    //
    // Checked, for the same reason quickMatch checks it. "I am still searching" is
    // a claim about a snapshot the caller may be holding from before an opponent
    // arrived, and starting a bot game on a stale claim would pull the player out
    // of a live game without either of them noticing.
    if (input.abandonRoomId && input.clientId) {
      const released = await abandonWaitingRoom(
        input.abandonRoomId,
        input.clientId,
      );
      if (!released) {
        throw new ChessApiError(
          409,
          "ROOM_NO_LONGER_WAITING",
          SEARCH_NOT_WAITING_MESSAGE,
        );
      }
    }

    // At most one advertisement per player. Asking again replaces the previous
    // one rather than stacking a second row on top of it, because a player listed
    // twice is two chances for the same person to be handed to two strangers, and
    // from the lobby there is no way to tell which of your own rows is the current
    // one. Both lists are replaced: starting another game is what makes an old
    // advertisement dishonest, whichever tab it was posted in.
    //
    // Strict on purpose: if a row cannot be withdrawn, creating a new one anyway is the
    // one outcome the player did not ask for, so the failure is surfaced instead.
    const isCorrespondence = input.correspondence === true;
    if (input.lobbyOpen && input.clientId) {
      for (const correspondence of [false, true]) {
        for (const roomId of await findClientLobbyRoomIds(
          input.clientId,
          correspondence,
        )) {
          await abandonWaitingRoom(roomId, input.clientId);
        }
      }
    } else if (input.clientId) {
      // Any other new game (bot, friend, quick match) means the player is no
      // longer waiting in the lobby, so the advertisement is withdrawn here
      // rather than left to its deadline.
      await withdrawLobbyAdvertisements(input.clientId).catch((error: unknown) => {
        console.warn('[rooms] lobby advertisement not withdrawn:', error);
      });
    }
    // A new game supersedes every waiting request this browser had: the queue
    // ticket goes back (a ticket left behind is a seat the queue can still fill
    // while its owner is somewhere else), and the private invite link is closed
    // (the row is kept, so its friend can be told where the host went).
    if (input.clientId) {
      await withdrawQueueTickets(input.clientId).catch((error: unknown) => {
        console.warn('[rooms] queue ticket not withdrawn:', error);
      });
      await closePrivateWaitingRooms(input.clientId).catch((error: unknown) => {
        console.warn('[rooms] private waiting room not closed:', error);
      });
    }
    await refuseSecondOpenGame(input.clientId);

    const roomId = randomRoomId();
    const playerId = randomUUID();
    const token = randomUUID();
    const bot = input.botLevelId ? getBotTier(input.botLevelId) : null;

    const row = await createGame({
      roomId,
      fen: new Chess().fen(),
      timeControlMs: input.timeControlMs,
      incrementMs: input.incrementMs,
      status: "waiting",
      matchmakingOpen: input.matchmakingOpen ?? false,
      // Only a queued room carries a ticket, and only a published one carries a
      // window. A private room has no deadline because it was never looking for a
      // stranger: it is waiting for whoever follows the link, and that can take any
      // amount of time.
      matchmakingExpiresAt:
        input.matchmakingOpen === true
          ? matchmakingTicketDeadline()
          : input.lobbyOpen === true
            ? isCorrespondence
              ? correspondenceRequestDeadline(input.timeControlMs)
              : lobbyRequestDeadline()
            : null,
      opponentIsBot: bot !== null,
      // Resolved from the level here rather than passed through from the client,
      // so the number stored is the one this server considers that level to be.
      // The client's id is resolved too, but a client that sent a rating directly
      // would be storing its own claim about the bot rather than ours.
      botRating: bot?.rating ?? null,
      lobbyOpen: input.lobbyOpen ?? false,
      correspondence: isCorrespondence,
    });

    // The creator always takes white, so a room is never published as open while
    // its own session already claims a colour.
    await joinGame({
      roomId,
      playerId,
      playerName: name,
      expectedVersion: row.version,
    });
    await insertSession({
      token,
      roomId,
      playerId,
      playerName: name,
      color: "white",
      clientId: input.clientId,
    });

    if (bot) {
      // The bot takes the black seat through the same guarded path a person would,
      // so the game goes active and starts both clocks exactly as it normally would.
      const botPlayerId = randomUUID();
      await seatPlayer({
        roomId,
        playerId: botPlayerId,
        playerName: getBotDisplayName(bot),
      });
      // Choosing an opponent is the answer to "which game am I playing", so the
      // games this browser had open against other bots are now history. Done after
      // the new room exists and with it named, so the room being sent to cannot be
      // the one closed.
      if (input.clientId) {
        await closePreviousBotGames(input.clientId, roomId);
      }
    }

    return {
      snapshot: await this.getRoomSnapshot(roomId),
      session: { token, playerId, color: "white", name },
    };
  }

  /**
   * The waiting games open to anybody, newest first.
   *
   * A read, not a reservation: a row here can be taken between this call and the join
   * that follows it, and the join is where that race is settled. The cap is what keeps
   * the public list from growing without bound as finished games pile up in the same
   * table.
   *
   * `clientId` is what marks a row as the caller's own, so a player is not offered the
   * game they opened. `correspondence` chooses which of the two lists is being drawn,
   * because the two hold different games and a merged list would offer a three-day game
   * to somebody reading `10080+0` as though it were a bullet game.
   */
  /**
   * The waiting list of the lobby.
   *
   * Called without a flag it returns both lists merged: the ten-minute games
   * somebody could take this minute and the day-long games somebody will come back
   * for. One list because the player who posts a daily request expects to find it
   * under the lobby everything else waits in, and the join and expiry sweep already
   * answer for both kinds of row.
   *
   * `true` keeps the correspondence rows only for callers that still read the split.
   */
  /** Dev probe marker 1: merged lobby list reads both fast and day-long rows. */
  async listLobbyGames(
    clientId?: string,
    correspondence?: boolean,
  ): Promise<LobbyGame[]> {
    const read = (onlyDays: boolean) =>
      listLobbyGames(50, clientId ?? null, onlyDays);
    const rows =
      correspondence === true
        ? await read(true)
        : correspondence === false
          ? await read(false)
          : await Promise.all([read(false), read(true)]).then(([fast, days]) =>
              [...fast, ...days].sort((a, b) =>
                a.createdAt === b.createdAt
                  ? 0
                  : b.createdAt > a.createdAt
                    ? 1
                    : -1,
              ),
            );
    return rows.map((game) => ({
      roomId: game.roomId,
      playerName: game.playerName,
      timeControlMs: game.timeControlMs,
      incrementMs: game.incrementMs,
      createdAt: game.createdAt,
      isOwn: game.isOwn,
    }));
  }

  /**
   * Withdraws one waiting game this player published to the lobby.
   *
   * Answers `released` rather than throwing, because the two ways it comes back false
   * are not failures but outcomes the caller already has: somebody took the seat a
   * moment earlier, or the row was never the caller's to begin with. Both leave the
   * lobby in the state the cancel was meant to produce, and an error status would only
   * invite a second press on a row that is already gone.
   *
   * Ownership is decided by `abandonWaitingRoom`, never by the caller: a browser that
   * named any room it liked could delete somebody else's advertisement.
   */
  async cancelLobbyRoom(input: {
    roomId: string;
    clientId?: string;
  }): Promise<{ released: boolean }> {
    if (!input.clientId) {
      return { released: false };
    }
    return { released: await abandonWaitingRoom(input.roomId, input.clientId) };
  }

  /**
   * What a private invite link leads to now.
   *
   * `open`: the room is still waiting and the host has not moved.
   * `host-elsewhere`: the host is in another game, so the link is spent - the
   *   friend is shown where the host went instead of an empty board.
   * `gone`: nothing is left to resolve.
   *
   * Only a private waiting room (or what it became when its host moved) is
   * resolved. An active room id must never become a way to learn where its
   * players are now.
   */
  async resolveInvite(roomId: string): Promise<{
    state: "open" | "host-elsewhere" | "gone";
    hostRoomId: string | null;
  }> {
    const row = await readGame(roomId);
    if (!row) return { state: "gone", hostRoomId: null };
    const wasPrivateWaiting =
      (row.status === "waiting" &&
        !row.matchmaking_open &&
        !row.lobby_open) ||
      row.draw_reason === "aborted: host started another game";
    if (!wasPrivateWaiting) return { state: "gone", hostRoomId: null };

    const hostClientId = await readRoomHostClientId(roomId);
    const hostOpen = hostClientId ? await findClientOpenGame(hostClientId) : null;
    if (hostOpen && hostOpen.roomId !== roomId) {
      return { state: "host-elsewhere", hostRoomId: hostOpen.roomId };
    }
    if (row.status === "waiting") return { state: "open", hostRoomId: null };
    return { state: "gone", hostRoomId: null };
  }

  /**
   * Mints a read-only spectator seat in the host's current game.
   *
   * The invite link is the only credential: it names the old room, whose host
   * is resolved to the game they are in now. The session has no colour, so
   * every action in the room refuses it (`requiredColor`), and no client id,
   * so matchmaking, presence and the one-game rule never count it as a seat.
   * Its chat is hidden by `hideChatFromSpectator`.
   */
  async watchInvite(
    roomId: string,
  ): Promise<{ roomId: string; session: RoomSession } | null> {
    const invite = await this.resolveInvite(roomId);
    if (invite.state !== "host-elsewhere" || !invite.hostRoomId) return null;

    const playerId = `spectator-${randomUUID()}`;
    const token = randomUUID();
    await insertSession({
      token,
      roomId: invite.hostRoomId,
      playerId,
      playerName: "تماشاچی",
      color: null,
    });
    return {
      roomId: invite.hostRoomId,
      session: { token, playerId, color: null, name: "تماشاچی" },
    };
  }

  /**
   * Mints a read-only spectator seat in a public arena game.
   *
   * Same seat-less session as `watchInvite`: no colour, no client id, so every
   * action is refused, chat is hidden and matchmaking never counts it.
   */
  async watchRoom(
    roomId: string,
  ): Promise<{ roomId: string; session: RoomSession } | null> {
    const row = await readGame(roomId);
    if (!row) return null;
    const playerId = `spectator-${randomUUID()}`;
    const token = randomUUID();
    await insertSession({
      token,
      roomId,
      playerId,
      playerName: "تماشاچی",
      color: null,
    });
    return {
      roomId,
      session: { token, playerId, color: null, name: "تماشاچی" },
    };
  }

  async joinRoom(input: {
    roomId: string;
    name: string;
    clientId?: string;
    skipHostPresenceCheck?: boolean;
  }): Promise<{ snapshot: RoomSnapshot; session: RoomSession }> {
    const name = input.name.trim();
    if (name.length < 2) {
      throw new ChessApiError(
        400,
        "INVALID_NAME",
        "Player name must be at least 2 characters.",
      );
    }
    await assertAllowedPlayerName(name, input.clientId);
    await this.assertNotPlayBanned(input.clientId);

    // A creator cannot sit down at their own table. The lobby row is not clickable and
    // the seat is keyed on a player id minted per call rather than on the browser, so
    // without this a second tab of the same player would take the black seat in the
    // game they are already waiting in.
    if (
      input.clientId &&
      (await clientHoldsSeat(input.roomId, input.clientId))
    ) {
      throw new ChessApiError(
        409,
        "SELF_JOIN_FORBIDDEN",
        "این بازی را خودتان ساخته‌اید و نمی‌توانید به بازی خودتان بپیوندید.",
      );
    }

    // The queue already refuses a ticket whose host is no longer at the board
    // (claim_waiting_room); a lobby row is entered by a click instead, so the
    // same presence question is asked here. Correspondence is exempt: its host
    // is expected to be away for days. A row whose host left is answered like
    // any other dead row, and the sweep removes it.
    const waitingRow = await readGame(input.roomId);
    if (
      !input.skipHostPresenceCheck &&
      waitingRow?.status === "waiting" &&
      !waitingRow.correspondence &&
      !waitingRow.opponent_is_bot &&
      waitingRow.white_player_id
    ) {
      const presence = await readSessionPresence(input.roomId, waitingRow.white_player_id);
      const seenAgeMs = presence.lastSeenAt
        ? Date.now() - presence.lastSeenAt.getTime()
        : Number.POSITIVE_INFINITY;
      if (!presence.present || seenAgeMs > WAITING_HOST_PRESENT_MS) {
        throw new ChessApiError(409, "LOBBY_REQUEST_EXPIRED", "اتاق بسته شده");
      }
    }

    // Sitting down somewhere withdraws whatever this player was advertising in the
    // lobby. Left standing, their row keeps offering them for a game they are no longer
    // waiting for, and the next person to click it is seated against somebody who is
    // already in this one.
    //
    // Best effort, unlike the same sweep in createRoom: a row that will not go is a
    // cosmetic problem the player can cancel by hand, and refusing the join over it
    // would leave them in the lobby instead, which is the thing they just chose to
    // leave.
    if (input.clientId) {
      await withdrawLobbyAdvertisements(input.clientId).catch(() => {
        // Left standing, and still listed. Nothing else to do about it here.
      });
      // The queue ticket and the invite link are the same kind of claim: sitting
      // down here makes them dishonest too.
      await withdrawQueueTickets(input.clientId).catch(() => undefined);
      await closePrivateWaitingRooms(input.clientId).catch(() => undefined);
    }

    const playerId = randomUUID();
    const token = randomUUID();
    // The ways a row that was on screen a moment ago can be refused are all sentences for
    // the person who pressed it, so they are said here in their own words rather than
    // surfacing as an internal code. The verdicts themselves are not decided here —
    // the row lock and the deadline in SQL are, which is what makes them hold when two
    // people press the same row at the same instant. This is only the translation.
    let color: PlayerColor;
    try {
      color = await seatPlayer({
        roomId: input.roomId,
        playerId,
        playerName: name,
      });
    } catch (error: unknown) {
      // Two sentences for the player who pressed a row that is no longer open.
      // "Full" and "closed" rather than a reason each: from the list, a request that
      // was taken, one that ran out of time and one the sweep already removed are the
      // same event — this row is not the way into a game any more — and spelling out
      // which one it was only tells the player something they cannot act on.
      if (error instanceof LobbyRequestExpiredError) {
        throw new ChessApiError(409, "LOBBY_REQUEST_EXPIRED", "اتاق بسته شده");
      }
      if (error instanceof RoomFullError) {
        throw new ChessApiError(409, "ROOM_FULL", "اتاق پر شد");
      }
      if (error instanceof ChessApiError && error.code === "ROOM_NOT_FOUND") {
        throw new ChessApiError(404, "ROOM_NOT_FOUND", "اتاق بسته شده");
      }
      throw error;
    }

    await insertSession({
      token,
      roomId: input.roomId,
      playerId,
      playerName: name,
      color,
      clientId: input.clientId,
    });

    return {
      snapshot: await this.getRoomSnapshot(input.roomId),
      session: { token, playerId, color, name },
    };
  }

  /**
   * Finds an open room that nobody else has claimed and seats the player in it.
   * The row lock inside the matching RPC is what makes two simultaneous seekers
   * land in different rooms instead of colliding on the same seat.
   *
   * Two requests from the same browser — two tabs, or a double-submitted click —
   * are serialized here, around the whole match. They both read "this client owns
   * no room" otherwise, and the SQL guards only narrow that race: one request can
   * claim while the other sits between createRoom and joinGame, or both can open
   * a ticket. The lock is keyed on the client and deliberately not taken inside
   * createRoom, which this method calls, because that would deadlock.
   */
  async quickMatch(input: QuickMatchInput): Promise<QuickMatchResult> {
    return withQuickMatchLock(input.clientId, () => this.runQuickMatch(input));
  }

  private async runQuickMatch(input: QuickMatchInput): Promise<QuickMatchResult> {
    const name = input.name.trim();
    if (name.length < 2) {
      throw new ChessApiError(
        400,
        "INVALID_NAME",
        "Player name must be at least 2 characters.",
      );
    }
    await assertAllowedPlayerName(name, input.clientId);
    await this.assertNotPlayBanned(input.clientId);

    const playerId = randomUUID();

    // The browser's own tokens on the search it is leaving, read before anything is
    // released. A claim moves this player into somebody else's room and deletes the
    // one they were watching; carrying the token over is what makes the new seat
    // reachable without the response, which a dropped connection can lose. The
    // opponent would otherwise watch the opening clock run out against a player who
    // is seated but never shown the board.
    const searchRoomIds = new Set<string>();
    if (input.clientId) {
      if (input.abandonRoomId) searchRoomIds.add(input.abandonRoomId);
      for (const roomId of await findClientQueueRoomIds(input.clientId)) {
        searchRoomIds.add(roomId);
      }
    }
    const searchTokens =
      searchRoomIds.size > 0 && input.clientId
        ? await readSessionTokenHashes([...searchRoomIds], input.clientId)
        : [];
    // Only rooms this search really handed back may have their tokens re-pointed:
    // a room that turned active was somebody's game, and its token belongs there.
    const releasedRoomIds = new Set<string>();

    // Releasing the room the caller is giving up comes first: otherwise a player
    // who retries still owns a waiting seat, and the guard below would keep them
    // from ever matching again.
    //
    // The release has to be checked rather than assumed. A client that offers a
    // room is saying "I am still only searching", and that is a claim about a
    // snapshot it may be holding from before an opponent arrived. Releasing is a
    // no-op once the game is live — the delete is deliberately scoped to waiting
    // rooms — so an unchecked release would quietly do nothing and the caller
    // would go on to open a second room, leaving the player seated in a game they
    // can no longer see while waiting for another one nobody asked for. Refusing
    // makes the stale snapshot visible instead: the client reloads the room and
    // finds the game already running.
    if (input.abandonRoomId && input.clientId) {
      const released = await abandonWaitingRoom(
        input.abandonRoomId,
        input.clientId,
      );
      if (!released) {
        throw new ChessApiError(
          409,
          "ROOM_NO_LONGER_WAITING",
          SEARCH_NOT_WAITING_MESSAGE,
        );
      }
      releasedRoomIds.add(input.abandonRoomId);
    }

    // Picking a clock to be matched on withdraws whatever this player was advertising
    // in either lobby. Left standing, their row keeps offering them for a game they are
    // no longer waiting for, and the next person to click it is seated against somebody
    // who is already in the queue — which the join would refuse, and which costs that
    // person the click.
    //
    // Best effort, like the same sweep in joinRoom: a row that will not go is cosmetic,
    // and failing the match over it would leave them in the lobby, which is the thing
    // they just chose to leave.
    if (input.clientId) {
      await withdrawLobbyAdvertisements(input.clientId).catch((error: unknown) => {
        console.warn("[matchmaking] lobby advertisement not withdrawn:", error);
      });
    }

    // A stale quick-match ticket is a ghost the moment this search starts: its
    // owner is here instead of watching it, but the queue may still seat a
    // stranger into it, and that stranger becomes an opponent nobody can see.
    // Only ticket rooms are withdrawn — lobby rows and private invitations are
    // not this request's to cancel.
    //
    // Checked rather than best effort: a ticket that cannot be withdrawn leaves
    // exactly the ghost this sweep exists to remove, so the failure is surfaced
    // instead of being followed by a second open room. A room that is no longer
    // waiting answers false, which is the race already resolved correctly.
    if (input.clientId) {
      for (const roomId of await findClientQueueRoomIds(input.clientId)) {
        if (await abandonWaitingRoom(roomId, input.clientId)) {
          releasedRoomIds.add(roomId);
        }
      }
    }

    if (input.clientId) {
      // Being matched is a new game too, so the old invite link is spent.
      await closePrivateWaitingRooms(input.clientId).catch((error: unknown) => {
        console.warn('[matchmaking] private waiting room not closed:', error);
      });
    }

    // Same rule as createRoom, now that this client's own tickets are handed
    // back: another open game (an advertisement in the other lobby, or a
    // running one) means no second claim.
    await refuseSecondOpenGame(input.clientId);

    // A client that already holds a waiting seat must never claim another room.
    // claim_waiting_room also refuses the caller's own rooms inside the locked
    // scan, which is what closes the race between two simultaneous retries; this
    // service-level check simply avoids the round trip in the common case.
    let ownedRoomIds: string[] = [];
    if (input.clientId) {
      ownedRoomIds = await findClientWaitingRoomIds(input.clientId);
    }

    // Best effort: without a rating the queue falls back to first-come ordering,
    // which is the behaviour from before ratings existed.
    let playerRating: number | null = null;
    if (input.clientId) {
      try {
        playerRating = (await readRating(input.clientId))?.rating ?? null;
      } catch {
        playerRating = null;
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
        : null;

    if (!claimed) {
      const created = await this.createRoom({
        name,
        timeControlMs: input.timeControlMs,
        incrementMs: input.incrementMs,
        clientId: input.clientId,
        // This room exists precisely to be matched, so it joins the queue.
        matchmakingOpen: true,
      });
      return { ...created, matchedRoom: false };
    }

    const token = randomUUID();
    await insertSession({
      token,
      roomId: claimed.roomId,
      playerId,
      playerName: name,
      color: claimed.color,
      clientId: input.clientId,
    });

    // The old search's token now opens this room too, so a page that never saw this
    // response can still find the game it was matched into instead of polling the
    // deleted waiting room. Best effort: the seat is already written, and failing
    // the match over a spare credential would take the game from both players.
    const carriedTokenHashes = searchTokens
      .filter((row) => releasedRoomIds.has(row.roomId))
      .map((row) => row.tokenHash);
    if (carriedTokenHashes.length > 0 && input.clientId) {
      try {
        await handOffSessionTokens({
          roomId: claimed.roomId,
          tokenHashes: carriedTokenHashes,
          playerId,
          playerName: name,
          color: claimed.color,
          clientId: input.clientId,
        });
      } catch (error) {
        console.warn(
          "[matchmaking] could not carry the search token into the matched room",
          claimed.roomId,
          error,
        );
      }
    }

    // The seat is written and this player's own session now exists, so the snapshot
    // the other side fetches on this knock is fully settled.
    //
    // This is the one match-start path that has to ring the doorbell itself. The
    // claimant is answered by its own response, but the player already sitting in
    // the room is not in this request at all: without the knock they only learn the
    // game started from the polling fallback, and a room left waiting long enough to
    // show "no opponent found" has a client that is not on a tight poll. That is how
    // a live game ended up sitting behind the retry / share / play-with-bot panel.
    notifyRoomChanged(claimed.roomId);

    return {
      snapshot: await this.getRoomSnapshot(claimed.roomId),
      session: { token, playerId, color: claimed.color, name },
      matchedRoom: true,
    };
  }

  /**
   * Reads a room snapshot.
   *
   * When a token is supplied the session is resolved first, so an invalid token
   * fails before any room data is returned. Internal callers that already
   * authorised the caller pass nothing and skip that round trip.
   */
  /**
   * Checks that a token still holds a seat in this room, and nothing else.
   *
   * The event stream only ever answers "something changed", but holding a request
   * open is still work a stranger could ask for against every room id. Requiring
   * the seat is what keeps the open doorbells to the two people in the room. The
   * session read behind this is cached, so a player paying it once or twice a
   * minute is the whole cost.
   */
  /**
   * Brings the overlay's row back in step with a row the database just wrote.
   *
   * Control-plane actions run after a flush, so the only difference between
   * the two rows is what the action itself changed — a finished status, an
   * offer, a version bump. Without this sync the overlay would keep answering
   * polls from the state before the action, and a resigned game could still
   * be judged active enough to lose on time.
   */
  private syncLiveRow(roomId: string, dbRow: GameRow): void {
    const live = getLiveRoom(roomId);
    if (!live) return;
    live.row = dbRow;
    if (live.pending.length === 0) {
      live.persistedVersion = dbRow.version;
      try {
        live.chess = chessFromStoredGame(dbRow, live.moveEntries);
      } catch {
        // An unloadable position means the memory copy can no longer be
        // trusted to play from: the room falls back to the database path.
        dropLiveRoom(roomId);
      }
    }
  }

  /**
   * Closes an arena room at the arena's deadline. The match is already marked
   * cancelled, so this writes the same aborted shape as a no-contest game and
   * never records a rating. Waiting rooms are closed too: an arena must not
   * leave a board behind that can still be joined after it has ended.
   */
  async abortArenaRoom(roomId: string): Promise<boolean> {
    await flushLiveRoom(roomId).catch(() => undefined);
    const row = await readGame(roomId);
    if (!row) return false;
    if (row.status !== "waiting" && row.status !== "active") return false;
    const finalRow = await finishGame({
      roomId,
      winner: null,
      drawReason: "aborted: arena ended",
      status: "draw",
    });
    if (!finalRow) return false;
    this.syncLiveRow(roomId, finalRow);
    return true;
  }

  /**
   * Ends a game whose loser has gone silent past the disconnect grace.
   *
   * Called by the connection sweeper, which has already established that the other
   * seat is watching. The verdict is written the way every server-decided ending
   * is: `finish_game` for the row and the doorbell, then the rating. The result
   * lands as a timeout whose reason says why, which is what the result card and the
   * analysis page already know how to read.
   *
   * Idempotent by re-checking the row immediately before the write: a player who
   * came back inside the grace has a fresh report behind them, so the sweeper would
   * not have called, and a game that ended any other way is simply not active
   * anymore. The bot exemption is doubled here because a bot has no browser to go
   * silent with, and its game has no clock to fall back on.
   */
  async abandonDisconnectedSeat(roomId: string, loserSeat: PlayerColor): Promise<boolean> {
    const row = await readGame(roomId);
    if (!row || row.status !== "active" || row.opponent_is_bot) return false;
    // Buffered moves are the loser's own play and belong in the record before the
    // verdict lands on it.
    await this.ensureFlushed(roomId);
    const current = (await readGame(roomId)) ?? row;
    if (current.status !== "active") return false;
    const winner: PlayerColor = loserSeat === "white" ? "black" : "white";
    const finished = await finishGame({
      roomId,
      winner,
      drawReason: "abandoned: opponent disconnected",
      status: "timeout",
    });
    if (!finished) return false;
    await this.recordRating(roomId, winner);
    const finalRow = (await readGame(roomId)) ?? finished;
    this.syncLiveRow(roomId, finalRow);
    return true;
  }

  async assertSeat(roomId: string, token: string): Promise<void> {
    await requireSession(roomId, token);
  }

  /**
   * Carries every buffered write across before a control-plane action reads
   * the database row.
   *
   * Resigning, draw offers, rematch offers and reports all work on the row
   * they read back and hand its version to a guarded write. While moves are
   * applied in memory the database row runs behind, so a control action taken
   * against it would compute on a stale position and either lose the buffered
   * moves in the finished row it writes or fail the CAS. Flushing first keeps
   * those paths working exactly as written; on a room with nothing buffered
   * this costs nothing at all.
   */
  private async ensureFlushed(roomId: string): Promise<void> {
    const live = getLiveRoom(roomId);
    if (!live || live.pending.length === 0) return;
    try {
      await flushLiveRoom(roomId);
    } catch (error) {
      console.warn(
        "[live-room] flush before a control action failed",
        roomId,
        error,
      );
      throw new ChessApiError(
        503,
        "PERSISTENCE_UNAVAILABLE",
        "Could not sync the game state. Try again.",
      );
    }
  }

  async getRoomSnapshot(roomId: string, token?: string): Promise<RoomSnapshot> {
    const settled = await this.readSettledRow(roomId, token);
    const snapshot = await this.hydrate(
      settled.row,
      settled.firstMove,
      settled.drained,
      settled.preloaded ?? null,
    );
    // The session was resolved inside readSettledRow; its cache answers this.
    return hideChatFromSpectator(
      token === undefined ? null : await requireSession(roomId, token),
      snapshot,
    );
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
    clientVersion: number | undefined,
    clientLagMs?: number,
  ): Promise<{
    snapshot: RoomSnapshot | null;
    opponentLag: { lagMs: number; ageMs: number } | null;
  }> {
    const settled = await this.readSettledRow(roomId, token);
    // The caller's seat decides whose lag is read and whose is written. The session
    // is already resolved inside readSettledRow, and its cache answers this second
    // lookup, so the attribution is free.
    const session = token === undefined ? null : await requireSession(roomId, token);
    const seat = session
      ? settled.row.white_player_id === session.player_id
        ? "white"
        : "black"
      : null;
    if (seat) {
      recordSeatLag(roomId, seat, clientLagMs ?? 0);
    }
    const opponentLagState =
      !settled.row.opponent_is_bot && seat && settled.row.status === "active"
        ? opponentLag(roomId, seat)
        : null;
    if (clientVersion !== undefined && settled.row.version === clientVersion) {
      return { snapshot: null, opponentLag: opponentLagState };
    }
    return {
      snapshot: hideChatFromSpectator(
        session,
        await this.hydrate(
          settled.row,
          settled.firstMove,
          settled.drained,
          settled.preloaded ?? null,
        ),
      ),
      opponentLag: opponentLagState,
    };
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
    token?: string,
  ): Promise<{
    row: GameRow;
    firstMove: FirstMoveState | null;
    drained: { whiteMs: number; blackMs: number } | null;
    preloaded?: { moves: MoveHistoryEntry[]; chat: ChatMessage[] } | null;
  }> {
    let live = getLiveRoom(roomId);
    if (!live) {
      const [sessionOutcome, rowOutcome] = await Promise.allSettled([
        token === undefined
          ? Promise.resolve(null)
          : requireSession(roomId, token),
        readGame(roomId),
      ]);
      if (sessionOutcome.status === "rejected") throw sessionOutcome.reason;
      if (rowOutcome.status === "rejected") throw rowOutcome.reason;
      const row = rowOutcome.value;
      if (!row) {
        throw new ChessApiError(404, "ROOM_NOT_FOUND", "Room not found.");
      }
      if (row.status === "active") {
        const seeded = await seedLiveRoom(row);
        if (seeded) return this.settleLiveRoom(seeded);
      }
      const settled = await this.settleExpiredFirstMove(row);
      return this.settleClockFromDatabase(roomId, settled);
    }

    if (live.row.status !== "active") {
      // The game is over and the mirror has carried every write across: the
      // database now holds the complete record, so the overlay retires and the
      // reads go back to the row exactly as they did before it existed.
      await flushLiveRoom(roomId);
      dropLiveRoom(roomId);
      return this.readSettledRow(roomId, token);
    }

    // A rejected token must still surface before anything else is answered.
    if (token !== undefined) await requireSession(roomId, token);
    return this.settleLiveRoom(live);
  }

  /**
   * Settles a room that is being played in memory.
   *
   * The row is the overlay's; the clock is drained on the same wall the moves
   * were charged on, and the opening countdown is settled against the same
   * row. No database read happens here at all — a poll of a live room costs
   * nothing but the session lookup, which its own cache answers — beyond the
   * reconciliation the overlay runs at most once per window, in the
   * background, to notice a row the outside world has finished.
   */
  private async settleLiveRoom(live: LiveRoom): Promise<{
    row: GameRow;
    firstMove: FirstMoveState | null;
    drained: { whiteMs: number; blackMs: number } | null;
    preloaded: { moves: MoveHistoryEntry[]; chat: ChatMessage[] };
  }> {
    const settled = await this.settleExpiredFirstMove(live.row);
    live.row = settled.row;
    if (live.pending.length === 0) live.persistedVersion = live.row.version;

    let drained: { whiteMs: number; blackMs: number } | null = null;
    if (live.row.status === "active") {
      const clock = drainLiveClock(live);
      if (clock.settled) {
        // The flag fell on the read. The mirror carries the settled row across
        // before the rating is recorded, because the rating write reads the
        // game back from the database.
        try {
          await flushLiveRoom(live.row.room_id);
        } catch (error) {
          console.warn(
            "[live-room] settled timeout mirror failed, retrying later",
            live.row.room_id,
            error,
          );
        }
        const winner =
          live.row.winner === "white" || live.row.winner === "black"
            ? live.row.winner
            : "draw";
        try {
          const rated = await this.recordRating(live.row.room_id, winner);
          if (rated) {
            live.row.rating_white_delta = rated.rating_white_delta;
            live.row.rating_black_delta = rated.rating_black_delta;
            live.row.rated_applied = rated.rated_applied;
          }
        } catch (error) {
          console.warn(
            "[live-room] could not record the rating for a settled timeout",
            live.row.room_id,
            error,
          );
        }
        drained = {
          whiteMs: live.row.white_time_ms,
          blackMs: live.row.black_time_ms,
        };
      } else {
        drained = { whiteMs: clock.whiteMs, blackMs: clock.blackMs };
      }
    }

    if (live.row.status === "active") {
      maybeReconcileLiveRow(live);
    }

    return {
      row: live.row,
      firstMove: settled.firstMove,
      drained,
      preloaded: {
        moves: liveMoveEntries(live),
        chat: liveChatRows(live).map(toChatMessage),
      },
    };
  }

  /**
   * Settles the clock on the database's wall, for a room not held in memory.
   *
   * Everything the call does — the drain and, when the time is gone, the
   * settled loss — is work the database does on its own clock, so the verdict
   * and the display both rest on the wall that stamped `active_since` instead
   * of on this process's guess.
   */
  private async settleClockFromDatabase(
    roomId: string,
    settled: SettledFirstMove,
  ): Promise<{
    row: GameRow;
    firstMove: FirstMoveState | null;
    drained: { whiteMs: number; blackMs: number } | null;
    preloaded?: { moves: MoveHistoryEntry[]; chat: ChatMessage[] } | null;
  }> {
    let drained: { whiteMs: number; blackMs: number } | null = null;
    if (
      settled.row.status === "active" &&
      !settled.row.opponent_is_bot &&
      settled.row.active_since !== null &&
      settled.row.active_since !== undefined
    ) {
      const clock = await readGameClock(roomId);
      if (clock?.settledRow) {
        // The flag fell in that read. The rating is recorded here rather than
        // inside the database because `apply_rated_result` is idempotent under
        // `rated_applied` — two tabs settling at once record it once.
        const winner =
          clock.settledRow.winner === "white" || clock.settledRow.winner === "black"
            ? clock.settledRow.winner
            : "draw";
        const rated = await this.recordRating(roomId, winner);
        settled.row = rated ?? clock.settledRow;
      } else if (clock) {
        drained = { whiteMs: clock.whiteMs, blackMs: clock.blackMs };
      }
    }

    return {
      row: settled.row,
      firstMove: settled.firstMove,
      drained,
    };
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
   * Records a rated result, best effort, and answers with the row it wrote.
   *
   * A rating write must never cost a player their game: the result is already
   * committed by finishGame before this runs, so a failure here is logged and
   * swallowed. That also covers the window before the migration has been applied,
   * where the RPC does not exist yet.
   *
   * The row comes back because the rating deltas are the only record of what the
   * result was worth, and the page has to be told in the same breath as the result.
   * Null means this game changed nothing — too short, against a flagged player, or
   * the write failed — and the caller's own finished row is the answer then.
   */
  private async recordRating(
    roomId: string,
    result: "white" | "black" | "draw",
  ): Promise<GameRow | null> {
    try {
      // A three-move handshake is not a game the ladder should count.
      //
      // The test is the one in `unratedReason`: under five full moves, ended by an
      // accepted draw, with the material still level. Anything else — a short mate, a
      // short resignation, a repetition draw, or a draw where one side was a piece up —
      // is a result the board produced, and it counts.
      //
      // The row is read here rather than passed in because five call sites reach this
      // method and the question is the same one for all of them.
      const row = await readGame(roomId);
      if (!row) return null;
      // An aborted game is not a result: the opening window ran out, or one side
      // never moved. Nothing is won or lost, so nothing moves - the same rule the
      // opening-window abort already relied on by never reaching this method.
      if (row.draw_reason?.startsWith("aborted:")) {
        console.info("[ratings] aborted game, no rating change:", roomId);
        return null;
      }
      // Both seats must have made a half-move before the ladder counts the game:
      // under two plies there was no contest to rate, whatever ended it.
      if (
        !row.opponent_is_bot &&
        Number(row.move_count ?? 0) < 2
      ) {
        console.info(
          "[ratings] fewer than two plies, no rating change:",
          roomId,
          row.move_count ?? 0,
        );
        return null;
      }
      // A bot game is not a contest between two people and never moves a rating; it
      // still goes through the RPC so the row is marked settled, which is the
      // difference between "finished and accounted for" and "finished, still waiting".
      // The handshake rule is about people, so it does not apply there.
      if (
        !row.opponent_is_bot &&
        unratedReason({
          plies: Number(row.move_count ?? 0),
          drawReason: row.draw_reason,
          fen: row.fen,
        })
      ) {
        console.info(
          "[ratings] short agreed draw, no rating change:",
          roomId,
          row.move_count ?? 0,
        );
        return null;
      }

      // A game involving a player who has been warned does not change ratings.
      //
      // This is what stops the loop where a detected cheater opens a new account
      // and farms rating against honest players one clean identity at a time: their
      // games can still be won, but the wins are worth nothing. It is also the one
      // response to ban evasion that survives a new account, because it depends on
      // the flagged player being the one already flagged rather than on any identity
      // of their own.
      const { ratingMayChange } =
        await import("@/lib/chess/anti-cheat/containment");
      const seats = await this.ratingSeatKeys(roomId);
      if (!(await ratingMayChange(seats.white, seats.black))) {
        console.info(
          "[ratings] game against a flagged player, no rating change:",
          roomId,
        );
        return null;
      }

      return await applyRatedResult(roomId, result, row.version);
    } catch (error) {
      console.warn("[ratings] could not apply result for room", roomId, error);
      return null;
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
    roomId: string,
  ): Promise<{ white: string | null; black: string | null }> {
    return readSeatRatingKeys(roomId);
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
    roomId: string;
    token: string;
    from: string;
    to: string;
    promotion?: "q" | "r" | "b" | "n";
  }): Promise<RoomSnapshot> {
    const session = await requireSession(input.roomId, input.token);
    const live = getLiveRoom(input.roomId);
    const row =
      live && live.row.status === "active" ? live.row : await readGame(input.roomId);
    if (!row) {
      throw new ChessApiError(404, "ROOM_NOT_FOUND", "Room not found.");
    }
    if (!row.opponent_is_bot) {
      throw new ChessApiError(
        403,
        "NOT_A_BOT_GAME",
        "This game has no bot opponent.",
      );
    }
    if (row.status !== "active") {
      return this.hydrate(row);
    }
    const botColor: PlayerColor =
      row.white_player_id === session.player_id ? "black" : "white";
    if ((row.turn as PlayerColor) !== botColor) {
      throw new ChessApiError(409, "NOT_BOT_TURN", "It is not the bot's turn.");
    }

    return this.makeMove({ ...input, actingColor: botColor });
  }

  /**
   * The position an engine opponent has to answer, and the strength it plays at.
   *
   * Split from `makeBotMove` because an engine search costs real CPU and the
   * checks that decide whether one is warranted are the same checks that guard
   * the move. Doing them here first means an unauthorised caller, or a player
   * asking on the bot's turn, is refused before anything is searched rather than
   * after.
   */
  async botEngineTurn(input: { roomId: string; token: string }): Promise<{
    fen: string;
    rating: number;
    color: PlayerColor;
  }> {
    const session = await requireSession(input.roomId, input.token);
    const live = getLiveRoom(input.roomId);
    const row =
      live && live.row.status === "active" ? live.row : await readGame(input.roomId);
    if (!row) {
      throw new ChessApiError(404, "ROOM_NOT_FOUND", "Room not found.");
    }
    if (!row.opponent_is_bot) {
      throw new ChessApiError(
        403,
        "NOT_A_BOT_GAME",
        "This game has no bot opponent.",
      );
    }
    if (row.status !== "active") {
      throw new ChessApiError(
        409,
        "GAME_OVER",
        "This game is not in progress.",
      );
    }
    const botColor: PlayerColor =
      row.white_player_id === session.player_id ? "black" : "white";
    if ((row.turn as PlayerColor) !== botColor) {
      throw new ChessApiError(409, "NOT_BOT_TURN", "It is not the bot's turn.");
    }
    if (row.bot_rating === null || row.bot_rating === undefined) {
      throw new ChessApiError(
        409,
        "NO_BOT_STRENGTH",
        "This game has no recorded strength for its bot.",
      );
    }
    return { fen: row.fen, rating: row.bot_rating, color: botColor };
  }

  /**
   * The lag the mover claims and the refund it may draw for the move about to
   * be charged.
   *
   * Three bounds, the smallest of which is spent: the seat's own claim about
   * its connection (a browser-reported figure, so it can be padded), the
   * per-seat bank that survives within the game, and — inside the charge
   * itself — the elapsed time, which no refund may exceed. A bot game has no
   * clock and a stopped anchor has no charge, so there is nothing to bound —
   * the claim is still read, because the move row records it as the network
   * sample the server saw.
   */
  private planMoveLag(
    roomId: string,
    color: PlayerColor,
    row: GameRow,
  ): { claimMs: number; refundMs: number } {
    const claimMs = Math.max(0, seatLag(roomId, color) ?? 0);
    if (row.opponent_is_bot || !row.active_since) {
      return { claimMs, refundMs: 0 };
    }
    const bank = planLagRefund(roomId, color, row.time_control_ms, row.increment_ms);
    return { claimMs, refundMs: Math.max(0, Math.min(bank, claimMs)) };
  }

  /**
   * Draws the refund from the bank after the move that spent it has stood.
   * A rejected or lost-race move commits nothing.
   */
  private commitMoveLagRefund(
    roomId: string,
    color: PlayerColor,
    refundMs: number,
    row: GameRow,
  ): void {
    if (row.opponent_is_bot || !row.active_since) return;
    commitLagRefund(roomId, color, refundMs, row.time_control_ms, row.increment_ms);
  }

  async makeMove(input: {
    roomId: string;
    token: string;
    from: string;
    to: string;
    promotion?: "q" | "r" | "b" | "n";
    /** Set when a caller has already established which seat it is acting for. */
    actingColor?: PlayerColor;
  }): Promise<RoomSnapshot> {
    // A room being played in memory answers from memory: the session comes
    // from its cache, the row is the overlay's, the move is applied and
    // mirrored off the critical path. The database path below runs only for
    // the first touch of a room in this process.
    const live = getLiveRoom(input.roomId);
    if (live && live.row.status !== "active") {
      // A finished game the overlay still holds: carry the mirror across and
      // retire it, then let the database path serve the complete row.
      await this.ensureFlushed(input.roomId);
      dropLiveRoom(input.roomId);
    } else if (live) {
      const session = await requireSession(input.roomId, input.token);
      const color = input.actingColor ?? requiredColor(session.color);
      if (input.actingColor === undefined) {
        assertPlayerMayAct(live.row, session.player_id, color);
      }
      if ((live.row.turn as PlayerColor) !== color) {
        throw new ChessApiError(403, "NOT_YOUR_TURN", "It is not your turn.", {
          snapshot: await this.hydrateFromLive(live),
        });
      }

      // The opening window is settled against the same row, so a move that
      // arrives after the window expired aborts the game instead of being
      // accepted — the same verdict the database path hands down.
      const aborted = await this.settleExpiredFirstMove(live.row);
      live.row = aborted.row;
      if (live.row !== aborted.row || live.pending.length === 0) {
        // A re-read that came back from the database after an abort: the
        // overlay's mirror point moves up with it, since nothing is buffered
        // in a room that has not yet seen a move.
        if (live.pending.length === 0) live.persistedVersion = live.row.version;
      }
      if (live.row.status !== "active") {
        throw new ChessApiError(
          409,
          "GAME_ABORTED",
          "The game was abandoned because neither side made the first move.",
          { snapshot: await this.hydrateFromLive(live) },
        );
      }

      const lag = this.planMoveLag(input.roomId, color, live.row);
      const applied = applyLiveMove(live, {
        from: input.from,
        to: input.to,
        promotion: input.promotion,
        lagRefundMs: lag.refundMs,
        lagClaimMs: lag.claimMs,
      });
      if ("code" in applied) {
        throw new ChessApiError(
          applied.code === "INVALID_MOVE" ? 400 : 500,
          applied.code,
          applied.code === "INVALID_MOVE"
            ? "Illegal move."
            : "Stored position could not be loaded.",
        );
      }
      // The move stood, flagged or not: the refund was applied to the charge,
      // so the bank draws it. A bot game or a stopped clock never planned one.
      this.commitMoveLagRefund(input.roomId, color, lag.refundMs, live.row);

      // The verdict came before the move, the way the rules read a flag: the
      // move does not stand, the row records the loss on time, and the rating
      // rides on the settled row before the error.
      if (applied.kind === "flagged") {
        const winner: PlayerColor =
          live.row.winner === "white" || live.row.winner === "black"
            ? live.row.winner
            : color === "white"
              ? "black"
              : "white";
        try {
          await flushLiveRoom(input.roomId);
        } catch (error) {
          console.warn(
            "[live-room] settled timeout mirror failed, retrying later",
            input.roomId,
            error,
          );
        }
        await this.recordRating(input.roomId, winner);
        throw new ChessApiError(
          409,
          "TIMEOUT",
          `Time is up. ${winner === "white" ? "White" : "Black"} wins.`,
          { snapshot: await this.hydrateFromLive(live) },
        );
      }

      if (applied.ended) {
        // The result must be in the database before the rating reads it back,
        // but not in front of the player: the mirror has just been queued, so
        // awaiting it here only delays the result card by one write.
        try {
          await flushLiveRoom(input.roomId);
          await this.recordRating(
            input.roomId,
            (applied.row.winner ?? "draw") as "white" | "black" | "draw",
          );
        } catch (error) {
          console.warn(
            "[live-room] could not mirror or rate a finished game yet",
            input.roomId,
            error,
          );
        }
      } else if (Number(applied.row.move_count ?? 0) <= 2) {
        // Opening moves are mirrored before the response, so the database
        // timer switches from white's window to black's in step with the
        // board. A failure is retried by the mirror's own timer.
        try {
          await flushLiveRoom(input.roomId);
        } catch (error) {
          console.warn(
            "[live-room] opening move mirror failed, retrying later",
            input.roomId,
            error,
          );
        }
      }

      return this.hydrateFromLive(live);
    }

    // Neither read depends on the other, and each costs a Supabase round trip, so
    // they are issued together. `allSettled` keeps the session error authoritative:
    // a rejected token must surface before the room is known to exist.
    const [sessionOutcome, rowOutcome] = await Promise.allSettled([
      requireSession(input.roomId, input.token),
      readGame(input.roomId),
    ]);
    if (sessionOutcome.status === "rejected") throw sessionOutcome.reason;
    if (rowOutcome.status === "rejected") throw rowOutcome.reason;
    const session = sessionOutcome.value;
    const row = rowOutcome.value;
    if (!row) {
      throw new ChessApiError(404, "ROOM_NOT_FOUND", "Room not found.");
    }

    // The bot acts with the human's token, so its colour comes from the caller rather
    // than from the session, and the seat check is skipped: in that path the session
    // legitimately belongs to the other side. Every rule below still applies.
    const color = input.actingColor ?? requiredColor(session.color);
    if (input.actingColor === undefined) {
      assertPlayerIsSeated(row, session.player_id, color);
    }
    if (row.status === "waiting") {
      throw new ChessApiError(
        409,
        "ROOM_NOT_ACTIVE",
        "The game has not started yet.",
        { snapshot: await this.hydrate(row) },
      );
    }
    if (row.status !== "active") {
      // Hand back the finished room. The caller may be a queued pre-move that was
      // already on the wire when the game ended; without the snapshot its rollback
      // would put the active board back up and hide the result card.
      throw new ChessApiError(409, "GAME_FINISHED", "This game is already over.", {
        snapshot: await this.hydrate(row),
      });
    }

    // The side to move must be the caller. Both checks were present in the
    // in-memory store and are part of the contract.
    if ((row.turn as PlayerColor) !== color) {
      throw new ChessApiError(403, "NOT_YOUR_TURN", "It is not your turn.", {
        snapshot: await this.hydrate(row),
      });
    }

    // There is no clock check here on purpose. The database judges the mover's
    // time inside `apply_game_move`, against its own clock, in the same locked
    // transaction that writes the move: a move that arrives after the flag has
    // fallen comes back as a settled timeout and is reported below. Charging
    // the clock anywhere else — including with this process's own reading of
    // when the request arrived — was the arrangement that let a player's
    // remaining time depend on which wall the clock was hung on.

    // The opening window closed before anybody played. The game is over as an
    // abort before the move is even considered, so this is checked ahead of the
    // legality work: accepting the move would hand out a game that both sides
    // already agreed, by sitting still, not to play.
    const aborted = await this.settleExpiredFirstMove(row);
    if (aborted.row.status !== "active") {
      throw new ChessApiError(
        409,
        "GAME_ABORTED",
        "The game was abandoned because neither side made the first move.",
        { snapshot: await this.hydrate(aborted.row, aborted.firstMove) },
      );
    }

    let chess: Chess;
    try {
      const storedMoves = row.pgn?.trim()
        ? undefined
        : await readGameMoves(row.room_id);
      chess = chessFromStoredGame(row, storedMoves);
    } catch {
      throw new ChessApiError(
        500,
        "INVALID_STATE",
        "Stored position could not be loaded.",
      );
    }

    let move: Move;
    try {
      move = chess.move({
        from: input.from,
        to: input.to,
        promotion: input.promotion ?? "q",
      });
    } catch {
      throw new ChessApiError(400, "INVALID_MOVE", "Illegal move.");
    }

    // The row is the position before this move, so the ply after it is one more.
    const outcome = resolveOutcome(chess, Number(row.move_count ?? 0) + 1);

    const lag = this.planMoveLag(input.roomId, color, row);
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
      incrementMs: row.increment_ms,
      expectedVersion: row.version,
      status: outcome.status,
      movedColor: color,
      lagRefundMs: lag.refundMs,
      lagClaimMs: lag.claimMs,
      // A move declines a pending draw offer, matching the in-memory rules.
      clearDrawOffer: true,
    });
    // The move stood — a settled timeout is still a charge the refund was
    // applied to — so the bank draws it. A throw above leaves the bank alone.
    this.commitMoveLagRefund(input.roomId, color, lag.refundMs, row);

    // The database judged the clock in the same transaction that was to write
    // the move, and the flag had already fallen: the move does not stand, the
    // row came back finished, and the result is the loss on time. The board
    // outcome the move would have produced is beside the point — a player
    // whose flag fell first lost first, the way the rules read a flag.
    if (updated.status === "timeout") {
      const winner: PlayerColor =
        updated.winner === "white" || updated.winner === "black"
          ? updated.winner
          : color === "white"
            ? "black"
            : "white";
      // The rating rides on the settled row, before the error: the caller gets
      // the deltas with the snapshot it is told the game ended on.
      const rated = await this.recordRating(input.roomId, winner);
      throw new ChessApiError(
        409,
        "TIMEOUT",
        `Time is up. ${winner === "white" ? "White" : "Black"} wins.`,
        { snapshot: await this.hydrate(rated ?? updated) },
      );
    }

    // A game can also end on the board itself: checkmate, stalemate, insufficient
    // material, threefold repetition or the fifty-move rule. Without this the most
    // ordinary way a game finishes would award nothing to either player, because
    // only the timeout, resignation and agreed-draw paths were rating results.
    let rated: GameRow | null = null;
    if (outcome.status !== "active") {
      const result = outcome.winner ?? "draw";
      rated = await this.recordRating(input.roomId, result);
    }

    // Every move after this one is applied in memory: the row the write just
    // returned is exactly the state the overlay should hold.
    if (updated.status === "active") {
      const existing = getLiveRoom(input.roomId);
      if (existing) this.syncLiveRow(input.roomId, updated);
      else await seedLiveRoom(updated);
    }

    return this.hydrate(rated ?? updated);
  }

  async abortFirstMove(input: {
    roomId: string;
    token: string;
  }): Promise<RoomSnapshot> {
    const session = await requireSession(input.roomId, input.token);
    await this.ensureFlushed(input.roomId);
    const row = await readGame(input.roomId);
    if (!row) {
      throw new ChessApiError(404, "ROOM_NOT_FOUND", "Room not found.");
    }
    if (row.status !== "active") {
      return this.hydrate(row);
    }
    await abortFirstMoveByPlayer(input.roomId, session.player_id);
    const finished = await readGame(input.roomId);
    if (finished) this.syncLiveRow(input.roomId, finished);
    return this.hydrate(finished ?? row);
  }

  async resign(input: {
    roomId: string;
    token: string;
  }): Promise<RoomSnapshot> {
    const session = await requireSession(input.roomId, input.token);
    await this.ensureFlushed(input.roomId);
    const row = await readGame(input.roomId);
    if (!row) {
      throw new ChessApiError(404, "ROOM_NOT_FOUND", "Room not found.");
    }
    if (row.status !== "active") {
      return this.hydrate(row);
    }
    const color = requiredColor(session.color);

    // If nobody has made the first move yet (opening not complete), treating a
    // resignation as abandoning the opening keeps the result unrated and avoids
    // penalising a player for leaving before the game actually starts.
    //
    // A bot game is exempt: it has no opening window, so there is nothing to
    // abandon, and resigning from it is an ordinary resignation. Bot games are
    // unrated anyway, so the rating consequence this avoids does not exist.
    const moves = await readGameMoves(input.roomId);
    if (!row.opponent_is_bot && moves.length < 2) {
      await abortFirstMoveByPlayer(input.roomId, session.player_id);
      const finished = await readGame(input.roomId);
      return this.hydrate(finished ?? row);
    }

    assertPlayerMayAct(row, session.player_id, color);

    const winner: PlayerColor = color === "white" ? "black" : "white";
    const finished = await finishGame({
      roomId: input.roomId,
      winner,
      // chess-room.tsx renders a checkmate whose drawReason contains "resigned"
      // as a resignation message, so both fields must be set that way.
      drawReason: `${session.player_name} resigned`,
      status: "checkmate",
    });
    const rated = await this.recordRating(input.roomId, winner);
    const finalRow = rated ?? finished ?? row;
    this.syncLiveRow(input.roomId, finalRow);
    return this.hydrate(finalRow);
  }

  async offerDraw(input: {
    roomId: string;
    token: string;
    accept: boolean;
  }): Promise<RoomSnapshot> {
    const session = await requireSession(input.roomId, input.token);
    await this.ensureFlushed(input.roomId);
    const row = await readGame(input.roomId);
    if (!row) {
      throw new ChessApiError(404, "ROOM_NOT_FOUND", "Room not found.");
    }
    const color = requiredColor(session.color);
    assertPlayerMayAct(row, session.player_id, color);

    if (!input.accept) {
      // The spend is refused offers, and the column outlives each individual
      // offer so that one more decline can always be counted after the one
      // that filled it.
      const declines = (row.draw_declines ?? null) as {
        white?: number;
        black?: number;
      } | null;
      if ((declines?.[color] ?? 0) >= DRAW_OFFER_DECLINE_LIMIT) {
        throw new ChessApiError(
          409,
          "DRAW_OFFER_LIMIT",
          "نمیتوان بیشتر از سه درخواست فرستاد.",
        );
      }
      const offer = {
        fromPlayerId: session.player_id,
        fromPlayerName: session.player_name,
      };
      const updated = await setGameOffer({
        roomId: input.roomId,
        kind: "draw",
        offer,
        expectedVersion: row.version,
      });
      this.syncLiveRow(input.roomId, updated);
      return this.hydrate(updated);
    }

    const current = (row.draw_offer ?? null) as {
      fromPlayerId?: string;
    } | null;
    if (!current?.fromPlayerId || current.fromPlayerId === session.player_id) {
      throw new ChessApiError(
        400,
        "NO_DRAW_OFFER",
        "There is no draw offer to accept.",
      );
    }

    const finished = await finishGame({
      roomId: input.roomId,
      drawReason: "Draw by agreement",
      status: "draw",
    });
    const rated = await this.recordRating(input.roomId, "draw");
    const finalRow = rated ?? finished ?? row;
    this.syncLiveRow(input.roomId, finalRow);
    return this.hydrate(finalRow);
  }

  /**
   * The offered player declines the draw offer in words, not by moving a piece.
   *
   * One offer is the room-wide asking state, so clearing it here is what carries
   * the خیر to the sender: a decline kept on the offered side only would leave
   * the sender waiting for an answer somebody already gave.
   */
  async declineDraw(input: {
    roomId: string;
    token: string;
  }): Promise<RoomSnapshot> {
    const session = await requireSession(input.roomId, input.token);
    await this.ensureFlushed(input.roomId);
    const row = await readGame(input.roomId);
    if (!row) {
      throw new ChessApiError(404, "ROOM_NOT_FOUND", "Room not found.");
    }
    assertPlayerIsSeated(row, session.player_id, requiredColor(session.color));
    if (row.status !== "active") {
      return this.hydrate(row);
    }

    const offer = (row.draw_offer ?? null) as { fromPlayerId?: string } | null;
    // Not theirs to answer, or nothing standing: idempotent, because a click on a
    // prompt the room has outlived must not surface as an error.
    if (!offer?.fromPlayerId || offer.fromPlayerId === session.player_id) {
      return this.hydrate(row);
    }

    // One write clears the offer and counts the refusal, version-guarded the way
    // a move write is: a decline that lost a race to something else on the row
    // must not both re-clear it and quietly miscount.
    const offererColor: PlayerColor =
      row.white_player_id === offer.fromPlayerId ? "white" : "black";
    const declines = (row.draw_declines ?? null) as {
      white?: number;
      black?: number;
    } | null;
    const counted = {
      white: (declines?.white ?? 0) + (offererColor === "white" ? 1 : 0),
      black: (declines?.black ?? 0) + (offererColor === "black" ? 1 : 0),
    };
    const admin = getSupabaseAdmin();
    if (!admin) {
      throw new ChessApiError(
        500,
        "PERSISTENCE_UNAVAILABLE",
        "The game database is unavailable.",
      );
    }
    const { data: clearedRows, error: clearanceError } = await admin
      .from("games")
      .update({
        draw_offer: null,
        draw_declines: counted,
        version: row.version + 1,
        updated_at: new Date().toISOString(),
      })
      .eq("room_id", input.roomId)
      .eq("version", row.version)
      .select("room_id");
    if (clearanceError) {
      console.warn("[draw] decline update failed", clearanceError);
    }
    if (clearanceError || !clearedRows || clearedRows.length === 0) {
      // Something else wrote first. The prompt must still close; the count may
      // miss one refusal, which is the rare double-خیر, never a lock-out.
      try {
        const updated = await setGameOffer({
          roomId: input.roomId,
          kind: "draw",
          offer: null,
        });
        this.syncLiveRow(input.roomId, updated);
        return this.hydrate(updated);
      } catch (error) {
        console.warn("[draw] decline could not clear the offer", error);
        return this.hydrate(row);
      }
    }

    const clearedRow = await readGame(input.roomId);
    if (clearedRow) this.syncLiveRow(input.roomId, clearedRow);
    notifyRoomChanged(input.roomId);
    return this.hydrate(clearedRow ?? row);
  }

  async offerRematch(input: {
    roomId: string;
    token: string;
  }): Promise<RoomSnapshot> {
    const session = await requireSession(input.roomId, input.token);
    await this.ensureFlushed(input.roomId);
    const row = await readGame(input.roomId);
    if (!row) {
      throw new ChessApiError(404, "ROOM_NOT_FOUND", "Room not found.");
    }
    const color = requiredColor(session.color);
    assertPlayerMayRematch(row, session.player_id, color);

    // A seat whose session has stopped reporting is a seat nobody sits in any
    // more: their page left and last_seen_at froze. Offering into that seat is
    // offering into silence — nobody is there to press بله — so it is refused
    // here, which is the same moment the asking button is told to go dark.
    if (!row.opponent_is_bot) {
      const opponentId =
        row.white_player_id === session.player_id
          ? row.black_player_id
          : row.white_player_id;
      const presence = await readSessionPresence(input.roomId, opponentId);
      const seenAgeMs = presence.lastSeenAt
        ? Date.now() - presence.lastSeenAt.getTime()
        : Infinity;
      if (!presence.present || seenAgeMs > OPPONENT_ABSENT_MS) {
        throw new ChessApiError(
          409,
          "OPPONENT_LEFT",
          "حریف شما از اتاق بازی خارج شده است.",
        );
      }
    }

    const offer = {
      fromPlayerId: session.player_id,
      fromPlayerName: session.player_name,
      timeControlMs: row.time_control_ms,
      incrementMs: row.increment_ms,
      // The offer's own dead line is written on the server clock, so a client's
      // local time cannot stretch or shorten it.
      createdAtMs: Date.now(),
    };
    const updated = await setGameOffer({
      roomId: input.roomId,
      kind: "rematch",
      offer,
      expectedVersion: row.version,
    });
    this.syncLiveRow(input.roomId, updated);
    return this.hydrate(updated);
  }

  /**
   * The offered player declines. The offer is cleared rather than left standing,
   * which was the old bug: the dead offer kept the sender's state alive on the
   * server and let the prompt jump back up on every reload.
   */
  async declineRematch(input: {
    roomId: string;
    token: string;
  }): Promise<RoomSnapshot> {
    const session = await requireSession(input.roomId, input.token);
    await this.ensureFlushed(input.roomId);
    const row = await readGame(input.roomId);
    if (!row) {
      throw new ChessApiError(404, "ROOM_NOT_FOUND", "Room not found.");
    }
    assertPlayerIsSeated(row, session.player_id, requiredColor(session.color));

    const offer = (row.rematch_offer ?? null) as { fromPlayerId?: string } | null;
    if (!offer?.fromPlayerId || offer.fromPlayerId === session.player_id) {
      return this.hydrate(row);
    }

    const updated = await setGameOffer({
      roomId: input.roomId,
      kind: "rematch",
      offer: null,
      expectedVersion: row.version,
    });
    this.syncLiveRow(input.roomId, updated);
    return this.hydrate(updated);
  }

  /**
   * The offering player takes their own offer back.
   *
   * A decline is the offered player's word; this is the offerer's, and it must be
   * distinguishable on the other side — someone withdrawing (typically by walking
   * out of the room before an answer arrives) is nothing for the opponent to
   * report as a rejected offer.
   */
  async withdrawRematch(input: {
    roomId: string;
    token: string;
  }): Promise<RoomSnapshot> {
    const session = await requireSession(input.roomId, input.token);
    await this.ensureFlushed(input.roomId);
    const row = await readGame(input.roomId);
    if (!row) {
      throw new ChessApiError(404, "ROOM_NOT_FOUND", "Room not found.");
    }
    assertPlayerIsSeated(row, session.player_id, requiredColor(session.color));

    const offer = (row.rematch_offer ?? null) as { fromPlayerId?: string } | null;
    // Not theirs, or nothing there: a withdraw is idempotent, because the page
    // closing can race the offer being answered and must not turn that into
    // an error the caller cannot do anything about.
    if (!offer?.fromPlayerId || offer.fromPlayerId !== session.player_id) {
      return this.hydrate(row);
    }

    const updated = await setGameOffer({
      roomId: input.roomId,
      kind: "rematch",
      offer: null,
      expectedVersion: row.version,
    });
    this.syncLiveRow(input.roomId, updated);
    return this.hydrate(updated);
  }

  /**
   * Both players are seated and both session tokens are re-pointed inside a single
   * SQL transaction, so neither side can observe a half-created rematch room.
   * Colours swap: whoever accepted takes white.
   */
  async acceptRematch(input: {
    roomId: string;
    token: string;
  }): Promise<{ snapshot: RoomSnapshot; session: RoomSession }> {
    const session = await requireSession(input.roomId, input.token);
    await this.ensureFlushed(input.roomId);
    const row = await readGame(input.roomId);
    if (!row) {
      throw new ChessApiError(404, "ROOM_NOT_FOUND", "Room not found.");
    }

    // The accepting side must hold a seat, otherwise a stale token could swap the
    // room out from under two players who are both waiting for their turn.
    assertPlayerIsSeated(row, session.player_id, requiredColor(session.color));

    const offer = (row.rematch_offer ?? null) as {
      fromPlayerId?: string;
      timeControlMs?: number;
      incrementMs?: number;
      createdAtMs?: number;
    } | null;
    if (!offer?.fromPlayerId || offer.fromPlayerId === session.player_id) {
      throw new ChessApiError(
        400,
        "NO_REMATCH_OFFER",
        "There is no rematch offer to accept.",
      );
    }
    if (
      typeof offer.createdAtMs === "number" &&
      Date.now() >
        offer.createdAtMs + REMATCH_OFFER_TTL_MS + EXPIRED_ACCEPT_GRACE_MS
    ) {
      // Past its 15 second window the prompt is gone on the offered side too, so
      // this click can only be a stale page racing its own timer. Nothing is
      // recorded — silence past the window was never an answer — and the dead
      // offer is cleared so it cannot be asked about again.
      try {
        await setGameOffer({
          roomId: input.roomId,
          kind: "rematch",
          offer: null,
          expectedVersion: row.version,
        });
      } catch (error) {
        console.warn("[rematch] could not clear an expired offer", error);
      }
      throw new ChessApiError(
        400,
        "NO_REMATCH_OFFER",
        "The rematch offer has expired.",
      );
    }

    const opponentIsWhite = row.white_player_id === offer.fromPlayerId;
    const opponentSlot = (
      opponentIsWhite ? row.white_player : row.black_player
    ) as RoomPlayer | null;
    const opponentName = opponentSlot?.name ?? "Player";
    const opponentId = offer.fromPlayerId;

    const accepterId = session.player_id;
    const accepterName = session.player_name;

    const nextRoomId = randomRoomId();
    const nextTimeControl = offer.timeControlMs ?? row.time_control_ms;
    const nextIncrement = offer.incrementMs ?? row.increment_ms;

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
    });

    // Two rooms need telling. The old one still has an opponent polling it who has
    // to be pulled into the new game, and the new one has nobody in it yet, so a
    // subscription started against it would otherwise hear nothing at all until the
    // first move.
    notifyRoomChanged(input.roomId);
    notifyRoomChanged(nextRoomId);

    // The token is unchanged: SQL re-pointed the existing session row at the new
    // room, so the caller keeps its credential and only the colour swaps.
    const snapshot = await this.getRoomSnapshot(nextRoomId);
    const nextColor: PlayerColor =
      snapshot.players.white?.id === accepterId ? "white" : "black";
    return {
      snapshot,
      session: {
        token: input.token,
        playerId: accepterId,
        color: nextColor,
        name: accepterName,
      },
    };
  }

  /**
   * Finds the rematch room a finished game points at for this token.
   *
   * This is the reload and expired-cache path. The old room's session cache can
   * still answer for a few seconds after the rematch moved the row, so a client
   * normally follows from the snapshot's pointer. Once that cache is cold the old
   * room answers 401, and this lookup lets the browser recover the new room from
   * the same token instead of treating a completed rematch as a lost seat.
   */
  async resolveRematchRoom(input: {
    roomId: string;
    token: string;
  }): Promise<{ roomId: string } | null> {
    const oldRoom = await readGame(input.roomId);
    if (!oldRoom?.rematch_room_id) return null;
    if (oldRoom.status === "active" || oldRoom.status === "waiting") return null;

    const session = await readSessionByToken(input.token);
    if (!session || session.room_id !== oldRoom.rematch_room_id) return null;
    const wasSeated =
      session.player_id === oldRoom.white_player_id ||
      session.player_id === oldRoom.black_player_id;
    if (!wasSeated) return null;

    const nextRoom = await readGame(session.room_id);
    if (!nextRoom) return null;
    return { roomId: nextRoom.room_id };
  }

  /**
   * The room a still-valid token opens now, and the seat it holds there.
   *
   * A session token outlives the page that was given it: a match can move the
   * token's row into the room it seated the player in, and the browser that lost
   * that response still holds the token under the old room id. Asking where the
   * token lives is what turns that into the game instead of a dead room. The
   * colour and player id come back with it because the stored copy of the
   * session still says what the old seat was, and a recovered page that kept
   * those would show the player the wrong side of the board. Only a room that is
   * still waiting or being played is worth following; a finished one is a
   * result card the caller can already reach from history.
   */
  async resolveSeatRoom(token: string): Promise<{
    roomId: string;
    playerId: string;
    color: PlayerColor | null;
    name: string;
  } | null> {
    const session = await readSessionByToken(token);
    if (!session) return null;
    const row = await readGame(session.room_id);
    if (!row) return null;
    if (row.status !== "active" && row.status !== "waiting") return null;
    return {
      roomId: row.room_id,
      playerId: session.player_id,
      color: (session.color as PlayerColor | null) ?? null,
      name: session.player_name,
    };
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
    roomId: string;
    token: string;
    reason?: string;
  }): Promise<{ reported: boolean }> {
    const session = await requireSession(input.roomId, input.token);
    await this.ensureFlushed(input.roomId);
    const row = await readGame(input.roomId);
    if (!row) {
      throw new ChessApiError(404, "ROOM_NOT_FOUND", "Room not found.");
    }
    if (!session.color) {
      throw new ChessApiError(
        403,
        "NOT_A_PLAYER",
        "Only a player can report an opponent.",
      );
    }
    if (row.opponent_is_bot) {
      throw new ChessApiError(
        400,
        "NOT_A_HUMAN_OPPONENT",
        "There is no opponent to report in a game against the bot.",
      );
    }

    const reporterColor = requiredColor(session.color);
    // The seat ids in `games` are minted per room; the anti-cheat tables are
    // keyed by the stable rating identity, so both sides resolve through the
    // seat's session. A missing session falls back to the seat id rather than
    // dropping the report.
    const seats = await this.ratingSeatKeys(input.roomId);
    const reportedKey =
      (reporterColor === "white" ? seats.black : seats.white) ??
      (reporterColor === "white" ? row.black_player_id : row.white_player_id);
    if (!reportedKey) {
      throw new ChessApiError(
        409,
        "OPPONENT_LEFT",
        "The other player is not in this game.",
      );
    }

    const { submitReport } = await import("@/lib/chess/anti-cheat/reports");
    await submitReport({
      roomId: input.roomId,
      reporterKey: normalizeSeatKey(session.client_id) ?? session.player_id,
      reportedKey,
      reason: input.reason ?? null,
    });

    return { reported: true };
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
    warned: boolean;
    acknowledged: boolean;
  }> {
    const session = await requireSession(input.roomId, input.token);
    const { readWarningForRoom } =
      await import("@/lib/chess/anti-cheat/notify");
    const warning = await readWarningForRoom(
      normalizeSeatKey(session.client_id) ?? session.player_id,
      input.roomId,
    );
    return warning ?? { warned: false, acknowledged: true };
  }

  /**
   * Records that the caller has seen their warning.
   *
   * Separate from reading it so the banner is dismissed by an explicit act rather
   * than by the page having loaded once, which would hide a warning the player
   * never actually saw.
   */
  async acknowledgeMyWarning(input: {
    roomId: string;
    token: string;
  }): Promise<void> {
    const session = await requireSession(input.roomId, input.token);
    const { acknowledgeWarning } =
      await import("@/lib/chess/anti-cheat/notify");
    await acknowledgeWarning(
      normalizeSeatKey(session.client_id) ?? session.player_id,
      input.roomId,
    );
  }

  async sendChatMessage(input: {
    roomId: string;
    token: string;
    kind: ChatMessageType;
    value: string;
  }): Promise<RoomSnapshot> {
    const session = await requireSession(input.roomId, input.token);
    // A spectator holds no seat: the conversation is the players' own.
    requiredColor(session.color);
    await this.ensureFlushed(input.roomId);
    const row = await readGame(input.roomId);
    if (!row) {
      throw new ChessApiError(404, "ROOM_NOT_FOUND", "Room not found.");
    }

    const value = input.value.trim().slice(0, 500);
    if (!value) {
      throw new ChessApiError(
        400,
        "INVALID_MESSAGE",
        "Message cannot be empty.",
      );
    }

    // The same list as every other user-written field. Checked here rather than
    // only in the route so the seat is known: a refusal is recorded against the
    // sender (never the text) and the route has only a token.
    const verdict = filterChatText(value);
    if (!verdict.allowed) {
      await recordModerationBlock({
        scope: "chat",
        category: verdict.category ?? "abuse",
        actorKey: normalizeSeatKey(session.client_id) ?? session.player_id,
        actorName: session.player_name,
        roomId: input.roomId,
      });
      throw new ChessApiError(400, "CHAT_BLOCKED", CHAT_BLOCKED_MESSAGE);
    }

    // A spectator has `color = null`; the schema column is not nullable, so they are
    // recorded as white (the "from white's side" label in the UI) while every
    // mutation stays blocked by requiredColor.
    const color = (session.color ?? "white") as PlayerColor;
    const chatRow = {
      room_id: input.roomId,
      id: randomUUID(),
      sender_color: color as string,
      sender_name: session.player_name,
      type: input.kind,
      value,
      created_at: new Date().toISOString(),
    };
    const { addGameChat } = await import("./supabase-game-store");
    await addGameChat({
      roomId: input.roomId,
      id: chatRow.id,
      senderColor: color,
      senderName: session.player_name,
      type: input.kind,
      value,
    });
    // A live room serves its chat from memory, so the message just written
    // joins the cached rows here rather than waiting for the next read.
    const live = getLiveRoom(input.roomId);
    if (live) rememberLiveChat(live, chatRow);

    // `add_game_chat` does not bump `games.version`, and polling answers 304 when
    // the version is unchanged, so an opponent watching their own version never
    // learns a message arrived. Nudging the version is what makes chat visible to
    // the other player; the CAS keeps concurrent writers from clobbering a move.
    const { bumpGameVersion } = await import("./supabase-game-store");
    await bumpGameVersion(input.roomId, row.version);
    // The bump happened on the database's version, which the overlay's row
    // tracks one write behind: raise both together, or the next poll compares
    // against a version the chat never moved and the message stays invisible
    // to a reconnecting player.
    const liveRoom = getLiveRoom(input.roomId);
    if (liveRoom) {
      liveRoom.row.version += 1;
      liveRoom.row.updated_at = new Date().toISOString();
      liveRoom.persistedVersion = liveRoom.row.version;
    }

    return this.getRoomSnapshot(input.roomId, input.token);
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
  private async settleExpiredFirstMove(
    row: GameRow,
  ): Promise<SettledFirstMove> {
    if (row.status !== "active") return { row, firstMove: null };

    // A bot game is never abandoned for not moving. The window exists so that two
    // people who both walked away from a table do not sit in it forever, and a bot
    // has no way of walking away from anything.
    if (row.opponent_is_bot) {
      rememberOpeningWindowOver(row.room_id);
      return { row, firstMove: null };
    }

    // Once both sides have moved the opening is over. A last_move alone is not
    // proof of that: after white's first move black's window is still running.
    if (Number(row.move_count ?? 0) >= 2) {
      rememberOpeningWindowOver(row.room_id);
      return { row, firstMove: null };
    }
    if (openingWindowsOver.has(row.room_id)) return { row, firstMove: null };

    const live = getLiveRoom(row.room_id);
    if (live && live.pending.length > 0 && Number(row.move_count ?? 0) >= 1) {
      // White's first move is buffered but not mirrored yet: the database
      // still shows white to move and its old timer, and taking that at face
      // value could abort a game whose black window has not even started.
      return { row, firstMove: localFirstMoveState(row) };
    }

    try {
      const opening = await readFirstMoveState(row.room_id);
      // A move may have been buffered while the read was in flight.
      if (
        live &&
        live.pending.length > 0 &&
        Number(live.row.move_count ?? 0) >= 1
      ) {
        return { row, firstMove: localFirstMoveState(live.row) };
      }
      // Still counting, or never counted: leave the row untouched.
      if (opening.msLeft === null && !opening.aborted) {
        // The window was cleared or never started. Neither can reopen, so the read
        // is skipped from here on — see the note above.
        rememberOpeningWindowOver(row.room_id);
        return { row, firstMove: opening };
      }
      if (opening.msLeft !== null && opening.msLeft > 0)
        return { row, firstMove: opening };

      await abortExpiredFirstMoves();
      // The sweep aborts whichever rooms had expired, including this one. Ringing
      // only for this room is deliberate: the others are already being served by
      // whoever happened to poll them.
      notifyRoomChanged(row.room_id);
      // The room just changed underneath us, so the timer read above no longer
      // describes it. Reported as absent, which makes the caller read it again.
      return { row: (await readGame(row.room_id)) ?? row, firstMove: null };
    } catch (error) {
      // The countdown is a courtesy to the players. A failure to resolve it must
      // not stop the board from loading, so the room is served as it stands.
      console.warn(
        "[first-move] could not settle opening timer for room",
        row.room_id,
        error,
      );
      return { row, firstMove: null };
    }
  }

  private async hydrate(
    row: GameRow,
    preloadedFirstMove?: FirstMoveState | null,
    drained?: { whiteMs: number; blackMs: number } | null,
    preloaded?: { moves: MoveHistoryEntry[]; chat: ChatMessage[] } | null,
  ): Promise<RoomSnapshot> {
    // Read-only here: resolving an expired countdown is the job of
    // settleExpiredFirstMove, which runs before hydrate is reached on the read and
    // move paths. This just reports whatever state the room is in.
    //
    // All three reads depend only on the row already in hand, and a Supabase
    // round trip costs a few hundred milliseconds, so they are issued together
    // rather than in sequence: waiting on moves+chat first and only then asking
    // for the timer added a whole extra round trip to every snapshot the poll
    // and the move response returned.
    let moves: MoveHistoryEntry[];
    let chat: ChatMessage[];
    let firstMove: FirstMoveState | null;
    if (preloaded) {
      // A live room already holds its moves and chat; only the opening
      // countdown may still need its one read.
      moves = preloaded.moves;
      chat = preloaded.chat;
      firstMove =
        preloadedFirstMove !== undefined && preloadedFirstMove !== null
          ? preloadedFirstMove
          : row.status === "active"
            ? await this.readOpeningTimer(row)
            : NO_FIRST_MOVE_TIMER;
    } else {
      const [moveRows, chatRows, timer] = await Promise.all([
        readGameMoves(row.room_id),
        readGameChat(row.room_id),
        row.status === "active"
          ? this.readOpeningTimer(row, preloadedFirstMove)
          : NO_FIRST_MOVE_TIMER,
      ]);
      moves = moveRows.map(toMoveEntry);
      chat = chatRows.map(toChatMessage);
      firstMove = timer;
    }
    const parts = gameRowToSnapshotParts(row);

    // The clock is sent already drained to this moment, not as it stood at the
    // last write.
    //
    // The stored value is what the side to move had left when their turn began,
    // and `active_since` is when that was. A client that subtracts its own elapsed
    // time from that pair is comparing two clocks that never met: the anchor is
    // Postgres's, the browser's now is the device's, and a device whose clock sits
    // a few seconds behind shows a few seconds that the server has already charged.
    // That is the shape of the report that brought this in — seconds still on the
    // bar the moment the result card said the seat had lost on time.
    //
    // The drain itself is also not done here. Subtracting this process's clock
    // from Postgres's anchor put the same cross-clock comparison inside the
    // server: the server and the database are two machines, and their distance
    // is exactly the seconds a player gains or loses on the bar. `read_game_clock`
    // drains on the database's own clock and hands the numbers over (`drained`),
    // so every wall on the path — verdict, charge, display — is the same one.
    //
    // Without `drained`, the row's values are passed through as they are: a
    // snapshot built straight after a write carries clocks the database charged
    // in that same write, and a bot game or a finished game has nothing that
    // needs draining.
    if (drained) {
      parts.whiteTimeMs = drained.whiteMs;
      parts.blackTimeMs = drained.blackMs;
    }

    return {
      roomId: row.room_id,
      ...parts,
      moves,
      chatMessages: chat,
      firstMove: firstMove ?? NO_FIRST_MOVE_TIMER,
      // Sent as a duration rather than as an absolute instant on purpose.
      //
      // The client needs to know how much of its matchmaking window is left, and
      // the two clocks involved are not the same: the deadline lives in Postgres
      // and the countdown runs in a browser whose clock may be seconds off. Handing
      // over an absolute timestamp asks the client to compare two clocks, and the
      // error lands in whichever direction the player's clock is wrong — a client
      // running fast would show "no opponent found" while the queue was still
      // accepting them, which is the exact bug the ticket was added to remove.
      //
      // A duration measured here and spent there cannot drift that way. The client
      // starts counting from the moment the response lands, and the network only
      // ever adds to the time before the ticket actually lapses, so the browser
      // always reaches zero after the queue does.
      matchmakingExpiresInMs: remainingTicketMs(row),
      lobbyOpen: row.lobby_open === true,
      createdAt: new Date(row.created_at).getTime(),
      updatedAt: new Date(row.updated_at).getTime(),
    };
  }

  /**
   * Builds a snapshot from a room being played in memory.
   *
   * The moves and the chat come from the overlay, so the response costs no
   * database read at all. The clocks need no drain: every value in the row was
   * charged on this wall when it was written, and the side to move's anchor
   * was set at that same moment.
   */
  private hydrateFromLive(live: LiveRoom): Promise<RoomSnapshot> {
    return this.hydrate(live.row, undefined, null, {
      moves: liveMoveEntries(live),
      chat: liveChatRows(live).map(toChatMessage),
    });
  }

  /**
   * The opening countdown to report alongside a snapshot.
   *
   * A room with a recorded move is past its window by definition — the database
   * clears the timer in the same transaction that records a move — and a room
   * already known to be past one needs no read either. Either answer is "no
   * countdown", so in both cases the request is skipped and a round trip comes off
   * every poll for the rest of the game.
   */
  private readOpeningTimer(
    row: GameRow,
    preloaded?: FirstMoveState | null,
  ): Promise<FirstMoveState> | FirstMoveState {
    if (preloaded !== undefined && preloaded !== null) return preloaded;
    if (row.opponent_is_bot) return NO_FIRST_MOVE_TIMER;
    if (Number(row.move_count ?? 0) >= 2) {
      rememberOpeningWindowOver(row.room_id);
      return NO_FIRST_MOVE_TIMER;
    }
    if (openingWindowsOver.has(row.room_id)) return NO_FIRST_MOVE_TIMER;
    const live = getLiveRoom(row.room_id);
    if (live && live.pending.length > 0) return localFirstMoveState(row);
    return readFirstMoveState(row.room_id).catch(() => NO_FIRST_MOVE_TIMER);
  }
}

function normalizeColor(turn: "w" | "b"): PlayerColor {
  return turn === "w" ? "white" : "black";
}

function requireAdmin() {
  const admin = getSupabaseAdmin();
  if (!admin) {
    throw new ChessApiError(
      503,
      "PERSISTENCE_UNAVAILABLE",
      "Game storage is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.",
    );
  }
  return admin;
}

async function insertSession(input: {
  token: string;
  roomId: string;
  playerId: string;
  playerName: string;
  /** Null for a spectator: seated nowhere, so every action refuses them. */
  color: PlayerColor | null;
  clientId?: string;
}): Promise<void> {
  const admin = requireAdmin();
  const { error } = await admin.rpc("create_game_session", {
    p_token: input.token,
    p_room_id: input.roomId,
    p_player_id: input.playerId,
    p_player_name: input.playerName,
    // The column is nullable and the RPC takes text as-is; the generated types
    // do not know about the spectator (null) case yet.
    p_color: input.color as unknown as string,
    p_client_id: input.clientId ?? "",
  });
  if (error) {
    throw new ChessApiError(
      503,
      "SESSION_FAILED",
      "Could not start the game session.",
    );
  }
}

/**
 * Sessions already resolved, so a poll does not ask the database who the caller is.
 *
 * A session never changes for the life of its room: the seat, the name and the client
 * id are written when the player joins and the token is never reissued. But every poll
 * and every move resolved it again, and from this deployment that is a round trip to a
 * database in another region — measured at ~250ms. A room polled twice a second by two
 * players was paying it four times a second for an answer that could not have changed.
 *
 * Thirty seconds is short enough that a seat removed by hand stops working promptly,
 * and long enough that a game's whole polling life is served from memory. The key is
 * the token's hash rather than the token, for the same reason the database stores the
 * hash: a heap dump is not a set of working session tokens.
 */
const sessionCache = new Map<string, { session: GameSessionRow; expiresAt: number }>();
const SESSION_CACHE_TTL_MS = 30_000;
const SESSION_CACHE_LIMIT = 2_000;

function rememberSession(key: string, session: GameSessionRow): void {
  if (sessionCache.size >= SESSION_CACHE_LIMIT) {
    const oldest = sessionCache.keys().next();
    if (!oldest.done) sessionCache.delete(oldest.value);
  }
  sessionCache.set(key, { session, expiresAt: Date.now() + SESSION_CACHE_TTL_MS });
}

async function requireSession(
  roomId: string,
  token: string,
): Promise<GameSessionRow> {
  // The room id is part of the key so a token from one room can never answer for
  // another, even if two rooms were somehow given the same token.
  const key = `${roomId}:${createHash("sha256").update(`${roomId}:${token}`).digest("hex")}`;
  const cached = sessionCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.session;

  const admin = requireAdmin();
  const { data, error } = await admin.rpc("resolve_game_session", {
    p_room_id: roomId,
    p_token: token,
  });
  if (error || !data) {
    // A rejected token is not remembered: a refusal is exactly the answer that must
    // not be cached, because the next request may be the one with a valid token.
    throw new ChessApiError(401, "UNAUTHORIZED", "Game session is not valid.");
  }
  const session = data as unknown as GameSessionRow;
  rememberSession(key, session);
  return session;
}

/**
 * Finds a session by its token alone, without a room id.
 *
 * A rematch moves the session row to the new room, so the old room can no longer
 * answer for it. This lookup is only used to follow that move: the caller checks
 * that the token's current room is the one the old room points at before handing
 * it back.
 */
async function readSessionByToken(token: string): Promise<GameSessionRow | null> {
  if (!token) return null;
  const admin = requireAdmin();
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const { data, error } = await admin
    .from("game_sessions")
    .select("*")
    .eq("token_hash", tokenHash)
    .limit(1);
  if (error) return null;
  return ((data ?? [])[0] as GameSessionRow | undefined) ?? null;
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
  row: GameRow;
  firstMove: FirstMoveState | null;
}

/**
 * Rooms whose opening countdown can no longer matter.
 *
 * The window is closed either by the first move or by its own expiry, and both
 * outcomes are permanent: `cleared_at` and `aborted_at` are only ever set, never
 * cleared, and a rematch seats both players in a new room id. So a room observed
 * closed never needs the `first_move_state` read again, which takes one round trip
 * off every poll for the rest of the game.
 *
 * A cache is only an optimisation here. It is per server instance and bounded, so
 * a cold instance or a full cache just means the read happens again and the same
 * answer comes back.
 */
const openingWindowsOver = new Set<string>();
const OPENING_WINDOW_CACHE_LIMIT = 2_000;

/**
 * Records that a room's opening window is closed, keeping the cache bounded.
 *
 * The oldest entry is the first one inserted, so dropping it evicts in insertion
 * order. Nothing depends on what survives: a forgotten room is simply read again.
 */
function rememberOpeningWindowOver(roomId: string): void {
  if (openingWindowsOver.size >= OPENING_WINDOW_CACHE_LIMIT) {
    const oldest = openingWindowsOver.values().next();
    if (!oldest.done) openingWindowsOver.delete(oldest.value);
  }
  openingWindowsOver.add(roomId);
}

/**
 * The opening timer computed from the live row while the database mirror still
 * lags behind it.
 *
 * Only the side-to-move window can be open: before white moves that is white's,
 * and after white's buffered first move it is black's, anchored to the moment
 * white's move landed (`active_since`). Reading the database in that gap would
 * report white's already-cleared window and could abort a game that has only
 * just begun.
 */
function localFirstMoveState(row: GameRow): FirstMoveState {
  const seconds = row.time_control_ms < 10 * 60_000 ? 15 : 60
  const plies = Number(row.move_count ?? 0)
  const empty = { msLeft: null, seconds, aborted: false }
  if (plies >= 2) {
    return { msLeft: null, seconds, aborted: false, white: empty, black: empty }
  }
  const anchor = row.active_since ? Date.parse(row.active_since) : dbClockNow()
  const msLeft = Math.max(0, Math.round(anchor + seconds * 1000 - dbClockNow()))
  const active = { msLeft, seconds, aborted: false }
  const white = row.turn === "black" ? empty : active
  const black = row.turn === "black" ? active : empty
  return { msLeft, seconds, aborted: false, white, black }
}

interface GameSessionRow {
  token_hash: string;
  room_id: string;
  player_id: string;
  player_name: string;
  color: PlayerColor | null;
  client_id: string;
}

/**
 * A seat name is shown to the opponent, the lobby and every spectator, so it is
 * held to the same content rule as chat. A refusal is recorded against the
 * browser's seat key (never the name itself, which is the offending text) so a
 * repeat attempt is visible to an administrator.
 */
async function assertAllowedPlayerName(name: string, clientId?: string): Promise<void> {
  const verdict = filterChatText(name);
  if (verdict.allowed) return;
  await recordModerationBlock({
    scope: "player-name",
    category: verdict.category ?? "abuse",
    actorKey: normalizeSeatKey(clientId) ?? null,
  });
  throw new ChessApiError(400, "INVALID_NAME", NAME_BLOCKED_MESSAGE);
}

function requiredColor(color: PlayerColor | null): PlayerColor {
  if (!color) {
    throw new ChessApiError(
      403,
      "SPECTATOR",
      "Spectators cannot act in this room.",
    );
  }
  return color;
}

/**
 * A spectator reads the board, not the players' conversation.
 *
 * A seat-less session (color null) is the only way to watch a room from
 * outside it, and the chat belongs to the two people playing. Applied where the
 * snapshot leaves the service rather than in the page, so a modified client
 * cannot simply ask again.
 */
function hideChatFromSpectator(
  viewer: GameSessionRow | null,
  snapshot: RoomSnapshot,
): RoomSnapshot {
  if (viewer === null || viewer.color !== null) return snapshot;
  if (snapshot.chatMessages.length === 0) return snapshot;
  return { ...snapshot, chatMessages: [] };
}

function assertPlayerIsSeated(
  row: GameRow,
  playerId: string,
  color: PlayerColor,
): void {
  const seated = color === "white" ? row.white_player_id : row.black_player_id;
  if (seated !== playerId) {
    throw new ChessApiError(
      403,
      "NOT_A_PLAYER",
      "You are not a player in this room.",
    );
  }
}

/**
 * Authorises a turn-taking action: the caller must hold the seat and the game must
 * still be running.
 */
function assertPlayerMayAct(
  row: GameRow,
  playerId: string,
  color: PlayerColor,
): void {
  assertPlayerIsSeated(row, playerId, color);
  if (row.status === "waiting") {
    throw new ChessApiError(
      409,
      "ROOM_NOT_ACTIVE",
      "The game has not started yet.",
    );
  }
  if (row.status !== "active") {
    throw new ChessApiError(409, "GAME_FINISHED", "This game is already over.");
  }
}

/**
 * A rematch may only be offered once the game is over, and by a seated player.
 *
 * This is deliberately not `assertPlayerMayAct`: that guard rejects terminal states,
 * which would make rematch impossible exactly when it is wanted.
 */
function assertPlayerMayRematch(
  row: GameRow,
  playerId: string,
  color: PlayerColor,
): void {
  assertPlayerIsSeated(row, playerId, color);
  if (
    row.status !== "checkmate" &&
    row.status !== "draw" &&
    row.status !== "timeout"
  ) {
    throw new ChessApiError(
      409,
      "GAME_NOT_FINISHED",
      "A rematch can only be offered after the game ends.",
    );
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
  roomId: string;
  playerId: string;
  playerName: string;
  attempts?: number;
}): Promise<PlayerColor> {
  const attempts = input.attempts ?? 3;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const current = await readGame(input.roomId);
    if (!current) {
      throw new ChessApiError(404, "ROOM_NOT_FOUND", "Room not found.");
    }
    if (current.status !== "waiting") {
      throw new RoomFullError();
    }
    if (current.white_player_id === input.playerId) return "white";
    if (current.black_player_id === input.playerId) return "black";
    if (current.white_player_id !== null && current.black_player_id !== null) {
      throw new RoomFullError();
    }

    const color: PlayerColor =
      current.white_player_id === null ? "white" : "black";
    try {
      await joinGame({
        roomId: input.roomId,
        playerId: input.playerId,
        playerName: input.playerName,
        expectedVersion: current.version,
      });
      return color;
    } catch (error) {
      // Someone else committed first: re-read and try again.
      if (error instanceof StaleGameVersionError && attempt < attempts - 1) {
        continue;
      }
      throw error;
    }
  }

  throw new RoomFullError();
}

function toMoveEntry(row: {
  from_square: string;
  to_square: string;
  san: string;
  piece: string | null;
  created_at: string;
  white_time_ms: number;
  black_time_ms: number;
  ply: number;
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

function toChatMessage(row: {
  id: string;
  sender_color: string;
  sender_name: string;
  type: string;
  value: string;
  created_at: string;
}): ChatMessage {
  return {
    id: row.id,
    senderColor: row.sender_color as PlayerColor,
    senderName: row.sender_name,
    type: (row.type as ChatMessageType) ?? "text",
    value: row.value,
    createdAt: new Date(row.created_at).getTime(),
  };
}

function randomRoomId(): string {
  return randomUUID().replace(/-/g, "").slice(0, 10);
}

/**
 * How much of a matchmaking ticket is left, in milliseconds, clamped at zero.
 *
 * Null means the room carries no ticket — a private invite room, or a game already
 * under way — and the client is expected to read that as "no countdown", not as
 * "expired". An expired ticket still reports zero, which is what lets the room page
 * distinguish a player who has run out of time from one who was never queued.
 */
function remainingTicketMs(row: GameRow): number | null {
  if (!row.matchmaking_open || row.matchmaking_expires_at === null) return null;
  const expiresAt = new Date(row.matchmaking_expires_at).getTime();
  if (Number.isNaN(expiresAt)) return null;
  return Math.max(0, expiresAt - Date.now());
}

const QUICK_MATCH_LOCKS_KEY = "__chillichessQuickMatchLocks";

type QuickMatchLocks = Map<string, Promise<void>>;

/**
 * Per-client match locks, shared across Next's per-route bundles.
 *
 * The room service itself lives on `globalThis` for the same reason: a module-level
 * map is re-created in every bundle, and two tabs served by two compilations of
 * this file would take two different locks and race again. `connection-lag.ts`
 * keeps its records the same way.
 */
function quickMatchLocks(): QuickMatchLocks {
  const scope = globalThis as unknown as Record<string, unknown>;
  const existing = scope[QUICK_MATCH_LOCKS_KEY] as QuickMatchLocks | undefined;
  if (existing) return existing;
  const created: QuickMatchLocks = new Map();
  scope[QUICK_MATCH_LOCKS_KEY] = created;
  return created;
}

/**
 * Runs `match` after every earlier match for the same client has finished.
 *
 * A promise chain rather than a boolean, because a third request must wait for the
 * second as well as the first. The map entry is removed only while this call is its
 * tail, so a newer waiter's chain is never dropped from underneath it.
 */
async function withQuickMatchLock<T>(
  clientId: string | undefined,
  match: () => Promise<T>,
): Promise<T> {
  if (!clientId) return match();

  const locks = quickMatchLocks();
  const previous = locks.get(clientId) ?? Promise.resolve();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => held);
  locks.set(clientId, tail);

  await previous.catch(() => undefined);
  try {
    return await match();
  } finally {
    release();
    if (locks.get(clientId) === tail) locks.delete(clientId);
  }
}

/**
 * Atomically finds and seats an open room. Doing the SELECT and the UPDATE in one
 * function is what stops two seekers from both reading the same waiting room.
 */
async function claimWaitingRoom(input: {
  playerId: string;
  playerName: string;
  timeControlMs: number;
  incrementMs: number;
  matchAnyTimeControl: boolean;
  excludeRoomId?: string;
  clientId?: string;
  playerRating?: number | null;
}): Promise<{ roomId: string; color: PlayerColor } | null> {
  const admin = requireAdmin();
  const { data, error } = await admin.rpc("claim_waiting_room", {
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
  });
  if (error) {
    throw new ChessApiError(
      503,
      "MATCH_FAILED",
      "Could not join the matchmaking queue.",
    );
  }
  const row = (data ?? []) as unknown as {
    out_room_id: string;
    out_version: number;
    out_color: PlayerColor;
    out_status: string;
  }[];
  const claim = row[0];
  if (!claim) return null;
  return { roomId: claim.out_room_id, color: claim.out_color };
}

/**
 * Seats both players in a fresh room and repoints both session tokens in one
 * transaction. Splitting this across the route would let one client see a rematch
 * room where the other player is not yet seated.
 */
async function acceptRematchRpc(input: {
  oldRoomId: string;
  newRoomId: string;
  whitePlayerId: string;
  whitePlayerName: string;
  blackPlayerId: string;
  blackPlayerName: string;
  timeControlMs: number;
  incrementMs: number;
  startFen: string;
}): Promise<void> {
  const admin = requireAdmin();
  const { error } = await admin.rpc("accept_rematch", {
    p_old_room_id: input.oldRoomId,
    p_new_room_id: input.newRoomId,
    p_white_player_id: input.whitePlayerId,
    p_white_player_name: input.whitePlayerName,
    p_black_player_id: input.blackPlayerId,
    p_black_player_name: input.blackPlayerName,
    p_time_control_ms: input.timeControlMs,
    p_increment_ms: input.incrementMs,
    p_start_fen: input.startFen,
  });
  if (error) {
    throw new ChessApiError(
      503,
      "REMATCH_FAILED",
      "Could not start the rematch.",
    );
  }
}

export function getSupabaseRoomService(): SupabaseRoomService {
  const globalForService = globalThis as unknown as {
    supabaseRoomService?: SupabaseRoomService;
  };
  const service = (globalForService.supabaseRoomService ??= new SupabaseRoomService());
  startDisconnectSweeper((roomId, seat) => service.abandonDisconnectedSeat(roomId, seat));
  return service;
}

export { StaleGameVersionError, RoomFullError };
