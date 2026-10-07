"use client";

import { useState } from "react";
import { Flag } from "lucide-react";
import { REPORT_REASONS, reportOpponent } from "@/lib/chess/client";
import type { ReportReasonId } from "@/lib/chess/client";

/**
 * The control a player uses to report their opponent.
 *
 * Two decisions are baked in rather than left to the caller.
 *
 * It is never shown against the bot. Beating a weak bot needs no engine, so
 * reporting there is noise, and offering the option invites players who lose to
 * the bot to press it.
 *
 * It reports success immediately and unregisters itself. There is no confirmation
 * step and no way to see who was reported: a report is a statement, not a
 * negotiation, and the player is not entitled to a status report on someone else's
 * account.
 */
export function ReportOpponentControl({
  roomId,
  token,
  opponentIsBot,
  disabled,
}: {
  roomId: string;
  token: string;
  opponentIsBot: boolean;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReportReasonId | "">("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [failed, setFailed] = useState(false);

  if (opponentIsBot || sent) return null;

  const submit = async () => {
    if (sending) return;
    setSending(true);
    setFailed(false);
    try {
      await reportOpponent({ roomId, token, reason: reason || undefined });
      setSent(true);
    } catch {
      // A failed report is retryable, so the control stays open rather than
      // pretending it worked. Silently doing nothing would leave the player
      // believing a report had been filed.
      setFailed(true);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        disabled={disabled || sending}
        data-testid="report-opponent-button"
        className="flex items-center gap-1.5 rounded px-2 py-1 text-xs text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
      >
        <Flag aria-hidden className="h-3.5 w-3.5" />
        گزارش تقلب
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="گزارش تقلب"
          className="absolute bottom-full right-0 z-20 mb-2 w-60 rounded-lg border border-border bg-card p-3 text-start shadow-xl"
        >
          <p className="mb-2 text-xs leading-relaxed text-muted-foreground">
            اگر فکر می‌کنید حریف شما از موتور شطرنج استفاده کرده، گزارش دهید. گزارش شما
            بررسی می‌شود و به حریف شما اطلاع داده نمی‌شود.
          </p>

          <ul className="mb-3 space-y-1">
            {REPORT_REASONS.map((option) => (
              <li key={option.id}>
                <label className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 text-xs hover:bg-accent">
                  <input
                    type="radio"
                    name="report-reason"
                    value={option.id}
                    checked={reason === option.id}
                    onChange={() => setReason(option.id)}
                    className="accent-destructive"
                  />
                  {option.label}
                </label>
              </li>
            ))}
          </ul>

          {failed && (
            <p role="alert" className="mb-2 text-xs text-destructive">
              ارسال نشد. دوباره تلاش کنید.
            </p>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={submit}
              disabled={sending}
              data-testid="report-opponent-submit"
              className="flex-1 rounded bg-destructive/90 px-2 py-1 text-xs text-destructive-foreground transition hover:bg-destructive disabled:opacity-50"
            >
              {sending ? "در حال ارسال…" : "ارسال گزارش"}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded px-2 py-1 text-xs text-muted-foreground transition hover:bg-accent"
            >
              انصراف
            </button>
          </div>
        </div>
      )}
    </div>
  );
}