/**
 * A signal the data forced a correction on.
 *
 * Account age was proposed as a fourth signal, and the idea is sound in general:
 * a brand new account with an impossible win rate is worth noticing. On this
 * deployment it has no discriminating power at all.
 *
 * Every account here is new. The profiles table held 449 rows whose mean age was
 * one day, with the overwhelming majority under seven days, because the site is
 * new and has no returning players. An absolute threshold like "younger than seven
 * days is suspicious" would therefore be true for nearly every player, including
 * every honest one, and would contribute a fixed amount to everyone's score rather
 * than distinguishing anyone.
 *
 * So the signal is relative instead: it compares this account against the age
 * distribution of the rest of the site, and stays quiet unless this account is a
 * genuine outlier. Once the site has a normal population of returning players, the
 * same code will start firing, and until then it correctly does nothing.
 */

export interface AccountAgeSignal {
  /** Days since the account was created. */
  ageDays: number | null
  /** How old the typical account on this site is, in days. */
  medianAgeDays: number | null
  /**
   * True when this account is far younger than the typical one.
   *
   * Null when it cannot be judged, which is the case for guests: an anonymous
   * browser session has no creation date, so there is nothing to compare and the
   * signal stays silent rather than guessing.
   */
  anomalouslyNew: boolean | null
}

/**
 * Median rather than mean, because the distribution is heavily skewed by a handful
 * of very old accounts and a mean would be pulled up by them until the site has
 * enough history for that to stop being true.
 */
export function medianAgeDays(ages: number[]): number | null {
  if (ages.length === 0) return null
  const sorted = ages.slice().sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle]
}

/**
 * Reads whether an account is an outlier in age.
 *
 * The bar is deliberately generous. A young account is only notable when it is
 * young *and* unusual for this site, so the threshold is a multiple of the typical
 * age rather than a fixed number of days. On a site whose accounts are all a day
 * old, nothing qualifies, which is the intended outcome.
 */
export function evaluateAccountAge(
  ageDays: number | null,
  siteMedianAgeDays: number | null
): AccountAgeSignal {
  if (ageDays === null) {
    return { ageDays: null, medianAgeDays: siteMedianAgeDays, anomalouslyNew: null }
  }
  if (siteMedianAgeDays === null) {
    // No population to compare against, so no opinion.
    return { ageDays, medianAgeDays: null, anomalouslyNew: null }
  }

  // The floor stops a site median of near zero from making every account look
  // infinitely old by comparison, which would silence the signal permanently.
  const reference = Math.max(1, siteMedianAgeDays)
  const anomalouslyNew = ageDays < reference / 4

  return { ageDays, medianAgeDays: siteMedianAgeDays, anomalouslyNew }
}