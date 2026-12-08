import { randomBytes } from 'node:crypto'

import { GoogleAuthError, type GoogleIdentity } from '@/lib/auth/google-oauth'
import {
  hydrateProfileStore,
  saveProfileStore,
  withProfileStoreWrite,
} from '@/lib/profile/persistence'
import {
  getSupabaseAdmin,
  stableProfileId,
} from '@/lib/profile/supabase-persistence'
import {
  asProfileApiError,
  getUserStore,
  type UserStore,
} from '@/lib/profile/user-store'
import {
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
} from '@/lib/profile/constants'
import { usernameValidationMessage } from '@/lib/profile/username'

/**
 * Links a Google identity to a profile row.
 *
 * The profile store is the source of truth for usernames, while this table is the
 * only durable mapping from a Google `sub` to one of them. A Google account is
 * linked on first sign-in and looked up by `sub` afterwards; the email is stored
 * for the admin view but is not the key, because Google lets an account change it.
 */

interface LinkedAccount {
  profile_id: string
  normalized_username: string
}

interface ProfileRef {
  id: string
  username: string
  normalized_username: string
}

async function findLinkedAccount(subject: string): Promise<LinkedAccount | null> {
  const client = getSupabaseAdmin()
  if (!client) return null
  const { data, error } = await client
    .from('oauth_accounts')
    .select('profile_id, normalized_username')
    .eq('provider', 'google')
    .eq('subject', subject)
    .maybeSingle()
  if (error) {
    console.warn('[auth] google account lookup failed', { message: error.message })
    throw new GoogleAuthError('google_persistence', 'ارتباط با پایگاه داده برقرار نشد.', 503)
  }
  return data
}

async function findProfileById(id: string): Promise<ProfileRef | null> {
  const client = getSupabaseAdmin()
  if (!client) return null
  const { data, error } = await client
    .from('profiles')
    .select('id, username, normalized_username')
    .eq('id', id)
    .maybeSingle()
  if (error) {
    console.warn('[auth] profile lookup by id failed', { message: error.message })
    return null
  }
  return data
}

async function findProfileByNormalized(normalizedUsername: string): Promise<ProfileRef | null> {
  const client = getSupabaseAdmin()
  if (!client) return null
  const { data, error } = await client
    .from('profiles')
    .select('id, username, normalized_username')
    .eq('normalized_username', normalizedUsername)
    .maybeSingle()
  if (error) {
    console.warn('[auth] profile lookup by name failed', { message: error.message })
    return null
  }
  return data
}

async function writeLinkedAccount(identity: GoogleIdentity, profile: ProfileRef): Promise<void> {
  const client = getSupabaseAdmin()
  if (!client) {
    throw new GoogleAuthError('google_persistence', 'ارتباط با پایگاه داده برقرار نشد.', 503)
  }
  const now = new Date().toISOString()
  const { error } = await client.from('oauth_accounts').upsert(
    {
      provider: 'google',
      subject: identity.subject,
      email: identity.email,
      email_verified: identity.emailVerified,
      display_name: identity.displayName,
      avatar_url: identity.avatarUrl,
      profile_id: profile.id,
      normalized_username: profile.normalized_username,
      last_login_at: now,
      updated_at: now,
    },
    { onConflict: 'provider,subject' },
  )
  if (error) {
    console.warn('[auth] google account write failed', { message: error.message })
    throw new GoogleAuthError('google_persistence', 'ثبت ورود گوگل ناموفق بود.', 503)
  }
}

/**
 * A username Google's email local part can supply.
 *
 * `sub` is appended rather than the email when the local part is unusable, so two
 * `info@` accounts do not race for the same name and no email is exposed in a
 * public profile.
 */
function deriveBaseUsername(identity: GoogleIdentity): string {
  const localPart = identity.email.split('@')[0] ?? ''
  const sanitized = localPart
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, USERNAME_MAX_LENGTH - 4)
    .replace(/_+$/g, '')

  if (
    sanitized.length >= USERNAME_MIN_LENGTH &&
    !usernameValidationMessage(sanitized)
  ) {
    return sanitized
  }

  const digits = identity.subject.replace(/[^0-9]/g, '').slice(-6)
  const suffix = digits || randomBytes(3).toString('hex')
  return `player${suffix}`.slice(0, USERNAME_MAX_LENGTH)
}

function createOAuthUsername(store: UserStore, identity: GoogleIdentity): string {
  const base = deriveBaseUsername(identity)
  const candidates = [base]
  for (let index = 2; index <= 20; index += 1) {
    candidates.push(`${base.slice(0, USERNAME_MAX_LENGTH - 3)}_${index}`)
  }
  candidates.push(
    `${base.slice(0, USERNAME_MAX_LENGTH - 7)}_${randomBytes(3).toString('hex')}`,
  )

  for (const candidate of candidates) {
    try {
      return store.createOAuthUser({ username: candidate }).username
    } catch (error) {
      const apiError = asProfileApiError(error)
      if (apiError.code === 'USERNAME_TAKEN') continue
      throw new GoogleAuthError('google_profile', apiError.message, 400)
    }
  }
  throw new GoogleAuthError('google_profile', 'نام کاربری مناسب پیدا نشد. دوباره تلاش کنید.', 500)
}

