import type { RoomSession } from '@/lib/chess/types'
import type {
  ClubChallengeInbox,
  ClubChallengeView,
  ClubDetail,
  ClubsOverview,
  WarState,
  WarStateResponse,
} from '@/lib/clubs/types'

export class ClubClientError extends Error {
  code: string
  status: number
  suggestions: string[]

  constructor(
    status: number,
    code: string,
    message: string,
    suggestions: string[] = [],
  ) {
    super(message)
    this.name = 'ClubClientError'
    this.status = status
    this.code = code
    this.suggestions = suggestions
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
    const error = (payload as
      | { error?: { code?: string; message?: string; suggestions?: string[] } }
      | null)?.error
    throw new ClubClientError(
      response.status,
      error?.code ?? 'INTERNAL_ERROR',
      error?.message ?? 'درخواست انجام نشد.',
      Array.isArray(error?.suggestions) ? error.suggestions : [],
    )
  }

  return payload as T
}

export function fetchClubs(search = ''): Promise<ClubsOverview> {
  const query = search.trim() ? `?q=${encodeURIComponent(search.trim())}` : ''
  return request<ClubsOverview>(`/api/clubs${query}`)
}

/**
 * Where the rail's «باشگاه» item should go for this viewer.
 *
 * A member goes to their own club; everyone else to the list. A failed lookup falls
 * back to the list rather than blocking the navigation, because the item's job is to
 * open clubs and the list is still the right place for someone we could not ask.
 */
export async function fetchClubsDestinationHref(): Promise<string> {
  try {
    const response = await fetch('/api/clubs/mine', { cache: 'no-store' })
    if (!response.ok) return '/clubs'
    const payload = (await response.json()) as { clubId?: unknown }
    return typeof payload.clubId === 'string' && payload.clubId.length > 0
      ? `/clubs/${encodeURIComponent(payload.clubId)}`
      : '/clubs'
  } catch {
    return '/clubs'
  }
}

export async function fetchClub(clubId: string): Promise<{
  club: ClubDetail
  viewer: { username: string; profileId: string } | null
}> {
  return request<{
    club: ClubDetail
    viewer: { username: string; profileId: string } | null
  }>(`/api/clubs/${encodeURIComponent(clubId)}`)
}

export async function createClub(input: {
  name: string
  tag: string
  description: string
  emblem: string
}): Promise<ClubDetail> {
  const result = await request<{ club: ClubDetail }>('/api/clubs', {
    method: 'POST',
    body: JSON.stringify(input),
  })
  return result.club
}

export async function updateClub(
  clubId: string,
  input: {
    name: string
    tag: string
    description: string
    emblem: string
  },
): Promise<ClubDetail> {
  const result = await request<{ club: ClubDetail }>(
    `/api/clubs/${encodeURIComponent(clubId)}`,
    { method: 'PATCH', body: JSON.stringify(input) },
  )
  return result.club
}

export function joinClub(clubId: string): Promise<{ club: ClubDetail }> {
  return request<{ club: ClubDetail }>(
    `/api/clubs/${encodeURIComponent(clubId)}/membership`,
    { method: 'POST' },
  )
}

export function leaveClub(clubId: string): Promise<{ ok: true }> {
  return request<{ ok: true }>(
    `/api/clubs/${encodeURIComponent(clubId)}/membership`,
    { method: 'DELETE' },
  )
}

export function disbandClub(clubId: string): Promise<{ ok: true }> {
  return request<{ ok: true }>(`/api/clubs/${encodeURIComponent(clubId)}`, {
    method: 'DELETE',
  })
}

export function transferClubLeadership(
  clubId: string,
  targetProfileId: string,
): Promise<{ ok: true }> {
  return request<{ ok: true }>(
    `/api/clubs/${encodeURIComponent(clubId)}/transfer`,
    { method: 'POST', body: JSON.stringify({ targetProfileId }) },
  )
}

export function setClubWarEnabled(
  clubId: string,
  enabled: boolean,
): Promise<{ ok: true }> {
  return request<{ ok: true }>(
    `/api/clubs/${encodeURIComponent(clubId)}/war`,
    { method: 'PUT', body: JSON.stringify({ enabled }) },
  )
}

export function fetchClubChallengeInbox(clubId: string): Promise<ClubChallengeInbox> {
  return request<ClubChallengeInbox>(
    `/api/clubs/${encodeURIComponent(clubId)}/challenges`,
  )
}

export function sendClubChallenge(
  clubId: string,
  input: {
    startsAt: string
    endsAt: string
    timeControl: string
    description: string
  },
): Promise<{ challenge: ClubChallengeView }> {
  return request<{ challenge: ClubChallengeView }>(
    `/api/clubs/${encodeURIComponent(clubId)}/challenges`,
    { method: 'POST', body: JSON.stringify(input) },
  )
}

export function respondClubChallenge(
  clubId: string,
  challengeId: string,
  action: 'accept' | 'reject',
): Promise<{ challenge: ClubChallengeView; pendingCount: number }> {
  return request<{ challenge: ClubChallengeView; pendingCount: number }>(
    `/api/clubs/${encodeURIComponent(clubId)}/challenges/${encodeURIComponent(challengeId)}`,
    { method: 'PATCH', body: JSON.stringify({ action }) },
  )
}

export function fetchWarState(): Promise<WarState> {
  return request<WarState>('/api/clubs/war')
}

export function joinWarQueue(challengeId: string): Promise<WarStateResponse> {
  return request<WarStateResponse>('/api/clubs/war/queue', {
    method: 'POST',
    body: JSON.stringify({ challengeId }),
  })
}

export function leaveWarQueue(challengeId: string): Promise<WarState> {
  return request<WarState>(
    `/api/clubs/war/queue?challengeId=${encodeURIComponent(challengeId)}`,
    { method: 'DELETE' },
  )
}

export function claimWarRoom(
  matchId: string,
): Promise<{ session: RoomSession; roomId: string }> {
  return request<{ session: RoomSession; roomId: string }>(
    `/api/clubs/war/matches/${encodeURIComponent(matchId)}/room`,
    { method: 'POST' },
  )
}
