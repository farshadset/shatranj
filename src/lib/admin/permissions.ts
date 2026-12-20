/**
 * What an administrator is allowed to do.
 *
 * The catalogue is deliberately flat — one string per capability — because it is checked
 * in three places that must agree: the middleware (coarse, from the signed cookie), the
 * route/page guards (fresh, from the database) and the navigation (cosmetic, hides links
 * the person cannot use). Roles are only bundles of these strings; an invite can add
 * individual capabilities on top, but never ones the catalogue does not name.
 *
 * `*` is the owner's wildcard. Only the environment-password owner ever holds it; it is
 * not purchasable through an invite and `isAssignablePermission` refuses it.
 */

export const PERMISSIONS = [
  'dashboard.view',
  'games.view',
  'games.manage',
  'unanswered.view',
  'sessions.view',
  'sessions.manage',
  'errors.view',
  'players.view',
  'players.manage',
  'anti-cheat.view',
  'anti-cheat.manage',
  'chat.view',
  'chat.manage',
  'learn.view',
  'learn.manage',
  'news.view',
  'news.manage',
  'discounts.view',
  'discounts.manage',
  'clubs.view',
  'clubs.manage',
  'arena.view',
  'arena.manage',
  'scale.view',
  'backups.view',
  'backups.manage',
  'settings.manage',
  'admins.manage',
] as const

export type Permission = (typeof PERMISSIONS)[number]

export const ADMIN_ROLES = ['admin', 'moderator', 'editor', 'viewer'] as const
export type AdminRole = (typeof ADMIN_ROLES)[number] | 'owner'

/** Capabilities that no invite may grant, whatever the role. Owner only. */
const OWNER_ONLY = new Set<Permission>(['settings.manage', 'admins.manage'])

/** The dashboard is the owner's overview; other roles land on their own section. */
OWNER_ONLY.add('dashboard.view')

const ROLE_PERMISSIONS: Record<AdminRole, readonly Permission[]> = {
  owner: ['*' as Permission],
  admin: PERMISSIONS.filter(
    (permission) => !OWNER_ONLY.has(permission),
  ) as readonly Permission[],
  moderator: [
    'games.view',
    'unanswered.view',
    'sessions.view',
    'players.view',
    'players.manage',
    'anti-cheat.view',
    'anti-cheat.manage',
    'chat.view',
    'chat.manage',
  ],
  editor: [
    'learn.view',
    'learn.manage',
    'news.view',
    'news.manage',
    'discounts.view',
    'discounts.manage',
    'clubs.view',
    'clubs.manage',
    'arena.view',
    'arena.manage',
  ],
  viewer: [
    'games.view',
    'unanswered.view',
    'sessions.view',
    'players.view',
    'anti-cheat.view',
    'chat.view',
    'learn.view',
    'news.view',
    'discounts.view',
    'clubs.view',
    'arena.view',
  ],
}

export const ROLE_LABELS: Record<AdminRole, string> = {
  owner: 'سوپر ادمین',
  admin: 'مدیر',
  moderator: 'ناظر',
  editor: 'ویرایشگر محتوا',
  viewer: 'فقط مشاهده',
}

export const PERMISSION_LABELS: Record<Permission, string> = {
  'dashboard.view': 'داشبورد',
  'games.view': 'دیدن بازی‌ها',
  'games.manage': 'مدیریت بازی‌ها',
  'unanswered.view': 'دیدن درخواست‌های بی‌پاسخ',
  'sessions.view': 'دیدن آنلاین‌ها',
  'sessions.manage': 'مدیریت آنلاین‌ها',
  'errors.view': 'دیدن خطاها',
  'players.view': 'دیدن بازیکنان',
  'players.manage': 'مدیریت بازیکنان',
  'anti-cheat.view': 'دیدن ضدتقلب',
  'anti-cheat.manage': 'مدیریت ضدتقلب',
  'chat.view': 'دیدن گفتگوها',
  'chat.manage': 'مدیریت گفتگوها',
  'learn.view': 'دیدن آموزش',
  'learn.manage': 'مدیریت آموزش',
  'news.view': 'دیدن اخبار',
  'news.manage': 'مدیریت اخبار',
  'discounts.view': 'دیدن تخفیف‌ها',
  'discounts.manage': 'مدیریت تخفیف‌ها',
  'clubs.view': 'دیدن باشگاه‌ها',
  'clubs.manage': 'مدیریت باشگاه‌ها',
  'arena.view': 'دیدن آرنا',
  'arena.manage': 'مدیریت آرنا',
  'scale.view': 'دیدن مقیاس',
  'backups.view': 'دیدن بکاپ‌ها',
  'backups.manage': 'اجرای بکاپ',
  'settings.manage': 'تنظیمات امنیتی',
  'admins.manage': 'مدیریت ادمین‌ها',
}

export function isPermission(value: unknown): value is Permission {
  return typeof value === 'string' && (PERMISSIONS as readonly string[]).includes(value)
}

/** An invite may grant any catalogued capability except the owner-only ones. */
export function isAssignablePermission(value: unknown): value is Permission {
  return isPermission(value) && !OWNER_ONLY.has(value)
}

export function rolePermissions(role: AdminRole): string[] {
  return [...ROLE_PERMISSIONS[role]]
}

/**
 * The effective set: the role's bundle plus whatever was ticked on the invite. Duplicates
 * are removed and owner-only permissions are refused even if an old row still carries
 * one.
 */
export function effectivePermissions(role: AdminRole, extra: readonly string[] | null | undefined): string[] {
  if (role === 'owner') return ['*']
  const granted = new Set<string>(ROLE_PERMISSIONS[role])
  for (const permission of extra ?? []) {
    if (isAssignablePermission(permission)) granted.add(permission)
  }
  return [...granted]
}

export function hasPermission(permissions: readonly string[], required: string): boolean {
  return permissions.includes('*') || permissions.includes(required)
}

/** Extra permissions stored on a row, minus whatever the role already includes. */
export function storedExtras(role: AdminRole, extra: readonly string[] | null | undefined): string[] {
  const base = new Set(ROLE_PERMISSIONS[role])
  const result = new Set<string>()
  for (const permission of extra ?? []) {
    if (isAssignablePermission(permission) && !base.has(permission)) result.add(permission)
  }
  return [...result]
}

/** The first page an administrator may open, used when the dashboard is owner-only. */
export function landingPath(permissions: readonly string[]): string | null {
  const sections: Array<[string, string]> = [
    ['games.view', '/admin/games'],
    ['players.view', '/admin/players'],
    ['anti-cheat.view', '/admin/anti-cheat'],
    ['chat.view', '/admin/chat'],
    ['news.view', '/admin/news'],
    ['learn.view', '/admin/learn'],
    ['discounts.view', '/admin/discounts'],
    ['clubs.view', '/admin/clubs'],
    ['arena.view', '/admin/arena'],
    ['sessions.view', '/admin/sessions'],
    ['unanswered.view', '/admin/unmatched'],
    ['errors.view', '/admin/errors'],
    ['scale.view', '/admin/scale'],
    ['backups.view', '/admin/backups'],
  ]
  for (const [permission, path] of sections) {
    if (hasPermission(permissions, permission)) return path
  }
  return null
}
