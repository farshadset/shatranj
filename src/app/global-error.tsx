"use client"

import { useEffect } from "react"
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

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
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
      <body style={{ backgroundColor: "#E8E2D4", color: "#1E1E1E" }}>
        <div
          style={{
            minHeight: "100vh",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "16px",
            fontFamily: "sans-serif",
          }}
        >
          <div
            style={{
              width: "100%",
              maxWidth: "28rem",
              border: "1px solid #bdb6a8",
              borderRadius: "12px",
              padding: "24px",
              textAlign: "center",
            }}
          >
            <p style={{ fontSize: "18px", fontWeight: "bold", margin: 0 }}>
              مشکلی پیش آمد
            </p>
            <p
              style={{
                fontSize: "14px",
                color: "#5b564d",
                margin: "8px 0 24px",
              }}
            >
              خطایی جدی در بارگذاری سایت رخ داد. تازه‌سازی کنید تا صفحه دوباره
              بالا بیاید.
            </p>
            <button
              type="button"
              onClick={reset}
              style={{
                backgroundColor: "#3A7D78",
                color: "#fff",
                border: "none",
                borderRadius: "8px",
                padding: "8px 16px",
                fontSize: "14px",
                fontWeight: "bold",
                cursor: "pointer",
              }}
            >
              دوباره تلاش کن
            </button>
          </div>
        </div>
      </body>
    </html>
  )
}
