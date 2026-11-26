/**
 * The privacy boundary for telemetry text.
 *
 * The endpoint is public and stores whatever it accepts for thirty days, so a
 * stack trace or a message must not become a place where credentials survive.
 * This is deliberately a small, best-effort scrubber for the shapes that show up
 * in browser and server failures — not a general-purpose DLP system. The server
 * runs it again on every field, including fields the client already cleaned, so
 * a direct POST cannot skip it.
 *
 * Dynamic route segments are masked as well as secrets. A username in
 * `/profile/<name>` or a room id in `/game/<source>/<id>` identifies a person or
 * a session just as effectively as an email, and neither is needed to group the
 * failure.
 */

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
const UUID_GLOBAL_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi
const HEADER_RE =
  /\b((?:proxy-)?authorization|api[-_]?key|x-api-key|x-auth-token|x-csrf-token|x-xsrf-token|(?:set-)?cookie)\b["']?\s*:[^\n]*/gi
const URL_CREDENTIALS_RE = /(\b[a-z][a-z0-9+.-]*:\/\/)[^/\s@]+@/gi
const URL_QUERY_RE = /((?:https?|wss?):\/\/[^\s?#]+)\?[^\s#]*/gi
const URL_FRAGMENT_RE = /((?:https?|wss?):\/\/[^\s#]+)#\S*/gi
const PATH_ID_RE =
  /\/([0-9a-f]{8,}|(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{6,})(?=\/|[\s?#"'\]\)},;:!.]|$)/gi
const PROFILE_PATH_RE = /\/profile\/[^/\s?#"'\[\]]+/gi
const NEWS_PATH_RE = /\/news\/[^/\s?#"'\[\]]+/gi
const GAME_PATH_RE = /\/game\/[^/\s?#"'\[\]]+\/[^/\s?#"'\[\]]+/gi
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?![A-Za-z0-9_-])/g
const KEY_RE =
  /\b(?:sk|pk|rk|ghp|gho|ghu|ghs|ghr|glpat|shpat|github_pat|npm|pypi|sb|xox[baprs])[-_][A-Za-z0-9_-]{10,}(?![A-Za-z0-9_-])/gi
const CLOUD_KEY_RE =
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\bAIza[0-9A-Za-z_-]{35}(?![A-Za-z0-9_-])/g
const ASSIGN_RE =
  /(\b(?:password|passwd|secret|client_secret|private_key|access_key|secret_key|token|access_token|refresh_token|api[_-]?key|apikey|authorization|cookie|session|session_id|sessionid|csrf|xsrf|auth|key|signature|user|user_id|userid|username|account_id|accountid|player_id|playerid|room_id|roomid|email|phone|mobile)\b\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi
const LONG_HEX_RE = /\b[0-9a-f]{32,}\b/gi
const LONG_TOKEN_RE = /\b[A-Za-z0-9+/_-]{48,}={0,2}(?![A-Za-z0-9+/_=-])/g

const HEX_ID_RE = /^[0-9a-f]{8,}$/i
const NUMERIC_SEGMENT_RE = /^\d+$/
const DIGIT_ID_RE = /^[A-Za-z0-9]{6,}$/

export function redactText(value: string | null | undefined): string | null {
  if (value == null) return null
  return String(value)
    .replace(UUID_GLOBAL_RE, '<uuid>')
    .replace(HEADER_RE, '$1: <redacted>')
    .replace(URL_QUERY_RE, '$1?<redacted>')
    .replace(URL_FRAGMENT_RE, '$1#<redacted>')
    .replace(URL_CREDENTIALS_RE, '$1<credentials>@')
    .replace(BEARER_RE, 'Bearer <redacted>')
    .replace(JWT_RE, '<token>')
    .replace(KEY_RE, '<key>')
    .replace(CLOUD_KEY_RE, '<key>')
    .replace(ASSIGN_RE, '$1<redacted>')
    .replace(PROFILE_PATH_RE, '/profile/[user]')
    .replace(NEWS_PATH_RE, '/news/[slug]')
    .replace(GAME_PATH_RE, '/game/[source]/[id]')
    .replace(PATH_ID_RE, '/[id]')
    .replace(LONG_HEX_RE, '<hex>')
    .replace(LONG_TOKEN_RE, '<token>')
    .replace(EMAIL_RE, '<email>')
}

export function redactPath(path: string): string {
  return path
    .split('/')
    .map((segment) => {
      if (!segment) return segment
      if (UUID_RE.test(segment)) return '[uuid]'
      if (NUMERIC_SEGMENT_RE.test(segment)) return '[n]'
      if (HEX_ID_RE.test(segment)) return '[id]'
      if (DIGIT_ID_RE.test(segment) && /\d/.test(segment)) return '[id]'
      return segment
    })
    .join('/')
}

export function redactRoute(route: string | null | undefined): string | null {
  if (!route) return null
  const path = String(route)
    .split(/[?#]/)[0]
    .replace(PROFILE_PATH_RE, '/profile/[user]')
    .replace(NEWS_PATH_RE, '/news/[slug]')
    .replace(GAME_PATH_RE, '/game/[source]/[id]')
  return redactPath(path).slice(0, 200)
}

export function redactDetailValue(key: string, value: string): string | null {
  if (/^(?:https?|wss?):\/\//i.test(value)) return redactText(value)
  return /endpoint|path/i.test(key) ? redactRoute(value) : redactText(value)
}
