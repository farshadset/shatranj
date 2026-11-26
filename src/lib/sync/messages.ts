/**
 * The one failure the reader can fix from the sync screen.
 *
 * It is stored on the link as its message, so this constant is both what the server writes
 * and what the card matches on to offer the reconnect button. Keep it in a module with no
 * server imports: the sync page is a client component.
 */
export const LICHESS_RECONNECT_MESSAGE =
  'حساب lichess با این نام پیدا نشد. اتصال را دوباره برقرار کنید.'

/**
 * Whether a stored failure is one a fresh authorisation can clear.
 *
 * Rows written before the public fallback still carry the token-expired sentence, and
 * both that sentence and the name-not-found one end with the same request to reconnect.
 * Matching on that request rather than on one exact string keeps the button beside a
 * message the reader is already being told to act on.
 */
export function isLichessReconnectError(message: string | null): boolean {
  return message !== null && message.includes('اتصال را دوباره برقرار کنید')
}
