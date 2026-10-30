import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { isAdminConfigured } from '@/lib/admin/session'

export class SupabaseAdminUnavailableError extends Error {
  constructor(message = 'اتصال به دیتابیس برقرار نیست.') {
    super(message)
  }
}

export function requireClient(): NonNullable<ReturnType<typeof getSupabaseAdmin>> {
  if (!isAdminConfigured()) {
    throw new SupabaseAdminUnavailableError('ADMIN_PASSWORD تنظیم نشده است.')
  }
  const admin = getSupabaseAdmin()
  if (!admin) throw new SupabaseAdminUnavailableError('اتصال به دیتابیس برقرار نیست.')
  return admin
}
