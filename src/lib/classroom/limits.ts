/**
 * How long a classroom stays open after its coach was last seen.
 *
 * `close_abandoned_classrooms` uses this as its default idle window and the lobby
 * countdown counts down to it. The prune sweep runs every 15 minutes, so the room
 * can outlive the countdown by up to one sweep interval; the countdown says
 * "waiting to be closed" once it reaches zero instead of pretending it is gone.
 */
export const CLASSROOM_IDLE_CLOSE_MINUTES = 30
export const CLASSROOM_IDLE_CLOSE_MS = CLASSROOM_IDLE_CLOSE_MINUTES * 60_000

/**
 * How many people may sit in one audio call.
 *
 * A mesh call is one connection per pair, so its cost grows with the square of
 * the room; sixteen is already a hundred and twenty connections across the call.
 * This is a technical ceiling, not a plan entitlement: a paid class of fifteen
 * fits, while silver and gold rooms still need an SFU before every seat can join.
 * Mics being muted saves bandwidth but not the peer connections.
 */
export const MAX_CLASSROOM_CALL_PARTICIPANTS = 16

export function classroomCallLimit(participantLimit: number | null | undefined): number {
  const seats = typeof participantLimit === 'number' && participantLimit > 0 ? participantLimit : 8
  return Math.max(1, Math.min(seats, MAX_CLASSROOM_CALL_PARTICIPANTS))
}
