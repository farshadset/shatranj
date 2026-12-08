/**
 * The seller details the legal pages print.
 *
 * One object because the same identity has to appear on the privacy policy,
 * the terms and the contact page, and three copies would drift. `phone`,
 * `address` and `postalCode` stay empty until the owner supplies real values:
 * an empty field is hidden on the page rather than printed as a placeholder.
 * eNamad expects a reachable fixed phone and an address, so they must be
 * filled before the application is submitted.
 */
export const SITE_LEGAL = {
  brand: 'ChilliChess',
  brandFa: 'چیلیچس',
  domain: 'chillichess.ir',
  email: 'chilless.ir@gmail.com',
  phone: '',
  address: '',
  postalCode: '',
} as const

/** Shown on every legal page so a reader can tell how stale the text is. */
export const SITE_LEGAL_UPDATED = 'آذر ۱۴۰۵'
