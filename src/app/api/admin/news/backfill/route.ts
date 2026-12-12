import { jsonResponse } from "@/lib/chess/http";
import { isAdminApiRequest } from "@/lib/admin/guard";
import { backfillNewsBatch } from "@/lib/news/backfill-batch";
import { invalidateNewsFeed } from "@/lib/news/aggregator";
import { newsIsLocalOnly } from "@/lib/news/local-mode";

/**
 * One batch of the six-month scrape, for the desk's button.
 *
 * Each call reads the feeds, takes the newest articles the store does not yet hold, and
 * carries only those through the translator. The response names what is left, so the desk
 * keeps calling until `remaining` is zero — the shape is the whole reason this works
 * inside one request's time limit, where a single call that did the whole walk would
 * simply die halfway. Everything enters as a draft; publishing stays on the desk.
 */

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  if (!(await isAdminApiRequest())) {
    return jsonResponse(
      { error: { code: "UNAUTHORISED", message: "دسترسی مجاز نیست." } },
      401,
    );
  }

  // Scraping is the laptop's job on the hosted site. The desk reaches the laptop's
  // bridge directly for this, so a request that arrived here means the bridge is not
  // connected and the work would otherwise run on Arvan instead.
  if (newsIsLocalOnly()) {
    return jsonResponse(
      {
        error: {
          code: "LOCAL_ONLY",
          message:
            "جمع‌آوری اخبار فقط از لپ‌تاپ انجام می‌شود. پل لپ‌تاپ را وصل کنید (npm run deepseek:bridge).",
        },
      },
      403,
    );
  }

  try {
    const body = (await request.json().catch(() => null)) as {
      fideStartPage?: unknown;
    } | null;
    const outcome = await backfillNewsBatch({
      fideStartPage:
        typeof body?.fideStartPage === "number"
          ? body.fideStartPage
          : undefined,
    });
    if (outcome.stored > 0 || outcome.retried > 0) {
      // The reader's feed is built from a ten-minute snapshot, and fresh drafts that do
      // not clear it leave publishes sitting behind publish choices already made.
      invalidateNewsFeed();
    }
    return jsonResponse(outcome, 200);
  } catch (error) {
    console.warn("[admin/news/backfill] failed", error);
    return jsonResponse(
      { error: { code: "BACKFILL_FAILED", message: "اسکرپ اخبار انجام نشد." } },
      503,
    );
  }
}
