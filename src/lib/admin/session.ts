/**
 * Being an administrator of this site.
 *
 * There are now several administrators but still no account system to borrow a session
 * from, so the cookie itself has to carry who the holder is. Version 2 of the cookie is
 * a signed JSON payload — id, username, role, permissions, token version, expiry — under
 * a server secret. The signature is checked in the middleware (edge runtime) without a
 * database round-trip; the route and page guards then read the row again, so a revoked
 * administrator loses access on their next action even though their signed cookie still
 * verifies.
 *
 * The old cookie (`<expiry>.<hmac under ADMIN_PASSWORD>`) still verifies and is mapped to
 * the environment-password owner. That is what keeps existing sessions, and the owner's
 * recovery path, working through the upgrade.
 *
 * Web Crypto rather than `node:crypto` throughout, because this file is read by middleware
 * — which runs on the edge runtime, where `node:crypto` does not exist — as well as by the
 * route handlers that mint and clear the cookie.
 */

import type { AdminRole } from '@/lib/admin/permissions'

export const ADMIN_COOKIE = 'chilli-admin'

/**
 * Twelve hours.
 *
 * Long enough that an admin is not signing in repeatedly through a working day, short
 * enough that a browser left open on a shared machine does not stay a way in overnight.
 */
export const SESSION_TTL_SECONDS = 60 * 60 * 12

export interface AdminPrincipal {
  /** The `admin_users.id`, or null for the environment-password owner. */
  id: string | null
  username: string
  role: AdminRole
  permissions: string[]
  tokenVersion: number
  owner: boolean
}

interface TokenPayload {
  v: 2
  sub: string | null
  u: string
  r: AdminRole
  p: string[]
  tv: number
  exp: number
}

/** The configured password, or null when there is none. */
function adminPassword(): string | null {
  return process.env.ADMIN_PASSWORD?.trim() || null
}

/**
 * The key that signs cookies.
 *
 * A dedicated secret is preferred so that changing the owner's password does not have to
 * invalidate (or silently keep alive) every administrator session; `ADMIN_PASSWORD` is
 * the fallback so a deployment that has not added the new variable keeps working.
 */
function sessionSecret(): string | null {
  return process.env.ADMIN_SESSION_SECRET?.trim() || adminPassword()
}

/**
 * Whether an administrator can be signed in at all.
 *
 * False means `ADMIN_PASSWORD` is unset, and the guard treats that as "nobody is the
 * admin" rather than "everyone is": a control that opens because it was not configured is
 * not a control, and the failure it would hide is exactly the one worth seeing.
 */
export function isAdminConfigured(): boolean {
  return adminPassword() !== null
}

function bytesToBase64url(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i])
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64urlToBytes(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function textToBase64url(text: string): string {
  return bytesToBase64url(new TextEncoder().encode(text))
}

function base64urlToText(value: string): string {
  return new TextDecoder().decode(base64urlToBytes(value))
}

async function hmacBase64url(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(message),
  )
  return bytesToBase64url(new Uint8Array(signature))
}

async function sha256Base64url(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return bytesToBase64url(new Uint8Array(digest))
}

/**
 * Compares two strings without returning early on the first difference.
 *
 * `===` on strings leaks, through how long it takes to fail, how much of a guess was
 * right — which turns a million wrong guesses into a few thousand. This walks both
 * strings either way. The length check in front of it is unavoidable and harmless: the
 * length of a signature is not a secret.
 */
function equalInConstantTime(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let difference = 0
  for (let i = 0; i < a.length; i += 1) difference |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return difference === 0
}

const OWNER_PRINCIPAL: AdminPrincipal = {
  id: null,
  username: 'owner',
  role: 'owner',
  permissions: ['*'],
  tokenVersion: 0,
  owner: true,
}

function ownerTokenPayload(expiresAt: number): TokenPayload {
  return {
    v: 2,
    sub: null,
    u: OWNER_PRINCIPAL.username,
    r: 'owner',
    p: ['*'],
    tv: 0,
    exp: expiresAt,
  }
}

async function signPayload(secret: string, payload: TokenPayload): Promise<string> {
  const body = textToBase64url(JSON.stringify(payload))
  const signature = await hmacBase64url(secret, `v2.${body}`)
  return `v2.${body}.${signature}`
}

