import { getClientId } from '@/lib/client-identity'
import type {
  ClassroomEvent,
  ClassroomSession,
  ClassroomSignal,
  ClassroomStateAction,
} from './types'

const TOKEN_PREFIX = 'chillichess.classroom.'

export class ClassroomClientError extends Error {
  status: number
  code: string
  details: Record<string, unknown> | null

  constructor(
    message: string,
    options: { status?: number; code?: string; details?: Record<string, unknown> | null } = {},
  ) {
    super(message)
    this.name = 'ClassroomClientError'
    this.status = options.status ?? 500
    this.code = options.code ?? 'CLASSROOM_REQUEST_FAILED'
    this.details = options.details ?? null
  }
}

export function readStoredClassroomToken(roomId: string): string | null {
  if (typeof window === 'undefined') return null
  const value = window.localStorage.getItem(`${TOKEN_PREFIX}${roomId}.token`)?.trim()
  return value ? value : null
}

export function storeClassroomToken(roomId: string, token: string): void {
  if (typeof window === 'undefined') return
  window.localStorage.setItem(`${TOKEN_PREFIX}${roomId}.token`, token)
}

export function clearStoredClassroomToken(roomId: string): void {
  if (typeof window === 'undefined') return
  window.localStorage.removeItem(`${TOKEN_PREFIX}${roomId}.token`)
}

/** Room ids this browser still holds a seat token for. */
export function listStoredClassroomRoomIds(): string[] {
  if (typeof window === 'undefined') return []
  const suffix = '.token'
  const ids: string[] = []
  for (let index = 0; index < window.localStorage.length; index += 1) {
    const key = window.localStorage.key(index)
    if (!key?.startsWith(TOKEN_PREFIX) || !key.endsWith(suffix)) continue
    const roomId = key.slice(TOKEN_PREFIX.length, -suffix.length)
    if (roomId) ids.push(roomId)
  }
  return ids
}

export interface ClassroomSeatSummary {
  roomId: string
  title: string
  mode: 'online' | 'offline'
  myRole: 'host' | 'student'
  participantCount: number
  updatedAt: number
  hostLastSeenAt: number | null
}

export function peekClassroomRoom(roomId: string, token: string): Promise<ClassroomSeatSummary> {
  return request(`/api/classroom/rooms/${encodeURIComponent(roomId)}?peek=1`, { token })
}

async function request<T>(
  path: string,
  init: RequestInit & { token?: string | null } = {},
): Promise<T> {
  const { token, ...rest } = init
  const headers = new Headers(rest.headers)
  if (rest.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  if (token) {
    headers.set('x-classroom-token', token)
  }
  headers.set('x-browser-id', getClientId())
  const response = await fetch(path, { ...rest, headers, cache: 'no-store' })
  const payload = (await response.json().catch(() => null)) as
    | { error?: { code?: string; message?: string; details?: Record<string, unknown> } }
    | null
  if (!response.ok) {
    throw new ClassroomClientError(payload?.error?.message ?? 'درخواست کلاس انجام نشد.', {
      status: response.status,
      code: payload?.error?.code,
      details: payload?.error?.details ?? null,
    })
  }
  return payload as T
}

export function createClassroomRoom(input: {
  title?: string
  name?: string
  mode?: 'online' | 'offline'
}): Promise<{ session: ClassroomSession; token: string }> {
  return request('/api/classroom/rooms', {
    method: 'POST',
    body: JSON.stringify({ ...input, clientId: getClientId() }),
  })
}

export function fetchNearbyClassroom(): Promise<{
  room: { roomId: string; title: string; hostName: string } | null
}> {
  return request('/api/classroom/rooms/nearby')
}

export function joinNearbyClassroom(input: {
  name?: string
}): Promise<{ session: ClassroomSession; token: string }> {
  return request('/api/classroom/rooms/nearby/join', {
    method: 'POST',
    body: JSON.stringify({ ...input, clientId: getClientId() }),
  })
}

export function joinClassroomRoom(
  roomId: string,
  input: { name?: string; token?: string | null },
): Promise<{ session: ClassroomSession; token: string }> {
  return request(`/api/classroom/rooms/${encodeURIComponent(roomId)}/join`, {
    method: 'POST',
    token: input.token,
    body: JSON.stringify({ name: input.name, clientId: getClientId() }),
  })
}

export function fetchClassroomSession(
  roomId: string,
  token: string,
  since?: number,
  before?: number,
  signal?: AbortSignal,
): Promise<ClassroomSession> {
  const params = new URLSearchParams()
  if (since !== undefined) params.set('since', String(since))
  if (before !== undefined) params.set('before', String(before))
  const encoded = params.toString()
  const query = encoded ? `?${encoded}` : ''
  return request(`/api/classroom/rooms/${encodeURIComponent(roomId)}${query}`, {
    token,
    signal,
  })
}

export function heartbeatClassroomRoom(
  roomId: string,
  token: string,
  signal?: AbortSignal,
): Promise<{ ok: boolean }> {
  return request(`/api/classroom/rooms/${encodeURIComponent(roomId)}?heartbeat=1`, {
    token,
    signal,
  })
}

export function sendClassroomAction(
  roomId: string,
  token: string,
  action: ClassroomStateAction,
): Promise<ClassroomSession> {
  return request(`/api/classroom/rooms/${encodeURIComponent(roomId)}`, {
    method: 'POST',
    token,
    body: JSON.stringify({ action }),
  })
}

export function sendClassroomChat(
  roomId: string,
  token: string,
  text: string,
): Promise<{ event: ClassroomEvent }> {
  return request(`/api/classroom/rooms/${encodeURIComponent(roomId)}/chat`, {
    method: 'POST',
    token,
    body: JSON.stringify({ text }),
  })
}

export function sendClassroomSignal(
  roomId: string,
  token: string,
  targetId: string | null,
  signal: ClassroomSignal,
): Promise<{ ok: boolean }> {
  return request(`/api/classroom/rooms/${encodeURIComponent(roomId)}/signal`, {
    method: 'POST',
    token,
    body: JSON.stringify({ targetId, signal }),
    keepalive: true,
  })
}

export function leaveClassroomRoom(
  roomId: string,
  token: string,
  mode: 'leave' | 'close' = 'leave',
): Promise<{ ok: boolean }> {
  return request(
    `/api/classroom/rooms/${encodeURIComponent(roomId)}?mode=${mode}`,
    {
      method: 'DELETE',
      token,
      keepalive: true,
    },
  )
}

export function waitForClassroomChange(
  roomId: string,
  token: string,
  signal?: AbortSignal,
): Promise<{ changed: boolean }> {
  return request(`/api/classroom/rooms/${encodeURIComponent(roomId)}/events`, {
    token,
    signal,
  })
}
