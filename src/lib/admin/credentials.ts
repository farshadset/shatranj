import { requireClient } from '@/lib/supabase/admin'

/**
 * The password after it has been changed in the panel.
 *
 * `ADMIN_PASSWORD` is read-only at runtime, so it stays the bootstrap credential and the
 * fallback; a row here takes precedence once it exists. Read failures deliberately come
 * back as null rather than throwing: before this migration is applied, sign-in must still
 * work through the environment password, and an administrator must not be locked out of
 * the page whose job is to fix the configuration.
 *
 * The table is in front of the generated types, so it goes through the same `as never`
 * escape the admin passkey queries use.
 */

type CredentialRow = { password_hash: string }

export async function readStoredPasswordHash(): Promise<string | null> {
  try {
    const admin = requireClient()
    const { data, error } = await admin
      .from('admin_credentials' as never)
      .select('password_hash')
      .eq('id', true)
      .maybeSingle()

    if (error) {
      console.warn('[admin/credentials] read failed:', error.code, error.message)
      return null
    }

    const row = (data as CredentialRow | null) ?? null
    return typeof row?.password_hash === 'string' && row.password_hash ? row.password_hash : null
  } catch (error) {
    console.warn(
      '[admin/credentials] read failed:',
      error instanceof Error ? error.message : error,
    )
    return null
  }
}

export async function writeStoredPasswordHash(passwordHash: string): Promise<void> {
  const admin = requireClient()
  const { error } = await admin.from('admin_credentials' as never).upsert({
    id: true,
    password_hash: passwordHash,
    updated_at: new Date().toISOString(),
  } as never)

  if (error) throw new Error(error.message)
}
