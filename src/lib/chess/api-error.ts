import type { RoomSnapshot } from './types'

/**
 * Shared error type for the chess API.
 *
 * This lives in its own module rather than in room-store.ts because http.ts and
 * the Supabase-backed service both need it, and importing it from room-store would
 * create a cycle.
 */
export class ChessApiError extends Error {
  status: number
  code: string
  /**
   * Set when the error also changed game state that the client should adopt — a
   * recorded timeout is the case that matters. Carrying the snapshot lets the UI
   * show the finished board immediately instead of waiting for the next poll.
   */
  snapshot: RoomSnapshot | null
  /**
   * Machine-readable facts about a rejection — the quota feature, its limit and when
   * it resets. The message is for the reader; this is for the upgrade prompt.
   */
  details: Record<string, unknown> | null

  constructor(
    status: number,
    code: string,
    message: string,
    options?: { snapshot?: RoomSnapshot; details?: Record<string, unknown> }
  ) {
    super(message)
    this.name = 'ChessApiError'
    this.status = status
    this.code = code
    this.snapshot = options?.snapshot ?? null
    this.details = options?.details ?? null
  }
}
