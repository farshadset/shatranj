"use client"

import { useEffect, useRef, useState } from "react"
import "./globals.css"
import { reportClientError } from "@/lib/telemetry/client"

/**
 * The last resort: when even the root layout throws, Next has no document to
 * put anything in, so this component renders `<html>` itself. It exists so the
 * site never shows Next's bare English fallback ("Application error: a
 * client-side exception has occurred") — a Persian reader deserves a Persian
 * page, and a button that can actually get them out.
 *
 * It must stay self-contained: no fonts-from-layout, no toast, no provider —
 * whatever crashed the layout could be the thing this page imports. The styles
 * here are inline for the same reason, so a broken stylesheet still leaves a
 * readable page.
 */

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

function faNumber(value: number): string {
  return String(value).replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)])
}

export default function GlobalError({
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

  useEffect(() => {
    console.error("[app] global error:", error)
    try {
      reportClientError(error, { name: "global-error", detail: { digest: error.digest } })
    } catch {
      // This page is the last resort; the reporter is not allowed to take it down.
    }
  }, [error])

  return (
    <html lang="fa" dir="rtl">
      <body style={{ backgroundColor: "#161616", color: "#f0f0f0" }}>
        <div
          style={{
            minHeight: "100vh",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: "24px",
            padding: "40px 16px",
            fontFamily: "sans-serif",
          }}
        >
          <img
            src="/images/site-error.png"
            alt="سایت در حال به‌روزرسانی است"
            style={{
              maxHeight: "55vh",
              maxWidth: "100%",
              width: "auto",
              height: "auto",
            }}
          />
          <div style={{ maxWidth: "420px", textAlign: "center" }}>
            <h1
              style={{
                margin: 0,
                fontSize: "20px",
                fontWeight: "bold",
                color: "#f0f0f0",
              }}
            >
              سایت در حال به‌روزرسانی است
            </h1>
            <p
              style={{
                margin: "8px 0 0",
                fontSize: "14px",
                lineHeight: 1.9,
                color: "#b9b5ae",
              }}
            >
              در حال ارتقای چیلی‌چس هستیم تا تجربهٔ بازی روان‌تر و بهتری برایتان بسازیم. بازی‌ها و
              نتایج شما محفوظ می‌مانند و سایت به‌زودی دوباره در دسترس قرار می‌گیرد. از صبر و همراهی
              شما سپاسگزاریم.
            </p>
          </div>
          <button
            type="button"
            onClick={handleRetry}
            disabled={retryIn > 0}
            style={{
              backgroundColor: "#3A7D78",
              color: "#fff",
              border: "none",
              borderRadius: "8px",
              padding: "8px 16px",
              fontSize: "14px",
              fontWeight: "bold",
              cursor: retryIn > 0 ? "not-allowed" : "pointer",
              opacity: retryIn > 0 ? 0.6 : 1,
            }}
          >
            {retryIn > 0 ? `کمی صبر کنید (${faNumber(retryIn)})` : "دوباره تلاش کن"}
          </button>
        </div>
      </body>
    </html>
  )
}
