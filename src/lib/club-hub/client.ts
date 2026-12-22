import type { HubClubDetail, HubClubsOverview } from '@/lib/club-hub/types'

export class HubClubClientError extends Error {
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
    this.name = 'HubClubClientError'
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
    throw new HubClubClientError(
      response.status,
      error?.code ?? 'INTERNAL_ERROR',
      error?.message ?? 'درخواست انجام نشد.',
      Array.isArray(error?.suggestions) ? error.suggestions : [],
    )
  }

  return payload as T
}

export function fetchHubClubs(search = ''): Promise<HubClubsOverview> {
  const query = search.trim()
    ? `?q=${encodeURIComponent(search.trim())}`
    : ''
  return request<HubClubsOverview>(`/api/club${query}`)
}

export async function createHubClub(input: {
  name: string
  tag: string
  description: string
  emblem: string
}): Promise<HubClubDetail> {
  const result = await request<{ club: HubClubDetail }>('/api/club', {
    method: 'POST',
    body: JSON.stringify(input),
  })
  return result.club
}

export function updateHubClub(
  clubId: string,
  input: {
    name: string
    tag: string
    description: string
    emblem: string
  },
): Promise<HubClubDetail> {
  return request<{ club: HubClubDetail }>(
    `/api/club/${encodeURIComponent(clubId)}`,
    { method: 'PATCH', body: JSON.stringify(input) },
  ).then((result) => result.club)
}

export function deleteHubClub(clubId: string): Promise<void> {
  return request<{ ok: boolean }>(
    `/api/club/${encodeURIComponent(clubId)}`,
    { method: 'DELETE' },
  ).then(() => undefined)
}

export function joinHubClub(
  clubId: string,
): Promise<{ club: HubClubDetail }> {
  return request<{ club: HubClubDetail }>(
    `/api/club/${encodeURIComponent(clubId)}/membership`,
    { method: 'POST' },
  )
}
