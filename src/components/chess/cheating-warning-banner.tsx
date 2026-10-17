"use client";

import { useState } from "react";
import { ShieldAlert, X } from "lucide-react";

/**
 * The banner shown to a player who has been warned.
 *
 * The wording comes from the server, which is where the policy about what a
 * player is told lives. This component deliberately shows nothing else: no
 * measurements, no comparison to their own level, nothing about which move or
 * which game. Telling a player what tripped the detector would turn it into a
 * description of how to avoid it.
 *
 * The dismissal is explicit rather than automatic. Dismissing on load would hide
 * a warning the player never actually saw, and a warning that silently appears
 * and disappears teaches them that this banner is noise.
 */
export function CheatingWarningBanner({
  message,
  onDismiss,
}: {
  message: string;
  onDismiss: () => void;
}) {
  const [dismissed, setDismissed] = useState(false);

  if (dismissed) return null;

  return (
    <div
      role="alert"
      data-testid="cheating-warning-banner"
      // Sits between the opponent's tag and the board, so it is drawn on the panel
      // colour with an amber rule down its start edge rather than as a floating
      // card: a warning about this specific game belongs to this position on the page.
      className="flex items-start gap-3 rounded-[4px] bg-[#262421] p-3 text-sm text-amber-100"
    >
      <ShieldAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
      <p className="flex-1 leading-relaxed">{message}</p>
      <button
        type="button"
        onClick={() => {
          setDismissed(true);
          onDismiss();
        }}
        aria-label="بستن هشدار"
        className="shrink-0 rounded-[4px] p-1 text-amber-300/70 transition hover:bg-[#403d39] hover:text-amber-100"
      >
        <X aria-hidden className="h-4 w-4" />
      </button>
    </div>
  );
}