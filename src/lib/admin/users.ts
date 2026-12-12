import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto'
import { requireClient } from '@/lib/supabase/admin'
import {
  ADMIN_ROLES,
  effectivePermissions,
  isAssignablePermission,
  isPermission,
  rolePermissions,
  storedExtras,
  type AdminRole,
  type Permission,
} from '@/lib/admin/permissions'
import type { AdminPrincipal } from '@/lib/admin/session'

/**
 * The database side of the admin team: invitations, the pending account, activation and
 * revocation.
 *
 * Nothing here is trusted by the browser. The invite token and the activation code are
 * stored as hashes; the raw values exist only in the response that creates them, so a
 * copy of the database cannot be used to claim an invite or approve an account. The
 * activation code is an HMAC rather than a plain hash because six digits have only a
 * million combinations — without the server secret, a leaked table is enough to brute
 * force one offline.
 */

const INVITE_TTL_MINUTES = 15
const ACTIVATION_TTL_MINUTES = 15
const ACTIVATION_MAX_ATTEMPTS = 5

export class AdminTeamError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400,
  ) {
    super(message)
    this.name = 'AdminTeamError'
  }
}

export type AdminUserRow = {
  id: string
  username: string
  display_name: string | null
  role: AdminRole
  permissions: string[] | null
  status: 'pending' | 'active' | 'disabled'
  token_version: number
  created_at: string
  updated_at: string
  activated_at: string | null
  last_login_at: string | null
  last_login_ip: string | null
  last_login_ua: string | null
}

export type AdminInviteRow = {
  id: string
  token_hash: string
  username: string
  display_name: string | null
  role: AdminRole
  permissions: string[] | null
  created_by: string | null
  created_by_name: string | null
  expires_at: string
  used_at: string | null
  admin_id: string | null
  activation_code_hash: string | null
  activation_code_expires_at: string | null
  activation_code_attempts: number
  created_at: string
}

type PasskeyRow = {
  id: string
  admin_user_id: string | null
  credential_id: string
  device_name: string | null
  device_type: string | null
  backup_state: boolean | null
  created_at: string
  last_used_at: string | null
}

export type AdminDevice = {
  name: string | null
  type: string | null
  createdAt: string
  lastUsedAt: string | null
}

export type TeamMember = {
  id: string
  username: string
  displayName: string | null
  role: AdminRole
  permissions: string[]
  status: AdminUserRow['status']
  createdAt: string
  activatedAt: string | null
  lastLoginAt: string | null
  lastLoginIp: string | null
  lastLoginUa: string | null
  device: AdminDevice | null
}

export type PendingMember = TeamMember & {
  invite: {
    id: string
    expiresAt: string | null
    attempts: number
    createdAt: string
  }
}

function sessionSecret(): string {
  return process.env.ADMIN_SESSION_SECRET?.trim() || process.env.ADMIN_PASSWORD?.trim() || ''
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export function hashInviteToken(token: string): string {
  return sha256Hex(token)
}

export function hashActivationCode(inviteId: string, code: string): string {
  return createHmac('sha256', sessionSecret())
    .update(`${inviteId}:${code}`)
    .digest('hex')
}

function equalHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  try {
    return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'))
  } catch {
    return false
  }
}

export function usernameProblem(value: string): string | null {
  if (value.length < 3) return 'نام کاربری باید حداقل ۳ نویسه باشد.'
  if (value.length > 32) return 'نام کاربری بیش از حد بلند است.'
  if (!/^[\p{L}\p{N}._-]+$/u.test(value)) {
    return 'نام کاربری فقط می‌تواند حروف، رقم، نقطه، خط تیره و زیرخط داشته باشد.'
  }
  return null
}

function displayNameProblem(value: string): string | null {
  if (value.length > 80) return 'نام نمایشی بیش از حد بلند است.'
  return null
}

function roleProblem(value: unknown): value is AdminRole {
  return typeof value === 'string' && (ADMIN_ROLES as readonly string[]).includes(value)
}

function sanitizePermissions(value: unknown): Permission[] {
  if (!Array.isArray(value)) return []
  const result = new Set<Permission>()
  for (const item of value) {
    if (isAssignablePermission(item)) result.add(item)
  }
  return [...result]
}

async function adminClient() {
  return requireClient()
}

