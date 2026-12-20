import type { ArenaState, ArenaStateResponse, ArenaTimeline } from './types'
import type { RoomSession } from '@/lib/chess/types'

export class ArenaClientError extends Error {
  code: string
  status: number

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'ArenaClientError'
    this.status = status
    this.code = code
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  })
  let payload: unknown = null
  try {
    payload = await response.json()
  } catch {
    payload = null
  }
  if (!response.ok) {
    const error = (payload as { error?: { code?: string; message?: string } } | null)?.error
    throw new ArenaClientError(
      response.status,
      error?.code ?? 'INTERNAL_ERROR',
      error?.message ?? 'درخواست انجام نشد.',
    )
  }
  return payload as T
}

export function fetchArenaState(arenaId?: string | null): Promise<ArenaStateResponse> {
  const query = arenaId ? `?arenaId=${encodeURIComponent(arenaId)}` : ''
  return request<ArenaStateResponse>(`/api/arena${query}`)
}

export function fetchArenaTimeline(): Promise<ArenaTimeline> {
  return request<ArenaTimeline>('/api/arena/timeline')
}

export function joinArenaQueue(arenaId: string): Promise<ArenaStateResponse> {
  return request<ArenaStateResponse>('/api/arena/queue', {
    method: 'POST',
    body: JSON.stringify({ arenaId }),
  })
}

export function leaveArenaQueue(arenaId: string): Promise<ArenaStateResponse> {
  return request<ArenaStateResponse>(
    `/api/arena/queue?arenaId=${encodeURIComponent(arenaId)}`,
    { method: 'DELETE' },
  )
}

export function setArenaReminder(
  arenaId: string,
  enabled: boolean,
): Promise<ArenaState> {
  return request<ArenaState>('/api/arena/reminders', {
    method: enabled ? 'POST' : 'DELETE',
    body: JSON.stringify({ arenaId }),
  })
}

export function claimArenaRoom(
  matchId: string,
): Promise<{ roomId: string; session: RoomSession; arenaId: string; arenaTitle: string }> {
  return request<{ roomId: string; session: RoomSession; arenaId: string; arenaTitle: string }>(
    `/api/arena/matches/${encodeURIComponent(matchId)}/room`,
    { method: 'POST' },
  )
}


export function watchArenaMatch(matchId: string): Promise<{
  roomId: string
  session: RoomSession
  arenaId: string
  arenaTitle: string
  matchId: string
}> {
  return request<{
    roomId: string
    session: RoomSession
    arenaId: string
    arenaTitle: string
    matchId: string
  }>(`/api/arena/matches/${encodeURIComponent(matchId)}/watch`, {
    method: 'POST',
  })
}