/** Mints an owner cookie that is good for the next twelve hours. */
export async function createAdminToken(now: number = Date.now()): Promise<string | null> {
  const secret = sessionSecret()
  if (!secret || !adminPassword()) return null
  return signPayload(secret, ownerTokenPayload(now + SESSION_TTL_SECONDS * 1000))
}

/** Mints a cookie for a stored administrator row. */
export async function createAdminTokenFor(
  admin: {
    id: string
    username: string
    role: AdminRole
    permissions: string[]
    tokenVersion: number
  },
  now: number = Date.now(),
): Promise<string | null> {
  const secret = sessionSecret()
  if (!secret) return null
  return signPayload(secret, {
    v: 2,
    sub: admin.id,
    u: admin.username,
    r: admin.role,
    p: admin.permissions,
    tv: admin.tokenVersion,
    exp: now + SESSION_TTL_SECONDS * 1000,
  })
}

function isRole(value: unknown): value is AdminRole {
  return value === 'owner' || value === 'admin' || value === 'moderator' || value === 'editor' || value === 'viewer'
}

function payloadToPrincipal(payload: TokenPayload): AdminPrincipal | null {
  if (payload.sub === null) {
    if (payload.r !== 'owner') return null
    return { ...OWNER_PRINCIPAL, permissions: ['*'] }
  }
  if (typeof payload.sub !== 'string' || !payload.sub) return null
  if (typeof payload.u !== 'string' || !payload.u) return null
  if (!isRole(payload.r) || payload.r === 'owner') return null
  if (!Array.isArray(payload.p) || !payload.p.every((item) => typeof item === 'string')) return null
  if (!Number.isInteger(payload.tv) || payload.tv < 1) return null
  return {
    id: payload.sub,
    username: payload.u,
    role: payload.r,
    permissions: payload.p,
    tokenVersion: payload.tv,
    owner: false,
  }
}

/**
 * Reads a cookie value into the principal it names, or null when it is not one this site
 * minted, has expired, or is malformed.
 *
 * Expiry is checked against the signed payload rather than trusted from the cookie: the
 * timestamp is part of what was signed, so a cookie with a later expiry does not verify
 * and cannot be made to.
 */
export async function verifyAdminPrincipal(
  token: string | null | undefined,
  now: number = Date.now(),
): Promise<AdminPrincipal | null> {
  const secret = sessionSecret()
  if (!secret || !token) return null

  if (token.startsWith('v2.')) {
    const parts = token.split('.')
    if (parts.length !== 3) return null
    const [, body, signature] = parts
    const expected = await hmacBase64url(secret, `v2.${body}`)
    if (!equalInConstantTime(signature, expected)) return null

    let payload: TokenPayload
    try {
      payload = JSON.parse(base64urlToText(body)) as TokenPayload
    } catch {
      return null
    }
    if (payload?.v !== 2) return null
    if (!Number.isFinite(payload.exp) || payload.exp <= now) return null
    return payloadToPrincipal(payload)
  }

  // Legacy cookie: signed directly with the environment password and carrying only an
  // expiry. It can only ever mean the owner.
  const password = adminPassword()
  if (!password) return null
  const separator = token.lastIndexOf('.')
  if (separator <= 0) return null
  const expiresAt = Number(token.slice(0, separator))
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return null
  const expected = await hmacBase64url(password, String(expiresAt))
  if (!equalInConstantTime(token.slice(separator + 1), expected)) return null
  return { ...OWNER_PRINCIPAL }
}

/** Whether a cookie value verifies — the boolean form the existing pages use. */
export async function verifyAdminToken(
  token: string | null | undefined,
  now: number = Date.now(),
): Promise<boolean> {
  return (await verifyAdminPrincipal(token, now)) !== null
}

/**
 * Whether a submitted password is the administrator's.
 *
 * Both sides are hashed before they are compared so the comparison is between two
 * fixed-length values: a plain string comparison would answer measurably faster on a
 * guess that shares a longer prefix with the real password.
 */
export async function passwordMatches(candidate: string): Promise<boolean> {
  const password = adminPassword()
  if (!password) return false

  const [expected, given] = await Promise.all([
    sha256Base64url(password),
    sha256Base64url(candidate),
  ])
  return equalInConstantTime(expected, given)
}

/** The cookie's options. `secure` follows the site, so this also works on localhost. */
export function adminCookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge,
  }
}
