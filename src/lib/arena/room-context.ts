import type { ArenaRoomContext } from './types'

const PREFIX = 'chillichess-arena-room'

export function writeArenaRoomContext(context: Omit<ArenaRoomContext, 'savedAt'>): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(
      `${PREFIX}:${context.roomId}`,
      JSON.stringify({ ...context, savedAt: Date.now() }),
    )
  } catch {
    // Missing context still leaves an ordinary chess room playable.
  }
}

export function readArenaRoomContext(roomId: string): ArenaRoomContext | null {
  if (typeof window === 'undefined' || !roomId) return null
  try {
    const raw = window.localStorage.getItem(`${PREFIX}:${roomId}`)
    if (!raw) return null
    const parsed = JSON.parse(raw) as ArenaRoomContext
    if (!parsed || parsed.roomId !== roomId || !parsed.matchId || !parsed.arenaId) return null
    return parsed
  } catch {
    return null
  }
}

export function clearArenaRoomContext(roomId: string): void {
  if (typeof window === 'undefined' || !roomId) return
  try {
    window.localStorage.removeItem(`${PREFIX}:${roomId}`)
  } catch {
    // Nothing to clean up.
  }
}
