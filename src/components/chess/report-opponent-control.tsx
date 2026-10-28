"use client";

import { useState } from "react";
import { Flag } from "lucide-react";
import { REPORT_REASONS, reportOpponent } from "@/lib/chess/client";
import type { ReportReasonId } from "@/lib/chess/client";
import { showAppToast } from "@/components/ui/app-toast";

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
  locked,
}: {
  roomId: string;
  token: string;
  opponentIsBot: boolean;
  disabled?: boolean;
  /** The game has not begun: the flag shows, but a click only explains itself. */
  locked?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReportReasonId | "">("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [failed, setFailed] = useState(false);

  const gated = opponentIsBot || locked || sent;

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
        onClick={() => {
          if (gated) {
            if (locked) {
              showAppToast("بعد از شروع بازی میتوان روی این گزینه را انتخاب کرد.");
            }
            return;
          }
          setOpen((value) => !value);
        }}
        disabled={disabled || sending}
        data-testid="report-opponent-button"
        title={locked ? "بعد از شروع بازی قابل انتخاب است" : "گزارش تقلب"}
        aria-label="گزارش تقلب"
        className={`rounded-[4px] p-2 transition-colors hover:bg-[#403d39] hover:text-[#b23c3c] ${
          gated ? "text-[#5e4a4a]" : "text-[#8f2f2f]"
        }`}
      >
        <Flag aria-hidden className="h-5 w-5" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="گزارش تقلب"
          className="absolute right-0 top-full z-20 mt-2 max-h-[calc(100dvh-8rem)] w-60 overflow-y-auto rounded-[4px] bg-[#262421] p-3 text-start shadow-[0_10px_24px_rgba(0,0,0,0.45)]"
        >
          <p className="mb-2 text-xs leading-relaxed text-[#b9b5ae]">
            اگر فکر می‌کنید حریف شما از موتور شطرنج استفاده کرده، گزارش دهید. گزارش شما
            بررسی می‌شود و به حریف شما اطلاع داده نمی‌شود.
          </p>

          <ul className="mb-3 space-y-1">
            {REPORT_REASONS.map((option) => (
              <li key={option.id}>
                <label className="flex cursor-pointer items-center gap-2 rounded-[4px] px-1 py-0.5 text-xs text-[#f0f0f0] hover:bg-[#403d39]">
                  <input
                    type="radio"
                    name="report-reason"
                    value={option.id}
                    checked={reason === option.id}
                    onChange={() => setReason(option.id)}
                    className="accent-[#81b64c]"
                  />
                  {option.label}
                </label>
              </li>
            ))}
          </ul>

          {failed && (
            <p role="alert" className="mb-2 text-xs text-red-300">
              ارسال نشد. دوباره تلاش کنید.
            </p>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={submit}
              disabled={sending}
              data-testid="report-opponent-submit"
              className="flex-1 rounded-[4px] bg-[#81b64c] px-2 py-1 text-xs font-semibold text-white transition-colors hover:bg-[#95cf5b] disabled:opacity-50"
            >
              {sending ? "در حال ارسال…" : "ارسال گزارش"}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-[4px] bg-[#403d39] px-2 py-1 text-xs text-[#f0f0f0] transition-colors hover:bg-[#4a4744]"
            >
              انصراف
            </button>
          </div>
        </div>
      )}
    </div>
  );
}