export interface GoogleSignInResult {
  username: string
  created: boolean
}

/**
 * Attaches a Google identity to the account that is already signed in.
 *
 * Refuses to move a Google account that is linked elsewhere, and refuses to
 * replace a different Google account already linked here: linking must never
 * be a way to take over either side.
 */
export async function linkGoogleIdentityToProfile(
  identity: GoogleIdentity,
  username: string,
): Promise<void> {
  const normalized = username.trim().toLowerCase()
  const profile = await findProfileByNormalized(normalized)
  if (!profile) {
    throw new GoogleAuthError('google_profile', 'حساب کاربری پیدا نشد.', 404)
  }

  const linked = await findLinkedAccount(identity.subject)
  if (linked && linked.profile_id !== profile.id) {
    throw new GoogleAuthError(
      'google_already_linked',
      'این حساب گوگل به حساب کاربری دیگری وصل است.',
      409,
    )
  }

  const client = getSupabaseAdmin()
  if (!client) {
    throw new GoogleAuthError('google_persistence', 'ارتباط با پایگاه داده برقرار نشد.', 503)
  }
  const { data: existing, error: existingError } = await client
    .from('oauth_accounts')
    .select('subject')
    .eq('provider', 'google')
    .eq('profile_id', profile.id)
    .maybeSingle()
  if (existingError) {
    throw new GoogleAuthError('google_persistence', 'ارتباط با پایگاه داده برقرار نشد.', 503)
  }
  if (existing && existing.subject !== identity.subject) {
    throw new GoogleAuthError(
      'google_profile_has_link',
      'برای این حساب یک گوگل دیگر ثبت شده است.',
      409,
    )
  }

  await writeLinkedAccount(identity, profile)
}

export async function signInWithGoogleIdentity(
  identity: GoogleIdentity,
): Promise<GoogleSignInResult> {
  if (!getSupabaseAdmin()) {
    throw new GoogleAuthError('google_persistence', 'پایگاه داده در دسترس نیست.', 503)
  }

  const linked = await findLinkedAccount(identity.subject)
  if (linked) {
    const profile =
      (await findProfileById(linked.profile_id)) ??
      (await findProfileByNormalized(linked.normalized_username))
    if (profile) {
      await writeLinkedAccount(identity, profile)
      return { username: profile.username, created: false }
    }
  }

  return withProfileStoreWrite(async () => {
    // The same Google account can come back twice while the first callback is still
    // saving. Re-reading inside the lock keeps the second one from creating a second
    // profile for the same `sub`.
    const locked = await findLinkedAccount(identity.subject)
    if (locked) {
      const profile =
        (await findProfileById(locked.profile_id)) ??
        (await findProfileByNormalized(locked.normalized_username))
      if (profile) {
        await writeLinkedAccount(identity, profile)
        return { username: profile.username, created: false }
      }
    }

    const hydrationError = await hydrateProfileStore()
    if (hydrationError) {
      throw new GoogleAuthError('google_persistence', 'بارگذاری پروفایل‌ها ناموفق بود.', 503)
    }

    const store = getUserStore()
    const username = createOAuthUsername(store, identity)
    const saveError = await saveProfileStore()
    if (saveError) {
      throw new GoogleAuthError('google_persistence', 'ذخیره پروفایل ناموفق بود.', 503)
    }

    const normalized = username.trim().toLowerCase()
    const profile: ProfileRef = {
      id: stableProfileId(normalized),
      username,
      normalized_username: normalized,
    }
    await writeLinkedAccount(identity, profile)
    return { username, created: true }
  })
}

/**
 * Moves a Google link to the profile row a rename created.
 *
 * `updateUsername` writes a new profile row and leaves the old one behind, so the
 * link has to follow the new normalized name. Called after the rename has been
 * saved; failure is logged but does not fail the rename, and the next Google
 * sign-in repairs the link from the stored `normalized_username` fallback.
 */
export async function remapOAuthAccountsOnRename(input: {
  fromUsername: string
  toUsername: string
}): Promise<void> {
  const from = input.fromUsername.trim().toLowerCase()
  const to = input.toUsername.trim()
  if (!from || !to) return
  const normalizedTo = to.toLowerCase()
  if (from === normalizedTo) return

  const client = getSupabaseAdmin()
  if (!client) return

  const profile = await findProfileByNormalized(normalizedTo)
  if (!profile) {
    console.warn('[auth] google account remap skipped: renamed profile not found', {
      normalizedTo,
    })
    return
  }

  const { error } = await client
    .from('oauth_accounts')
    .update({
      profile_id: profile.id,
      normalized_username: profile.normalized_username,
      updated_at: new Date().toISOString(),
    })
    .eq('provider', 'google')
    .eq('normalized_username', from)

  if (error) {
    console.warn('[auth] google account remap failed', { message: error.message })
  }
}