export async function loadAdmin(id: string): Promise<AdminUserRow | null> {
  const admin = await adminClient()
  const { data, error } = await admin
    .from('admin_users' as never)
    .select(
      'id, username, display_name, role, permissions, status, token_version, created_at, updated_at, activated_at, last_login_at, last_login_ip, last_login_ua',
    )
    .eq('id', id)
    .maybeSingle()

  if (error) {
    console.error('[admin/team] load failed:', error.code, error.message)
    throw new AdminTeamError('TEAM_UNAVAILABLE', 'اطلاعات ادمین خوانده نشد.', 503)
  }
  return ((data as unknown) as AdminUserRow | null) ?? null
}

export function principalFor(row: AdminUserRow): AdminPrincipal {
  return {
    id: row.id,
    username: row.username,
    role: row.role,
    permissions: effectivePermissions(row.role, row.permissions),
    tokenVersion: row.token_version,
    owner: false,
  }
}

/** Re-reads the row behind a signed cookie, so revocation is immediate. */
export async function principalStillValid(principal: AdminPrincipal): Promise<AdminPrincipal | null> {
  if (principal.owner) return principal
  if (!principal.id) return null
  const row = await loadAdmin(principal.id)
  if (!row) return null
  if (row.status !== 'active') return null
  if (row.token_version !== principal.tokenVersion) return null
  return principalFor(row)
}

export async function listTeam(): Promise<{ admins: TeamMember[]; pending: PendingMember[] }> {
  const admin = await adminClient()

  const { data: userData, error: userError } = await admin
    .from('admin_users' as never)
    .select(
      'id, username, display_name, role, permissions, status, token_version, created_at, updated_at, activated_at, last_login_at, last_login_ip, last_login_ua',
    )
    .order('created_at', { ascending: true })

  if (userError) {
    console.error('[admin/team] list failed:', userError.code, userError.message)
    throw new AdminTeamError('TEAM_UNAVAILABLE', 'فهرست ادمین‌ها خوانده نشد.', 503)
  }

  const rows = ((userData ?? []) as unknown) as AdminUserRow[]

  const { data: passkeyData } = await admin
    .from('admin_passkeys' as never)
    .select('id, admin_user_id, credential_id, device_name, device_type, backup_state, created_at, last_used_at')
    .not('admin_user_id', 'is', null)

  const devices = new Map<string, AdminDevice>()
  for (const row of ((passkeyData ?? []) as unknown) as PasskeyRow[]) {
    if (!row.admin_user_id) continue
    devices.set(row.admin_user_id, {
      name: row.device_name,
      type: row.device_type,
      createdAt: row.created_at,
      lastUsedAt: row.last_used_at,
    })
  }

  const { data: inviteData } = await admin
    .from('admin_invites' as never)
    .select(
      'id, token_hash, username, display_name, role, permissions, created_by, created_by_name, expires_at, used_at, admin_id, activation_code_hash, activation_code_expires_at, activation_code_attempts, created_at',
    )
    .not('admin_id', 'is', null)
    .order('created_at', { ascending: false })

  const invites = ((inviteData ?? []) as unknown) as AdminInviteRow[]
  const inviteByAdmin = new Map<string, AdminInviteRow>()
  for (const invite of invites) {
    if (!invite.admin_id) continue
    if (!inviteByAdmin.has(invite.admin_id)) inviteByAdmin.set(invite.admin_id, invite)
  }

  const members: TeamMember[] = rows.map((row) => ({
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    permissions: effectivePermissions(row.role, row.permissions),
    status: row.status,
    createdAt: row.created_at,
    activatedAt: row.activated_at,
    lastLoginAt: row.last_login_at,
    lastLoginIp: row.last_login_ip,
    lastLoginUa: row.last_login_ua,
    device: devices.get(row.id) ?? null,
  }))

  const pending: PendingMember[] = []
  for (const member of members) {
    if (member.status !== 'pending') continue
    const invite = inviteByAdmin.get(member.id)
    pending.push({
      ...member,
      invite: {
        id: invite?.id ?? '',
        expiresAt: invite?.activation_code_expires_at ?? null,
        attempts: invite?.activation_code_attempts ?? 0,
        createdAt: invite?.created_at ?? member.createdAt,
      },
    })
  }

  return { admins: members, pending }
}

