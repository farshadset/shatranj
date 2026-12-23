const COOKIE_PREFIX = 'chilli-classroom-'
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30

export function classroomCookieName(roomId: string): string {
  return `${COOKIE_PREFIX}${roomId.trim().toLowerCase()}`
}

function cookiePath(roomId: string): string {
  return `/api/classroom/rooms/${encodeURIComponent(roomId.trim().toLowerCase())}`
}

function serializeCookie(roomId: string, token: string, maxAge: number): string {
  const parts = [
    `${classroomCookieName(roomId)}=${encodeURIComponent(token)}`,
    `Path=${cookiePath(roomId)}`,
    `Max-Age=${maxAge}`,
    'HttpOnly',
    'SameSite=Lax',
  ]
  if (process.env.NODE_ENV === 'production') parts.push('Secure')
  return parts.join('; ')
}

export function classroomTokenCookie(roomId: string, token: string): string {
  return serializeCookie(roomId, token, COOKIE_MAX_AGE_SECONDS)
}

export function clearClassroomTokenCookie(roomId: string): string {
  return serializeCookie(roomId, '', 0)
}

function readCookie(header: string | null, name: string): string {
  if (!header) return ''
  for (const part of header.split(';')) {
    const separator = part.indexOf('=')
    if (separator === -1) continue
    if (part.slice(0, separator).trim() !== name) continue
    const raw = part.slice(separator + 1).trim()
    try {
      return decodeURIComponent(raw)
    } catch {
      return raw
    }
  }
  return ''
}

/** Server-side only: the seat token never travels through client JavaScript. */
export function readClassroomCookie(request: Request, roomId: string): string {
  return readCookie(request.headers.get('cookie'), classroomCookieName(roomId)).trim()
}
