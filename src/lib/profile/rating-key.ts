/**
 * The account's permanent Elo key, read from the profile that owns it.
 *
 * Null means "seat this game under the browser's guest id", which is the right
 * answer for a guest and an unrecoverable one for a signed-in player: nothing on
 * the seat afterwards says which of the two it was meant to be, and the result of
 * the game is written to a guest row the profile will never read. So the read is
 * retried once and answers loudly — a network blip and an account with no key
 * have to be distinguishable in the console, because both used to look like
 * silence.
 */
export async function fetchRatingKey(username: string): Promise<string | null> {
  const name = username.trim();
  if (!name) return null;

  let failure: unknown = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(
        `/api/profile/rating?username=${encodeURIComponent(name)}`,
      );
      if (!response.ok) {
        failure = `HTTP ${response.status}`;
      } else {
        const payload = (await response.json()) as { ratingKey?: unknown };
        const key =
          typeof payload.ratingKey === "string" ? payload.ratingKey.trim() : "";
        if (key) return key;
        // No key is a settled answer rather than a late one: the profile exists
        // and has none to give, so a retry would only delay the game start.
        console.warn(
          "[ratings] profile has no rating key, this game will be seated as a guest:",
          name,
        );
        return null;
      }
    } catch (cause) {
      failure = cause;
    }
    if (attempt === 0) {
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }

  console.warn(
    "[ratings] rating key lookup failed, this game will be seated as a guest:",
    name,
    failure,
  );
  return null;
}