export async function findInviteByToken(token: string): Promise<AdminInviteRow | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null
  const admin = await adminClient()
  const { data, error } = await admin
    .from('admin_invites' as never)
    .select(
      'id, token_hash, username, display_name, role, permissions, created_by, created_by_name, expires_at, used_at, admin_id, activation_code_hash, activation_code_expires_at, activation_code_attempts, created_at',
    )
    .eq('token_hash', hashInviteToken(token))
    .maybeSingle()

  if (error) {
    console.error('[admin/team] invite lookup failed:', error.code, error.message)
    throw new AdminTeamError('TEAM_UNAVAILABLE', 'دعوت‌نامه خوانده نشد.', 503)
  }
  return ((data as unknown) as AdminInviteRow | null) ?? null
}

export async function createInvite(input: {
  username: unknown
  displayName?: unknown
  role: unknown
  permissions?: unknown
  expiresInMinutes?: unknown
  createdBy: AdminPrincipal
}): Promise<{ id: string; token: string; expiresAt: string }> {
  const username = typeof input.username === 'string' ? input.username.trim() : ''
  const problem = usernameProblem(username)
  if (problem) throw new AdminTeamError('INVALID_USERNAME', problem)

  const displayName =
    typeof input.displayName === 'string' ? input.displayName.trim().slice(0, 80) : ''
  const nameProblem = displayNameProblem(displayName)
  if (nameProblem) throw new AdminTeamError('INVALID_NAME', nameProblem)

  if (!roleProblem(input.role)) {
    throw new AdminTeamError('INVALID_ROLE', 'نقش انتخاب‌شده معتبر نیست.')
  }
  const role = input.role
  const permissions = sanitizePermissions(input.permissions)

  const minutes =
    typeof input.expiresInMinutes === 'number' && Number.isFinite(input.expiresInMinutes)
      ? Math.round(input.expiresInMinutes)
      : INVITE_TTL_MINUTES
  const ttl = Math.min(Math.max(minutes, 5), 24 * 60)

  const admin = await adminClient()

  const { data: existing, error: existingError } = await admin
    .from('admin_users' as never)
    .select('id, username')
    .limit(500)
  if (existingError) {
    throw new AdminTeamError('TEAM_UNAVAILABLE', 'بررسی نام کاربری ناموفق بود.', 503)
  }
  const taken = ((existing ?? []) as unknown as Array<{ id: string; username: string }>).some(
    (row) => row.username.toLowerCase() === username.toLowerCase(),
  )
  if (taken) throw new AdminTeamError('USERNAME_TAKEN', 'این نام کاربری قبلاً استفاده شده است.', 409)

  const { data: openInvites } = await admin
    .from('admin_invites' as never)
    .select('id, username')
    .is('used_at', null)
  const pendingSameName = ((openInvites ?? []) as unknown as Array<{ id: string; username: string }>).some(
    (row) => row.username.toLowerCase() === username.toLowerCase(),
  )
  if (pendingSameName) {
    throw new AdminTeamError('USERNAME_TAKEN', 'برای این نام کاربری یک دعوت باز وجود دارد.', 409)
  }

  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + ttl * 60 * 1000).toISOString()

  const { data, error } = await admin
    .from('admin_invites' as never)
    .insert({
      token_hash: hashInviteToken(token),
      username,
      display_name: displayName || null,
      role,
      permissions,
      created_by: input.createdBy.id,
      created_by_name: input.createdBy.username,
      expires_at: expiresAt,
    } as never)
    .select('id')
    .single()

  if (error || !data) {
    console.error('[admin/team] invite insert failed:', error?.code, error?.message)
    throw new AdminTeamError('INVITE_NOT_CREATED', 'ساخت دعوت‌نامه ناموفق بود.', 500)
  }

  return {
    id: ((data as unknown) as { id: string }).id,
    token,
    expiresAt,
  }
}

/**
 * Claims an invite and creates the pending administrator. The invite is marked used with
 * a conditional update first, so two devices scanning the same QR cannot both register;
 * only the update that sees `used_at is null` proceeds.
 */
