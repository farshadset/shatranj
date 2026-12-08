/**
 * The link between a verified phone number and one profile.
 *
 * Kept in `profile_phones` rather than a column on `profiles` because the
 * profile store persists whole rows from an in-memory snapshot: a column it
 * does not hydrate would be reset to null by the next rename or login save.
 * This table is written only here, through the service-role client.
 */

import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'

export interface PhoneProfile {
  id: string
  username: string
}

export async function findProfileByPhone(phone: string): Promise<PhoneProfile | null> {
  const admin = getSupabaseAdmin()
  if (!admin) return null
  const { data, error } = await admin
    .from('profile_phones' as never)
    .select('profile_id')
    .eq('phone', phone)
    .limit(1)
  if (error) {
    console.warn('[auth] phone lookup failed', { message: error.message })
    return null
  }
  const row = ((data ?? []) as unknown as Array<{ profile_id: string }>)[0]
  if (!row) return null

  const { data: profile, error: profileError } = await admin
    .from('profiles')
    .select('id,username')
    .eq('id', row.profile_id)
    .limit(1)
  if (profileError) {
    console.warn('[auth] phone profile lookup failed', { message: profileError.message })
    return null
  }
  const found = (profile ?? [])[0]
  return found ? { id: found.id, username: found.username } : null
}

export async function findPhoneForProfile(profileId: string): Promise<string | null> {
  const admin = getSupabaseAdmin()
  if (!admin) return null
  const { data, error } = await admin
    .from('profile_phones' as never)
    .select('phone')
    .eq('profile_id', profileId)
    .limit(1)
  if (error) {
    console.warn('[auth] profile phone read failed', { message: error.message })
    return null
  }
  const row = ((data ?? []) as unknown as Array<{ phone: string }>)[0]
  return row?.phone ?? null
}

export type LinkPhoneResult = 'ok' | 'taken' | 'storage'

export async function linkPhoneToProfile(profileId: string, phone: string): Promise<LinkPhoneResult> {
  const admin = getSupabaseAdmin()
  if (!admin) return 'storage'

  const existing = await findProfileByPhone(phone)
  if (existing && existing.id !== profileId) return 'taken'

  const { error } = await admin
    .from('profile_phones' as never)
    .upsert({ profile_id: profileId, phone, verified_at: new Date().toISOString() } as never, {
      onConflict: 'profile_id',
    })
  if (error) {
    if (error.code === '23505') return 'taken'
    console.warn('[auth] phone link failed', { message: error.message })
    return 'storage'
  }

  // The legacy notice has done its job once a phone is attached.
  await admin
    .from('profile_notifications' as never)
    .delete()
    .eq('user_id', profileId)
    .eq('type', 'account_link_required')
  return 'ok'
}
