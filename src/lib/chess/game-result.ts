import type { RoomSnapshot } from "@/lib/chess/types";

// Set when a player gave up while the opening countdown was still running, as
// opposed to the window simply running out on its own.
export const FIRST_MOVE_ABORT_REASON = "aborted: nobody made the first move";
export const FIRST_MOVE_CONCEDED_REASON = "aborted: opening conceded";

export function gameResultText(snapshot: RoomSnapshot): string {
  if (snapshot.status === "draw") {
    // Shown instead of a rating change: nobody played, so nobody won or lost.
    if (snapshot.drawReason === FIRST_MOVE_ABORT_REASON) {
      return "بازی لغو شد — هیچ‌کس حرکت اول را انجام نداد. ریتینگ تغییری نکرد.";
    }
    if (snapshot.drawReason === FIRST_MOVE_CONCEDED_REASON) {
      return "بازی لغو شد — یکی از بازیکنان انصراف داد. ریتینگ تغییری نکرد.";
    }
    return snapshot.drawReason ? `تساوی — ${snapshot.drawReason}` : "تساوی";
  }
  if (snapshot.status === "timeout") {
    return `${snapshot.winner === "white" ? "سفید" : "مشکی"} برنده شد (پایان زمان)`;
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