export async function registerInviteAccount(input: {
  invite: AdminInviteRow
  credential: {
    credentialId: string
    publicKeyHex: string
    counter: number
    transports: string[]
    deviceType: string
    backupState: boolean
    attestationType: string
    aaguid: string
    deviceName: string
  }
}): Promise<{ admin: AdminUserRow; activationCode: string; codeExpiresAt: string }> {
  const admin = await adminClient()
  const now = new Date().toISOString()

  const { data: claimed, error: claimError } = await admin
    .from('admin_invites' as never)
    .update({ used_at: now } as never)
    .eq('id', input.invite.id)
    .is('used_at', null)
    .select('id')

  if (claimError) {
    console.error('[admin/team] invite claim failed:', claimError.code, claimError.message)
    throw new AdminTeamError('TEAM_UNAVAILABLE', 'ثبت دعوت‌نامه ناموفق بود.', 503)
  }
  if (!claimed || (claimed as unknown[]).length === 0) {
    throw new AdminTeamError('INVITE_USED', 'این دعوت‌نامه قبلاً استفاده شده است.', 409)
  }

  let adminId: string | null = null
  try {
    const { data: created, error: createError } = await admin
      .from('admin_users' as never)
      .insert({
        username: input.invite.username,
        display_name: input.invite.display_name,
        role: input.invite.role,
        permissions: input.invite.permissions ?? [],
        status: 'pending',
        created_by: input.invite.created_by,
      } as never)
      .select(
        'id, username, display_name, role, permissions, status, token_version, created_at, updated_at, activated_at, last_login_at, last_login_ip, last_login_ua',
      )
      .single()

    if (createError || !created) {
      console.error('[admin/team] pending admin insert failed:', createError?.code, createError?.message)
      throw new AdminTeamError(
        'USERNAME_TAKEN',
        'ساخت حساب ناموفق بود؛ ممکن است نام کاربری قبلاً ثبت شده باشد.',
        409,
      )
    }

    const row = (created as unknown) as AdminUserRow
    adminId = row.id

    const { error: passkeyError } = await admin.from('admin_passkeys' as never).insert({
      admin_user_id: row.id,
      credential_id: input.credential.credentialId,
      public_key: input.credential.publicKeyHex,
      counter: input.credential.counter,
      device_name: input.credential.deviceName,
      transports: input.credential.transports,
      attestation_type: input.credential.attestationType,
      aaguid: input.credential.aaguid,
      device_type: input.credential.deviceType,
      backup_state: input.credential.backupState,
    } as never)

    if (passkeyError) {
      console.error('[admin/team] passkey insert failed:', passkeyError.code, passkeyError.message)
      throw new AdminTeamError('PASSKEY_NOT_SAVED', 'ذخیرهٔ اثر انگشت ناموفق بود.', 500)
    }

    const code = String(randomInt(100000, 1000000))
    const codeExpiresAt = new Date(Date.now() + ACTIVATION_TTL_MINUTES * 60 * 1000).toISOString()

    const { error: inviteError } = await admin
      .from('admin_invites' as never)
      .update({
        admin_id: row.id,
        activation_code_hash: hashActivationCode(input.invite.id, code),
        activation_code_expires_at: codeExpiresAt,
        activation_code_attempts: 0,
      } as never)
      .eq('id', input.invite.id)

    if (inviteError) {
      console.error('[admin/team] activation code save failed:', inviteError.code, inviteError.message)
      throw new AdminTeamError('CODE_NOT_SAVED', 'ذخیرهٔ کد فعال‌سازی ناموفق بود.', 500)
    }

    return { admin: row, activationCode: code, codeExpiresAt }
  } catch (error) {
    // Leaving a half-registered account (or a consumed invite) behind would make the QR
    // unusable with no way to retry, so both are rolled back on any failure.
    if (adminId) {
      await admin.from('admin_users' as never).delete().eq('id', adminId)
    }
    await admin
      .from('admin_invites' as never)
      .update({ used_at: null, admin_id: null } as never)
      .eq('id', input.invite.id)
    throw error
  }
}

