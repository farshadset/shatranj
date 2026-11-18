"use client"

import { useEffect } from "react"
import { initTelemetry } from "@/lib/telemetry/client"

/**
 * Mounts the browser-side error feed once, at the root.
 *
 * A component rather than a line in `layout.tsx` because a server layout cannot
 * install listeners; the effect is deliberately empty so a re-render never
 * reinstalls them (the module also refuses a second install).
 */
export function TelemetryClient() {
  useEffect(() => {
    initTelemetry()
  }, [])

  return null
}
