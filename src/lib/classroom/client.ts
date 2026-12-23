import { getClientId } from '@/lib/client-identity'
import type {
  ClassroomEvent,
  ClassroomSession,
  ClassroomSignal,
  ClassroomStateAction,
} from './types'

const ROOM_PREFIX = 'chillichess.classroom.'
const SEAT_SUFFIX = '.seat'
const LEGACY_TOKEN_SUFFIX = '.token'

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

function seatKey(roomId: string): string {
  return `${ROOM_PREFIX}${roomId}${SEAT_SUFFIX}`
}

function legacyTokenKey(roomId: string): string {
  return `${ROOM_PREFIX}${roomId}${LEGACY_TOKEN_SUFFIX}`
}

/** The room id is not a secret; the seat token lives in an HttpOnly cookie. */
export function rememberClassroomRoom(roomId: string): void {
  if (typeof window === 'undefined') return
  window.localStorage.setItem(seatKey(roomId), '1')
}

export function forgetClassroomRoom(roomId: string): void {
  if (typeof window === 'undefined') return
  window.localStorage.removeItem(seatKey(roomId))
  window.localStorage.removeItem(legacyTokenKey(roomId))
}

export function hasRememberedClassroomRoom(roomId: string): boolean {
  if (typeof window === 'undefined') return false
  return window.localStorage.getItem(seatKey(roomId)) === '1'
}

/** Room ids this browser may still hold a seat for. */
export function listRememberedClassroomRoomIds(): string[] {
  if (typeof window === 'undefined') return []
  const ids: string[] = []
  for (let index = 0; index < window.localStorage.length; index += 1) {
    const key = window.localStorage.key(index)
    if (!key?.startsWith(ROOM_PREFIX) || !key.endsWith(SEAT_SUFFIX)) continue
    const roomId = key.slice(ROOM_PREFIX.length, -SEAT_SUFFIX.length)
    if (roomId) ids.push(roomId)
  }
  return ids
}

function readLegacyToken(roomId: string): string | null {
  if (typeof window === 'undefined') return null
  const value = window.localStorage.getItem(legacyTokenKey(roomId))?.trim()
  return value ? value : null
}

/** One-time move of an old localStorage token into the HttpOnly cookie. */
export async function migrateLegacyClassroomSeat(roomId: string): Promise<boolean> {
  const token = readLegacyToken(roomId)
  if (!token) return hasRememberedClassroomRoom(roomId)
  try {
    const response = await fetch(`/api/classroom/rooms/${encodeURIComponent(roomId)}/claim`, {
      method: 'POST',
      headers: {
        'x-classroom-token': token,
        'x-browser-id': getClientId(),
      },
      credentials: 'same-origin',
      cache: 'no-store',
    })
    if (response.ok) {
      rememberClassroomRoom(roomId)
      window.localStorage.removeItem(legacyTokenKey(roomId))
      return true
    }
    if (response.status === 401 || response.status === 403 || response.status === 404) {
      window.localStorage.removeItem(legacyTokenKey(roomId))
    }
    return hasRememberedClassroomRoom(roomId)
  } catch {
    return hasRememberedClassroomRoom(roomId)
  }
}

export async function migrateLegacyClassroomSeats(): Promise<void> {
  if (typeof window === 'undefined') return
  const ids: string[] = []
  for (let index = 0; index < window.localStorage.length; index += 1) {
    const key = window.localStorage.key(index)
    if (!key?.startsWith(ROOM_PREFIX) || !key.endsWith(LEGACY_TOKEN_SUFFIX)) continue
    const roomId = key.slice(ROOM_PREFIX.length, -LEGACY_TOKEN_SUFFIX.length)
    if (roomId) ids.push(roomId)
  }
  await Promise.all(ids.slice(0, 8).map((roomId) => migrateLegacyClassroomSeat(roomId)))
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

async function request<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  headers.set('x-browser-id', getClientId())
  const response = await fetch(path, {
    ...init,
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
  })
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

export function peekClassroomRoom(roomId: string): Promise<ClassroomSeatSummary> {
  return request(`/api/classroom/rooms/${encodeURIComponent(roomId)}?peek=1`)
}

export function createClassroomRoom(input: {
  title?: string
  name?: string
  mode?: 'online' | 'offline'
}): Promise<{ session: ClassroomSession }> {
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
}): Promise<{ session: ClassroomSession }> {
  return request('/api/classroom/rooms/nearby/join', {
    method: 'POST',
    body: JSON.stringify({ ...input, clientId: getClientId() }),
  })
}

export function joinClassroomRoom(
  roomId: string,
  input: { name?: string },
): Promise<{ session: ClassroomSession }> {
  return request(`/api/classroom/rooms/${encodeURIComponent(roomId)}/join`, {
    method: 'POST',
    body: JSON.stringify({ name: input.name, clientId: getClientId() }),
  })
}

export function fetchClassroomSession(
  roomId: string,
  since?: number,
  before?: number,
  signal?: AbortSignal,
): Promise<ClassroomSession> {
  const params = new URLSearchParams()
  if (since !== undefined) params.set('since', String(since))
  if (before !== undefined) params.set('before', String(before))
  const encoded = params.toString()
  const query = encoded ? `?${encoded}` : ''
  return request(`/api/classroom/rooms/${encodeURIComponent(roomId)}${query}`, { signal })
}

export function heartbeatClassroomRoom(
  roomId: string,
  signal?: AbortSignal,
): Promise<{ ok: boolean }> {
  return request(`/api/classroom/rooms/${encodeURIComponent(roomId)}?heartbeat=1`, { signal })
}

export function sendClassroomAction(
  roomId: string,
  action: ClassroomStateAction,
): Promise<ClassroomSession> {
  return request(`/api/classroom/rooms/${encodeURIComponent(roomId)}`, {
    method: 'POST',
    body: JSON.stringify({ action }),
  })
}

export function sendClassroomChat(
  roomId: string,
  text: string,
): Promise<{ event: ClassroomEvent }> {
  return request(`/api/classroom/rooms/${encodeURIComponent(roomId)}/chat`, {
    method: 'POST',
    body: JSON.stringify({ text }),
  })
}

export function sendClassroomSignal(
  roomId: string,
  targetId: string | null,
  signal: ClassroomSignal,
): Promise<{ ok: boolean }> {
  return request(`/api/classroom/rooms/${encodeURIComponent(roomId)}/signal`, {
    method: 'POST',
    body: JSON.stringify({ targetId, signal }),
    keepalive: true,
  })
}

export function leaveClassroomRoom(
  roomId: string,
  mode: 'leave' | 'close' = 'leave',
): Promise<{ ok: boolean }> {
  return request(`/api/classroom/rooms/${encodeURIComponent(roomId)}?mode=${mode}`, {
    method: 'DELETE',
    keepalive: true,
  })
}

export function waitForClassroomChange(
  roomId: string,
  signal?: AbortSignal,
): Promise<{ changed: boolean }> {
  return request(`/api/classroom/rooms/${encodeURIComponent(roomId)}/events`, { signal })
}