export async function activateAdmin(
  adminId: string,
  code: string,
): Promise<AdminUserRow> {
  if (!/^\d{6}$/.test(code)) {
    throw new AdminTeamError('INVALID_CODE', 'کد فعال‌سازی باید ۶ رقم باشد.')
  }

  const admin = await adminClient()
  const row = await loadAdmin(adminId)
  if (!row) throw new AdminTeamError('NOT_FOUND', 'ادمین پیدا نشد.', 404)
  if (row.status === 'active') {
    throw new AdminTeamError('ALREADY_ACTIVE', 'این ادمین قبلاً فعال شده است.', 409)
  }
  if (row.status !== 'pending') {
    throw new AdminTeamError('NOT_PENDING', 'این حساب در انتظار تأیید نیست.', 409)
  }

  const { data: inviteData, error: inviteError } = await admin
    .from('admin_invites' as never)
    .select('id, activation_code_hash, activation_code_expires_at, activation_code_attempts')
    .eq('admin_id', adminId)
    .not('activation_code_hash', 'is', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (inviteError) {
    console.error('[admin/team] activation read failed:', inviteError.code, inviteError.message)
    throw new AdminTeamError('TEAM_UNAVAILABLE', 'کد فعال‌سازی خوانده نشد.', 503)
  }

  const invite = (inviteData as unknown as {
    id: string
    activation_code_hash: string | null
    activation_code_expires_at: string | null
    activation_code_attempts: number
  } | null)

  if (!invite?.activation_code_hash || !invite.activation_code_expires_at) {
    throw new AdminTeamError('NO_CODE', 'کد فعال‌سازی برای این حساب وجود ندارد.', 404)
  }
  if (new Date(invite.activation_code_expires_at).getTime() <= Date.now()) {
    throw new AdminTeamError('CODE_EXPIRED', 'کد فعال‌سازی منقضی شده است؛ دعوت را لغو و دوباره بسازید.', 410)
  }
  if (invite.activation_code_attempts >= ACTIVATION_MAX_ATTEMPTS) {
    throw new AdminTeamError('TOO_MANY_ATTEMPTS', 'تعداد تلاش‌ها بیش از حد مجاز است؛ دعوت را دوباره بسازید.', 429)
  }

  const expected = invite.activation_code_hash
  const actual = hashActivationCode(invite.id, code)
  if (!equalHex(actual, expected)) {
    const attempts = invite.activation_code_attempts + 1
    const exhausted = attempts >= ACTIVATION_MAX_ATTEMPTS
    await admin
      .from('admin_invites' as never)
      .update({
        activation_code_attempts: attempts,
        ...(exhausted ? { activation_code_hash: null, activation_code_expires_at: null } : {}),
      } as never)
      .eq('id', invite.id)

    throw new AdminTeamError(
      exhausted ? 'TOO_MANY_ATTEMPTS' : 'WRONG_CODE',
      exhausted
        ? 'کد پنج بار اشتباه وارد شد و باطل گردید؛ دعوت را دوباره بسازید.'
        : `کد فعال‌سازی اشتباه است. ${ACTIVATION_MAX_ATTEMPTS - attempts} تلاش باقی مانده است.`,
      exhausted ? 429 : 400,
    )
  }

  const { data: updated, error: updateError } = await admin
    .from('admin_users' as never)
    .update({ status: 'active', activated_at: new Date().toISOString(), updated_at: new Date().toISOString() } as never)
    .eq('id', adminId)
    .eq('status', 'pending')
    .select(
      'id, username, display_name, role, permissions, status, token_version, created_at, updated_at, activated_at, last_login_at, last_login_ip, last_login_ua',
    )
    .maybeSingle()

  if (updateError || !updated) {
    console.error('[admin/team] activation update failed:', updateError?.code, updateError?.message)
    throw new AdminTeamError('ACTIVATION_FAILED', 'فعال‌سازی ناموفق بود.', 500)
  }

  await admin
    .from('admin_invites' as never)
    .update({ activation_code_hash: null, activation_code_expires_at: null } as never)
    .eq('id', invite.id)

  return (updated as unknown) as AdminUserRow
}

export async function updateAdmin(
  adminId: string,
  input: { displayName?: unknown; role?: unknown; permissions?: unknown },
): Promise<AdminUserRow> {
  const admin = await adminClient()
  const row = await loadAdmin(adminId)
  if (!row) throw new AdminTeamError('NOT_FOUND', 'ادمین پیدا نشد.', 404)

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }

  if (input.displayName !== undefined) {
    const displayName = typeof input.displayName === 'string' ? input.displayName.trim().slice(0, 80) : ''
    const problem = displayNameProblem(displayName)
    if (problem) throw new AdminTeamError('INVALID_NAME', problem)
    patch.display_name = displayName || null
  }

  let permissionsChanged = false
  if (input.role !== undefined) {
    if (!roleProblem(input.role)) throw new AdminTeamError('INVALID_ROLE', 'نقش معتبر نیست.')
    if (input.role !== row.role) {
      patch.role = input.role
      permissionsChanged = true
    }
  }

  if (input.permissions !== undefined) {
    const role = (patch.role as AdminRole | undefined) ?? row.role
    patch.permissions = storedExtras(role, sanitizePermissions(input.permissions))
    permissionsChanged = true
  }

  if (permissionsChanged) {
    patch.token_version = row.token_version + 1
  }

  const { data, error } = await admin
    .from('admin_users' as never)
    .update(patch as never)
    .eq('id', adminId)
    .select(
      'id, username, display_name, role, permissions, status, token_version, created_at, updated_at, activated_at, last_login_at, last_login_ip, last_login_ua',
    )
    .maybeSingle()

  if (error || !data) {
    console.error('[admin/team] update failed:', error?.code, error?.message)
    throw new AdminTeamError('UPDATE_FAILED', 'ذخیرهٔ تغییرات ناموفق بود.', 500)
  }
  return (data as unknown) as AdminUserRow
}

