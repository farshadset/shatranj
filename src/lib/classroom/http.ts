import { asApiError, jsonResponse } from '@/lib/chess/http'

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
