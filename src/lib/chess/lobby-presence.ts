import {
  abandonWaitingRoom,
  findClientLobbyRoomIds,
  findClientQueueRoomIds,
} from './supabase-game-store'

/**
 * Takes this browser's lobby advertisements down.
 *
 * An advertisement says "I am waiting for a game"; it stops being honest the
 * moment its owner starts something else, so every entry into another activity
 * (a new game, a classroom) withdraws it. Best effort by design: an activity that
 * already started must not be undone because a stale row would not delete - the
 * row has its own deadline anyway.
 *
 * Returns how many rows were actually withdrawn, for the caller's log line.
 */
export async function withdrawLobbyAdvertisements(clientId: string): Promise<number> {
  if (!clientId) return 0
  let withdrawn = 0
  for (const correspondence of [false, true]) {
    const roomIds = await findClientLobbyRoomIds(clientId, correspondence)
    for (const roomId of roomIds) {
      if (await abandonWaitingRoom(roomId, clientId)) withdrawn += 1
    }
  }
  return withdrawn
}

/**
 * Hands back this browser's quick-match tickets.
 *
 * A ticket says "I am waiting to be matched right now"; the moment its owner
 * starts something else (a bot game, a classroom, a private room) it is a ghost
 * the queue may still seat a stranger into. Unlike the lobby advertisement this
 * is not a choice the player published - it is a claim the queue is working on -
 * so it is withdrawn, not replaced.
 *
 * Expired tickets are included: they are no longer claimable, but they are
 * still this client's rows and leaving them behind is what let one browser own
 * a trail of ghost rooms.
 */
export async function withdrawQueueTickets(clientId: string): Promise<number> {
  if (!clientId) return 0
  let withdrawn = 0
  for (const roomId of await findClientQueueRoomIds(clientId)) {
    if (await abandonWaitingRoom(roomId, clientId)) withdrawn += 1
  }
  return withdrawn
}

/*
 * TODO(clubs): entering the clubs section does not withdraw the advertisement
 * yet, only starting an actual activity does (a new chess room, a classroom,
 * or a club war game, which is a chess room).
 *
 * Goal: opening the clubs section should also count as "busy elsewhere" and
 * take the advertisement down. It is left for when the clubs section is
 * finished, because two things are missing for it now:
 *   - a stable seat identity on that side: the lobby row is keyed by
 *     `client_id` (the browser's, or `u:<rating_key>` once signed in) and the
 *     clubs viewer only carries a profile id and username;
 *   - a decision about what counts as entry: a page visit or a real action.
 *
 * The clean shape when we get there is one endpoint, "withdraw every lobby
 * advertisement of this browser" (`x-chess-client-id`, the same header the
 * lobby list already trusts), that any section can call on a meaningful entry
 * instead of each feature learning the waiting-room tables.
 */
