"use client"

import { useEffect, useRef, useState } from "react"
import { reportClientError } from "@/lib/telemetry/client"
import { toPersianDigits } from "@/lib/news/format"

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
 * crash cannot become a reload loop — after one attempt the button takes over.
 * The button carries its own shorter stamp (5s) so a burst of taps cannot
 * hammer the server either.
 */

const CHUNK_ERROR =
  /Loading chunk|ChunkLoadError|dynamically imported|Failed to fetch dynamically/i
const RELOAD_KEY = "chilli-error-reload-at"
const RELOAD_COOLDOWN_MS = 60_000
const RETRY_KEY = "chilli-error-retry-at"
const RETRY_COOLDOWN_MS = 5_000

function readRetryCooldown(): number {
  try {
    const last = Number(window.sessionStorage.getItem(RETRY_KEY) ?? 0)
    return Math.max(0, Math.ceil((RETRY_COOLDOWN_MS - (Date.now() - last)) / 1000))
  } catch {
    return 0
  }
}

export default function AppError({
  error,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  const [retryIn, setRetryIn] = useState(readRetryCooldown)
  const retryingRef = useRef(false)

  useEffect(() => {
    if (retryIn <= 0) {
      return
    }
    const timer = window.setTimeout(() => setRetryIn((s) => Math.max(0, s - 1)), 1000)
    return () => window.clearTimeout(timer)
  }, [retryIn])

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

  const handleRetry = () => {
    if (retryingRef.current || retryIn > 0) {
      return
    }
    retryingRef.current = true
    try {
      window.sessionStorage.setItem(RETRY_KEY, String(Date.now()))
    } catch {
      // Without storage the guard is the ref alone; a reload still ends the page.
    }
    window.location.reload()
  }

  return (
    <div
      dir="rtl"
      className="flex min-h-screen flex-col items-center justify-center gap-6 bg-[#161616] px-4 py-10"
    >
      <img
        src="/images/site-error.png"
        alt="سایت در حال به‌روزرسانی است"
        className="h-auto max-h-[55vh] w-auto max-w-full"
      />
      <div className="max-w-md space-y-2 text-center">
        <h1 className="text-xl font-bold text-[#f0f0f0] sm:text-2xl">
          سایت در حال به‌روزرسانی است
        </h1>
        <p className="text-sm leading-7 text-[#b9b5ae] sm:text-base">
          در حال ارتقای چیلی‌چس هستیم تا تجربهٔ بازی روان‌تر و بهتری برایتان بسازیم. بازی‌ها و
          نتایج شما محفوظ می‌مانند و سایت به‌زودی دوباره در دسترس قرار می‌گیرد. از صبر و همراهی
          شما سپاسگزاریم.
        </p>
      </div>
      <button
        type="button"
        onClick={handleRetry}
        disabled={retryIn > 0}
        className="rounded-lg bg-[#3A7D78] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#2f6864] disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-[#3A7D78]"
      >
        {retryIn > 0 ? `کمی صبر کنید (${toPersianDigits(String(retryIn))})` : "دوباره تلاش کن"}
      </button>
    </div>
  )
}
