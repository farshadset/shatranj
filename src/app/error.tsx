"use client"

import { useEffect } from "react"
import { reportClientError } from "@/lib/telemetry/client"

/**
 * The app's own error page, shown when a render or effect throws and nothing
 * closer catches it. Next's built-in fallback only says a client-side exception
 * happened; this one speaks Persian, offers a way back in, and — importantly —
 * survives the two failure modes this deployment actually produces:
 *
 * 1. A tab that sat open across a deploy. Its lazily-loaded chunks carry hashes
 *    that no longer exist on the server, so the next navigation fails with
 *    `ChunkLoadError`/`Loading chunk … failed`. A reload fetches the fresh
 *    document and fixes it, so it is done automatically.
 * 2. The service worker's offline fallback serving an older document (the
 *    network flaking at the wrong moment). Same cure: the reload goes back
 *    through the worker, which is network-first for navigations.
 *
 * The auto-reload is rate-limited through `sessionStorage` (60s) so a persisting
 * crash cannot become a reload loop — after one attempt the buttons take over.
 */

const CHUNK_ERROR =
  /Loading chunk|ChunkLoadError|dynamically imported|Failed to fetch dynamically/i
const RELOAD_KEY = "chilli-error-reload-at"
const RELOAD_COOLDOWN_MS = 60_000

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("[app] client error:", error)
    // Reported before the reload below: an error boundary can navigate away
    // faster than the telemetry queue's timer, and this is the one error the
    // browser is certain to have seen.
    try {
      reportClientError(error, {
        name: "route-error",
        detail: { digest: error.digest, chunk: CHUNK_ERROR.test(error.message) },
      })
    } catch {
      // The error page must not fail because the reporter did.
    }
    if (!CHUNK_ERROR.test(error.message)) {
      return
    }
    let last = 0
    try {
      last = Number(window.sessionStorage.getItem(RELOAD_KEY) ?? 0)
    } catch {
      // Storage refusing to read only means the timer defaults to "allowed".
    }
    if (Date.now() - last < RELOAD_COOLDOWN_MS) {
      return
    }
    try {
      window.sessionStorage.setItem(RELOAD_KEY, String(Date.now()))
    } catch {
      // A refusal to write would make every crash reload once; the cooldown
      // read above already bounded that.
    }
    window.location.reload()
  }, [error])

  return (
    <div
      dir="rtl"
      className="flex min-h-screen items-center justify-center bg-[#E8E2D4] px-4"
    >
      <div className="w-full max-w-md rounded-xl border border-[#bdb6a8] bg-[#E8E2D4] p-6 text-center shadow-lg">
        <p className="mb-2 text-lg font-bold text-[#1E1E1E]">مشکلی پیش آمد</p>
        <p className="mb-6 text-sm leading-6 text-[#5b564d]">
          یک خطای غیرمنتظره در مرورگر رخ داد. دوباره تلاش کنید؛ اگر نشد، صفحه را
          تازه‌سازی کنید.
        </p>
        <div className="flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={reset}
            className="rounded-lg bg-[#3A7D78] px-4 py-2 text-sm font-bold text-white transition hover:bg-[#2f6864]"
          >
            دوباره تلاش کن
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-lg border border-[#bdb6a8] px-4 py-2 text-sm font-bold text-[#5b564d] transition hover:border-[#8a8377] hover:text-[#1E1E1E]"
          >
            تازه‌سازی صفحه
          </button>
        </div>
      </div>
    </div>
  )
}
