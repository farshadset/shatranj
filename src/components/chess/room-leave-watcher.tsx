'use client'

import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import {
  clearRoomLeave,
  listPendingRoomLeaves,
  markRoomClosing,
} from '@/lib/chess/room-exit'

/**
 * Closes the room a tab walked away from.
 *
 * The leaving page cannot know where the tab is going (a reload and a
 * navigation fire the same event), so it only leaves a note; this component
 * reads those notes on every page. Landing back on the same room - a reload, or
 * the back button - clears the note and keeps the search. Any other page
 * withdraws the room, so a search is never left behind for a stranger to be
 * seated into.
 */
export function RoomLeaveWatcher() {
  const pathname = usePathname()

  useEffect(() => {
    const here = (() => {
      if (typeof window === 'undefined') return null
      if (!window.location.pathname.startsWith('/online')) return null
      return new URLSearchParams(window.location.search).get('room')
    })()

    for (const leave of listPendingRoomLeaves()) {
      clearRoomLeave(leave.roomId)
      if (leave.roomId === here) continue
      markRoomClosing(leave.roomId)
      void fetch(`/api/chess/rooms/${encodeURIComponent(leave.roomId)}/cancel`, {
        method: 'POST',
        headers: { 'x-chess-client-id': leave.clientId },
        keepalive: true,
      }).catch(() => undefined)
    }
  }, [pathname])

  return null
}
