export const PROFILE_USERNAME_STORAGE_KEY = 'chess-profile-name'
export const PROFILE_USERS_STORAGE_KEY = 'chess-profile-users'

/**
 * The profile page for a seat's name, or null when that name cannot belong to one.
 *
 * A room names a seat with a display name, and most of them are not accounts: a bot's
 * rung, a guest code with a hyphen in it, an imported lichess or chess.com user. Only
 * a name that could have been registered gets a link, so a name that was never a
 * profile does not lead to the page that says it does not exist.
 */
export function profileHrefForName(name: string | null | undefined): string | null {
  const trimmed = name?.trim() ?? ''
  if (!/^[a-z0-9_]{3,24}$/i.test(trimmed)) return null
  return `/profile/${encodeURIComponent(trimmed)}`
}
