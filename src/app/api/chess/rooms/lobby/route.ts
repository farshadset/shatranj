import { getSupabaseRoomService } from "@/lib/chess/supabase-room-service";
import { asApiError, jsonResponse } from "@/lib/chess/http";

/**
 * Forced dynamic for the same reason the room snapshot route is: this is polled, and
 * its whole purpose is to change. A cached answer would keep offering seats that have
 * since been taken, which is worse than showing a stale list for a moment because the
 * join would then fail on a room that no longer exists.
 */
export const dynamic = "force-dynamic";

/**
 * The public list of waiting games.
 *
 * A GET on the rooms collection rather than a query flag on the create route, because
 * the lobby is read far more often than a game is opened and it needs no body. The
 * rooms collection is also where a caller expects "the games that exist" to live.
 *
 * The plain GET reads everything waiting — the fast games and the day-long ones —
 * merged newest-first, because the daily request somebody posts from the quick tab
 * waits in the same lobby everything else waits in. `?correspondence=1` keeps reading
 * the correspondence rows alone, and exists for callers that still want the split.
 *
 * `no-store` because the answer changes every time a game is taken, and a cached list
 * would offer seats that are already gone.
 */
export async function GET(request: Request): Promise<Response> {
  try {
    // The caller's browser identity, so the list can mark the games they opened. It is
    // optional: a caller without one still gets the list, and every row reads as not
    // theirs rather than the request being refused.
    const clientId = (request.headers.get("x-chess-client-id") ?? "").trim();
    const wantsCorrespondenceOnly =
      new URL(request.url).searchParams.get("correspondence") === "1";
    const games = await getSupabaseRoomService().listLobbyGames(
      clientId || undefined,
      wantsCorrespondenceOnly ? true : undefined,
    );
    return jsonResponse({ games });
  } catch (error: unknown) {
    const apiError = asApiError(error);
    return jsonResponse(
      { error: { code: apiError.code, message: apiError.message } },
      apiError.status,
    );
  }
}
