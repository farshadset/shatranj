/**
 * Bumped when the review's own shape or the way it is built changes.
 *
 * The stored version is compared on read, so a review produced by older code stops
 * being served the moment this changes rather than lingering beside a row the current
 * code would not produce.
 * Depth is stored separately for the same reason: it is a number that gets tuned, and a
 * change to it should not leave old rows describing what the engine used to say.
 *
 * It lives in its own module because the browser keeps a review too, in local storage
 * rather than in `game_reviews`, and both stores have to invalidate on the same signal.
 * A server-only import would have put the Supabase client in the browser bundle to
 * reach one string.
 */
export const REVIEW_VERSION = 'review-v7'
