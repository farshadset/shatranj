/**
 * Where to send someone after they sign in.
 *
 * The `next` on this site is attacker-controlled — it is a query parameter, so anything
 * can be in it — and it ends up as the destination of a browser navigation. That makes it
 * an open redirect unless it is checked, and an open redirect on a sign-in page is worth
 * more than usual: the link comes from us, the password is typed into a form that follows
 * it, and "sign in to read the news" is exactly the message a victim would believe.
 *
 * The awkward part of the check is that a single leading slash is not enough. `/` is a
 * path and `//host` is a protocol-relative URL that goes somewhere else entirely, in every
 * browser and every framework; `/\host` is the same thing with the slash escaped, and is
 * normalised to `//host` by plenty of things downstream. Both start with `/`.
 */

/**
 * Returns `candidate` when it is a path on this site, and `/admin` otherwise.
 *
 * The fallback rather than no destination: a bad `next` should send the administrator to
 * the thing they were trying to reach, not to a bare sign-in page that looks broken.
 */
export function safeNextPath(candidate: unknown, fallback = '/admin'): string {
  if (typeof candidate !== 'string') return fallback

  const path = candidate.trim()
  if (!path.startsWith('/')) return fallback
  // `//host` and `/\host` both leave the site once a browser reads them.
  if (path.startsWith('//') || path.startsWith('/\\')) return fallback

  return path
}