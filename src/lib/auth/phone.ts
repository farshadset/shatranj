/**
 * Iranian mobile numbers, normalized to one stored form.
 *
 * The same number arrives as `0912…`, `+98912…`, `00989…`, `98912…` or with
 * Persian digits, and every one of them must match the row that was stored the
 * first time. Stored form is E.164 (`+98912…`): it has no local-dialing
 * ambiguity and is what an SMS gateway expects.
 */

const IRAN_COUNTRY_CODE = '98'
const MOBILE_NATIONAL = /^9\d{9}$/
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹'
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩'

function toLatinDigits(input: string): string {
  let out = ''
  for (const char of input) {
    const persian = PERSIAN_DIGITS.indexOf(char)
    if (persian >= 0) {
      out += String(persian)
      continue
    }
    const arabic = ARABIC_DIGITS.indexOf(char)
    out += arabic >= 0 ? String(arabic) : char
  }
  return out
}

/** `+98912…` for any spelling of a valid Iranian mobile, otherwise null. */
export function normalizeIranianPhone(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const digits = toLatinDigits(input).replace(/[^\d]/g, '')
  if (!digits) return null

  let national = digits
  if (national.startsWith('00' + IRAN_COUNTRY_CODE)) {
    national = national.slice(2 + IRAN_COUNTRY_CODE.length)
  } else if (national.startsWith(IRAN_COUNTRY_CODE) && national.length === 12) {
    national = national.slice(IRAN_COUNTRY_CODE.length)
  }
  if (national.startsWith('0')) national = national.slice(1)
  if (!MOBILE_NATIONAL.test(national)) return null
  return `+${IRAN_COUNTRY_CODE}${national}`
}

/** `0912***6789` for display and logs; never the full number. */
export function maskPhone(phone: string): string {
  if (!phone.startsWith(`+${IRAN_COUNTRY_CODE}`)) return '***'
  const local = `0${phone.slice(1 + IRAN_COUNTRY_CODE.length)}`
  if (local.length < 8) return '***'
  return `${local.slice(0, 4)}***${local.slice(-4)}`
}
