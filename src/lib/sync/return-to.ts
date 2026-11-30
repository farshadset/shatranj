/**
 * Where a lichess round trip lands.
 *
 * The sync screen has two homes: the standalone page and a tab inside the profile.
 * The callback cannot infer which one sent the reader, so the address is chosen
 * before leaving and carried in the PKCE cookie. Only these exact values are
 * allowed; echoing an arbitrary path from the request would be an open redirect.
 */
export const SYNC_RETURN_TO = {
  page: '/sync',
  profileTab: '/?tab=profile&panel=sync',
} as const

export type SyncReturnTo = (typeof SYNC_RETURN_TO)[keyof typeof SYNC_RETURN_TO]

export function normalizeSyncReturnTo(value: unknown): SyncReturnTo {
  return value === SYNC_RETURN_TO.profileTab
    ? SYNC_RETURN_TO.profileTab
    : SYNC_RETURN_TO.page
}

export function buildSyncReturnUrl(
  origin: string,
  returnTo: unknown,
  params: Record<string, string>
): string {
  const url = new URL(normalizeSyncReturnTo(returnTo), origin)
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value)
  }
  return url.toString()
}
