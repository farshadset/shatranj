import { ChessApiError } from './api-error'

export { ChessApiError }

export function jsonResponse(payload: unknown, status = 200, headers?: Record<string, string>): Response {
  return Response.json(payload, { status, headers })
}

/**
 * Room ids are lowercase hex, but they arrive from URLs that a person may have
 * retyped in caps and from invite payloads written by older clients. Normalising
 * once at the route boundary keeps a mismatched case from surfacing as
 * ROOM_NOT_FOUND, which reads like a deleted room rather than a casing slip.
 */
export function normalizeRoomId(roomId: string): string {
  return roomId.trim().toLowerCase()
}

export async function parseJson<T>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T
  } catch {
    throw new ChessApiError(400, 'INVALID_JSON', 'Request body must be valid JSON.')
  }
}

export function asApiError(error: unknown): ChessApiError {
  if (error instanceof ChessApiError) return error
  if (error && typeof error === 'object') {
    if ((error as any).name === 'ChessApiError' || 'status' in error || 'code' in error) {
      const e = error as any
      return new ChessApiError(
        e.status ?? 500,
        e.code ?? 'INTERNAL_ERROR',
        e.message ?? 'Unexpected server error.',
        {
          // Preserve an attached snapshot so a rejected request can still hand back
          // the game state it produced, and the quota facts so the page can name the
          // plan and the limit rather than guessing them.
          ...(e.snapshot ? { snapshot: e.snapshot } : {}),
          ...(e.details && typeof e.details === 'object' ? { details: e.details } : {}),
        }
      )
    }
  }
  return new ChessApiError(500, 'INTERNAL_ERROR', 'Unexpected server error.')
}
