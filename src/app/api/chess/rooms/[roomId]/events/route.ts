import { asApiError } from "@/lib/chess/http";
import { waitForRoomChange } from "@/lib/chess/realtime-notify";
import { getSupabaseRoomService } from "@/lib/chess/supabase-room-service";

/**
 * The room's doorbell, held open by the browser.
 *
 * The client keeps one of these requests waiting and the server answers it the
 * moment anything in the room is written. That is what lets the other player see a
 * move without a trip through Supabase Realtime and without waiting out the poll
 * interval — on an Iranian network, the Supabase WebSocket was the slow hop, and
 * when it was blocked the client fell back to a 300ms poll that cost far more than
 * this.
 *
 * The answer carries no game state: `changed` is a single boolean, and the client
 * responds exactly as it responds to a poll, by asking the authenticated snapshot
 * endpoint with its own token. The seat is still checked before the request is
 * held, so the waiters in memory belong to the people actually in the room.
 *
 * `dynamic` because a cached doorbell is not a doorbell.
 */
export const dynamic = "force-dynamic";

/** How long a request is held before answering "nothing yet". */
const WAIT_MS = 15_000;

export async function GET(request: Request, props: { params: Promise<{ roomId: string }> }): Promise<Response> {
  const params = await props.params;
  const roomId = params.roomId.trim().toLowerCase();
  const token = (request.headers.get("x-room-token") ?? "").trim();

  try {
    // The session read behind this is cached, so this is not a database query per
    // held request — only per player per half-minute.
    await getSupabaseRoomService().assertSeat(roomId, token);
  } catch (error: unknown) {
    const apiError = asApiError(error);
    return new Response(
      JSON.stringify({ error: { code: apiError.code, message: apiError.message } }),
      {
        status: apiError.status,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      },
    );
  }

  const changed = await waitForRoomChange(roomId, WAIT_MS, request.signal);

  return new Response(JSON.stringify({ changed }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      // The CDN must never answer this from a cache: the whole value is that the
      // answer is decided now, by this process.
      "Cache-Control": "no-store, max-age=0",
    },
  });
}
