export const PROFILE_USERNAME_STORAGE_KEY = 'chess-profile-name'
export const PROFILE_USERS_STORAGE_KEY = 'chess-profile-users'
export const USERNAME_MIN_LENGTH = 3
export const USERNAME_MAX_LENGTH = 24
export const GUEST_OWNER_PATTERN = /^guest-[a-z0-9]{8,32}$/

/** Names created before the length limit existed still have to resolve. */
const STORED_USERNAME_MAX_LENGTH = 128
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/

export function normalizeUsername(value: string): string {
  return value.trim().toLowerCase()
}

/**
 * Whether a string can be an existing account name.
 *
 * Deliberately looser than the registration policy: registration used to accept
 * spaces, symbols and names longer than the current limit, and those accounts
 * must keep opening their profile and history. The only things a lookup refuses
 * are the empty/too-short shapes and control characters.
 */
export function isStoredUsername(value: string): boolean {
  const username = normalizeUsername(value)
  return (
    username.length >= USERNAME_MIN_LENGTH &&
    username.length <= STORED_USERNAME_MAX_LENGTH &&
    !CONTROL_CHARACTERS.test(username)
  )
}

/** Generated guest keys are not accounts, even though their shape looks like one. */
const GUEST_USERNAME = /^guest-/i

/** A new name must start and end with a letter or digit. */
export const USERNAME_SHAPE = new RegExp(
  `^[\\p{L}\\p{N}](?:[\\p{L}\\p{N}._-]{1,${USERNAME_MAX_LENGTH - 2}}[\\p{L}\\p{N}])$`,
  'u',
)

/**
 * The profile page for a seat's name, or null when that name cannot belong to one.
 *
 * A room names a seat with a display name, and most of them are not accounts: a bot's
 * rung, a guest code with a hyphen in it. Only a name whose shape could have been
 * registered gets a link, so those never lead to the page that says the profile does
 * not exist.
 */
export function profileHrefForName(name: string | null | undefined): string | null {
  const trimmed = name?.trim() ?? ''
  if (trimmed.length < USERNAME_MIN_LENGTH || trimmed.length > USERNAME_MAX_LENGTH) {
    return null
  }
  if (!USERNAME_SHAPE.test(trimmed) || GUEST_USERNAME.test(trimmed)) return null
  return `/profile/${encodeURIComponent(trimmed)}`
}
