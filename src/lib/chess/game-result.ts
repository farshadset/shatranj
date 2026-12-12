import type { RoomSnapshot } from "@/lib/chess/types";

// Set when a player gave up while the opening countdown was still running, as
// opposed to the window simply running out on its own.
export const FIRST_MOVE_ABORT_REASON = "aborted: nobody made the first move";
export const FIRST_MOVE_CONCEDED_REASON = "aborted: opening conceded";
// A bot game is abandoned when the player starts another one against a different
// rung. It has no clock, so it must never be recorded as a timeout.
export const BOT_REPLACED_REASON = "aborted: replaced by a new bot game";

/**
 * How each stored draw reason reads on the card.
 *
 * The stored reasons are English on purpose: `site-games` classifies them by exact
 * string when it builds the history, and changing what the database holds would mean
 * rewriting history to translate a label. Only the display is translated here, so the
 * card never shows the database's own words to a player.
 */
const DRAW_REASON_TEXT: Record<string, string> = {
  "draw by agreement": "تساوی توافقی",
  stalemate: "تساوی — پات",
  "insufficient material": "تساوی — مهره ناکافی",
  "threefold repetition": "تساوی — تکرار سه‌باره",
  "fifty-move rule": "تساوی — قانون ۵۰ حرکت",
  "move limit": "تساوی — سقف حرکات بازی",
};

/** True when a reason is already in Persian, so a newer one still reads properly. */
const hasPersian = (text: string): boolean => /[\u0600-\u06FF]/.test(text);

export function gameResultText(snapshot: RoomSnapshot): string {
  if (snapshot.status === "draw") {
    // Shown instead of a rating change: nobody played, so nobody won or lost.
    if (snapshot.drawReason === FIRST_MOVE_ABORT_REASON) {
      return "بازی لغو شد — هیچ‌کس حرکت اول را انجام نداد. ریتینگ تغییری نکرد.";
    }
    if (snapshot.drawReason === FIRST_MOVE_CONCEDED_REASON) {
      return "بازی لغو شد — یکی از بازیکنان انصراف داد. ریتینگ تغییری نکرد.";
    }
    if (snapshot.drawReason === BOT_REPLACED_REASON) {
      return "بازی لغو شد — بازی با ربات دیگری شروع شد.";
    }
    if (snapshot.drawReason?.startsWith("aborted:")) {
      return "بازی لغو شد — بازی بدون نتیجه بسته شد.";
    }
    if (!snapshot.drawReason) return "تساوی";
    const known = DRAW_REASON_TEXT[snapshot.drawReason.trim().toLowerCase()];
    if (known) return known;
    // A reason nobody taught this list still gets read in Persian when it already is;
    // anything else falls back to the bare result rather than leaking English onto the
    // card.
    return hasPersian(snapshot.drawReason) ? snapshot.drawReason : "تساوی";
  }
  if (snapshot.status === "timeout") {
    // A timeout without a winner is not a flag fall: the room was closed without a
    // result — an abandoned game, or a bot game replaced by a new one. Naming a
    // winner here is what produced the drawn title over "black won on time".
    if (!snapshot.winner) {
      if (snapshot.drawReason?.includes("replaced by a new bot game")) {
        return "بازی لغو شد — بازی با ربات دیگری شروع شد.";
      }
      return "بازی لغو شد — بازی بدون نتیجه بسته شد.";
    }
    return `${snapshot.winner === "white" ? "سفید" : "مشکی"} برنده شد (زمان ${
      snapshot.winner === "white" ? "مشکی" : "سفید"
    } تمام شد)`;
  }
  if (snapshot.status === "checkmate") {
    if (snapshot.drawReason?.includes("resigned")) {
      // The stored reason is English ("farshad7 resigned") because site-games
      // classifies it by that substring; only the display is Persian.
      const name = snapshot.drawReason
        .replace(/\s*resigned\s*$/i, "")
        .trim();
      return `${name} انصراف داد.`;
    }
    return `${snapshot.winner === "white" ? "سفید" : "مشکی"} با مات برنده شد`;
  }
  return "";
}
