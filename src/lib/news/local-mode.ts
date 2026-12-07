/**
 * Whether this server may fetch, translate or store news itself.
 *
 * `NEWS_LOCAL_ONLY=1` is set on the hosted site. The feeds, the translator and the
 * DeepSeek browser belong to the administrator's laptop — the machine with the VPN and
 * the logged-in session — so the server's job is to read what the laptop wrote to the
 * database and show it, not to do the collecting. Refusing here rather than quietly
 * doing the work twice keeps one archive with one author: a scrape from Arvan and a
 * scrape from the laptop would each add their own rows for the same stories, and the
 * server's would be the ones with no body beside them.
 */
export function newsIsLocalOnly(): boolean {
  return process.env.NEWS_LOCAL_ONLY?.trim() === '1'
}