export async function disableAdmin(adminId: string): Promise<void> {
  const admin = await adminClient()
  const row = await loadAdmin(adminId)
  if (!row) throw new AdminTeamError('NOT_FOUND', 'ادمین پیدا نشد.', 404)

  const { error } = await admin
    .from('admin_users' as never)
    .update({
      status: 'disabled',
      token_version: row.token_version + 1,
      updated_at: new Date().toISOString(),
    } as never)
    .eq('id', adminId)

  if (error) {
    console.error('[admin/team] disable failed:', error.code, error.message)
    throw new AdminTeamError('DISABLE_FAILED', 'غیرفعال‌سازی ناموفق بود.', 500)
  }

  // The device is revoked with the person: a disabled administrator must not keep a
  // credential that can be switched back on from another browser.
  await admin.from('admin_passkeys' as never).delete().eq('admin_user_id', adminId)
}

export async function deleteAdmin(adminId: string): Promise<void> {
  const admin = await adminClient()
  const { error } = await admin.from('admin_users' as never).delete().eq('id', adminId)
  if (error) {
    console.error('[admin/team] delete failed:', error.code, error.message)
    throw new AdminTeamError('DELETE_FAILED', 'حذف ادمین ناموفق بود.', 500)
  }
}

export async function revokePendingInvite(inviteId: string): Promise<void> {
  const admin = await adminClient()
  const { data } = await admin
    .from('admin_invites' as never)
    .select('id, admin_id')
    .eq('id', inviteId)
    .maybeSingle()

  const row = (data as unknown as { id: string; admin_id: string | null } | null)
  if (!row) throw new AdminTeamError('NOT_FOUND', 'دعوت پیدا نشد.', 404)
  if (row.admin_id) {
    await deleteAdmin(row.admin_id)
    return
  }

  const { error } = await admin.from('admin_invites' as never).delete().eq('id', inviteId)
  if (error) {
    console.error('[admin/team] invite delete failed:', error.code, error.message)
    throw new AdminTeamError('DELETE_FAILED', 'لغو دعوت ناموفق بود.', 500)
  }
}

export async function recordAdminLogin(adminId: string, request: Request): Promise<void> {
  const admin = await adminClient()
  const ip = (request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip')?.trim() ||
    '').slice(0, 80)
  const ua = (request.headers.get('user-agent') ?? '').slice(0, 300)
  const { error } = await admin
    .from('admin_users' as never)
    .update({ last_login_at: new Date().toISOString(), last_login_ip: ip || null, last_login_ua: ua || null } as never)
    .eq('id', adminId)
  if (error) {
    console.warn('[admin/team] last-login update failed:', error.code, error.message)
  }
}

/** Credential rows for the public passkey options route: active admins plus the owner. */
export async function activePasskeyCredentials(): Promise<
  Array<{ credential_id: string; transports: string[] | null }>
> {
  const admin = await adminClient()
  const { data: adminsData, error: adminsError } = await admin
    .from('admin_users' as never)
    .select('id')
    .eq('status', 'active')

  if (adminsError) {
    console.warn('[admin/team] active admins read failed:', adminsError.code, adminsError.message)
    return []
  }
  const activeIds = ((adminsData ?? []) as unknown as Array<{ id: string }>).map((row) => row.id)

  const { data, error } = await admin
    .from('admin_passkeys' as never)
    .select('credential_id, transports, admin_user_id')

  if (error) {
    console.warn('[admin/team] passkey list failed:', error.code, error.message)
    return []
  }

  return ((data ?? []) as unknown as Array<{
    credential_id: string
    transports: string[] | null
    admin_user_id: string | null
  }>)
    .filter((row) => row.admin_user_id === null || activeIds.includes(row.admin_user_id))
    .map((row) => ({ credential_id: row.credential_id, transports: row.transports }))
}

export { rolePermissions, isPermission }
