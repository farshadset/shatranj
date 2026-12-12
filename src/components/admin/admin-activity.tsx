'use client'

import { useEffect } from 'react'

/**
 * Reports that a section was opened.
 *
 * The server de-duplicates repeated views within ten minutes, so a page that remounts
 * during development, or a dashboard left open, does not turn the trail into a heartbeat.
 * Fire-and-forget on purpose: telemetry failing must never block the panel.
 */
export function AdminActivity({ section }: { section: string }) {
  useEffect(() => {
    void fetch('/api/admin/activity', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ section }),
      keepalive: true,
    }).catch(() => undefined)
  }, [section])

  return null
}
