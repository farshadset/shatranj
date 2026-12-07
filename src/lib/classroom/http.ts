import { asApiError, ChessApiError, jsonResponse } from '@/lib/chess/http'

/** A display name, not a document: long enough for a full name, short enough to read. */
export const MAX_CLASSROOM_NAME_LENGTH = 40

/**
 * The browser id is an opaque handle, never shown to a person. It becomes part of
 * a ban filter, so it is restricted to the shape the client actually generates.
 */
export const CLASSROOM_CLIENT_ID_SHAPE = /^[A-Za-z0-9_-]{1,64}$/

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/g

export function classroomErrorResponse(error: unknown): Response {
  const apiError = asApiError(error)
  return jsonResponse(
    {
      error: {
        code: apiError.code,
        message: apiError.message,
        ...(apiError.details ? { details: apiError.details } : {}),
      },
    },
    apiError.status,
  )
}

/**
 * Classroom ids are spoken and retyped, so casing is treated as noise here rather
 * than as a different room. This is the only place that normalises them.
 */
export function normalizeClassroomRoomId(roomId: string): string {
  return roomId.trim().toLowerCase()
}

/**
 * A person-facing classroom name, bounded before it reaches a row or a snapshot.
 *
 * Names are echoed to every participant on every poll, so an unbounded one is not
 * just a wide column: one join would make every reader download it again. Control
 * characters are removed because the name is rendered into a single line.
 */
export function normalizeClassroomName(value: unknown, fallback: string): string {
  const raw = typeof value === 'string' ? value : ''
  const cleaned = raw.replace(CONTROL_CHARACTERS, ' ').replace(/\s+/g, ' ').trim()
  return (cleaned || fallback).slice(0, MAX_CLASSROOM_NAME_LENGTH)
}

/**
 * The browser's stable id, or null when it sent none.
 *
 * Rejecting a malformed id rather than coercing it keeps arbitrary punctuation
 * out of the database and out of the ban lookup that compares it.
 */
export function normalizeClassroomClientId(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') {
    throw new ChessApiError(400, 'CLASSROOM_BAD_CLIENT_ID', 'شناسه مرورگر نامعتبر است.')
  }
  const trimmed = value.trim()
  if (!trimmed) return null
  if (!CLASSROOM_CLIENT_ID_SHAPE.test(trimmed)) {
    throw new ChessApiError(400, 'CLASSROOM_BAD_CLIENT_ID', 'شناسه مرورگر نامعتبر است.')
  }
  return trimmed
}
