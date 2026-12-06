/**
 * Turning English headlines into Persian.
 *
 * Google Translate's public web endpoint is used rather than a paid API: the page needs a
 * translation of a few dozen headlines every ten minutes, which is not the shape of work
 * an API key is issued for, and the site would otherwise carry a bill for something a
 * browser can do on its own.
 *
 * Two things make that choice survivable:
 *
 *   - Everything goes through the server. The endpoint has no official terms for automated
 *     use, so it is kept behind one narrow function with a timeout, a retry and a cache,
 *     rather than being called from the browser on every render.
 *   - A failed translation is not a failed page. Every call here falls back to the English
 *     text, so the worst outcome of the translator being unavailable or rate-limited is
 *     that the reader sees an English headline inside an otherwise Persian page.
 */

/** The target language every article is translated into. */
const TARGET_LANGUAGE = "fa";

/**
 * What joins several headlines into one request, and what they are split apart by.
 *
 * Batching matters more than it looks: one request per headline means forty requests per
 * refresh, which is both slow and the fastest way to get this endpoint to stop answering.
 *
 * The separator is a visible symbol rather than a private-use codepoint or a newline.
 * A newline is dropped as whitespace somewhere in the pipeline and the headlines merge into
 * one; a private-use codepoint survives the round trip on its own but disappears when it is
 * the only character between two newlines. This one is a character that means nothing, is
 * left alone, and is visible enough to survive being surrounded by whitespace.
 */
const BATCH_SEPARATOR = "\n␟\n";

/** Per-request timeout. A feed refresh is not worth holding a visitor's page open for. */
const REQUEST_TIMEOUT_MS = 8000;

/**
 * The longest one call to translateToPersian may spend on the network.
 *
 * The endpoint rate-limits, and a rate limit expressed as "try again" turns into an open
 * request unless something eventually stops waiting. This is what stops it: past this the
 * untranslated originals are returned and the page renders English inside its Persian frame,
 * which is a worse translation than none but a page the reader can actually read.
 */
const TRANSLATION_BUDGET_MS = 12000;

/**
 * How long to stay off the endpoint after it answers 429.
 *
 * A rate limit is not per-request, it is a statement about the last few minutes. Continuing
 * to call through it spends the entire budget on requests that are certain to be refused, and
 * the refusals are what keep the cooldown alive — the caller would never stop. One refusal
 * pauses the rest for a while instead.
 */
const RATE_LIMIT_COOLDOWN_MS = 60000;

/** Set while the endpoint is refusing us; 0 when it is not. */
let rateLimitedUntil = 0;

/** How long a translation stays good for. Headlines do not change once published. */
const TRANSLATION_TTL_MS = 6 * 60 * 60 * 1000;

/** Attempts per string before the English original is kept. */
const MAX_ATTEMPTS = 3;

/** How long to wait before retrying a rate-limited request. */
const RETRY_BACKOFF_MS = 1200;

/** The pause between requests. Long enough not to trip the limit, short enough to be quiet. */
const RATE_LIMIT_GAP_MS = 350;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Translations already paid for.
 *
 * Keyed by the English text, because that is what identifies the work: the same headline
 * appears in several feeds, and translating it once per feed would be paying several times
 * for one answer. Also bounded, because a cache that only ever grows is a leak with a
 * longer fuse.
 */
const translationCache = new Map<
  string,
  { persian: string; expiresAt: number }
>();

const MAX_CACHE_ENTRIES = 2000;

/**
 * The response shape, narrowed to the one field used.
 *
 * The endpoint answers with `[[[translation, original, ...], ...], null, "en", ...]`: an
 * outer array whose first element is a list of sentence fragments, because a single
 * headline comes back split across several. The fragments have to be concatenated back
 * together, and anything that is not the expected shape comes back untranslated rather
 * than as a crash.
 */
type GoogleTranslateResponse = unknown;

/**
 * Folds the translated fragments of one response into a single string.
 *
 * An empty result means the response was not the shape described above, which the caller
 * reads as "not translated" — the same thing it does for a network failure. Both end in
 * the English original, so the two are deliberately indistinguishable here.
 */
function joinFragments(payload: GoogleTranslateResponse): string {
  if (!Array.isArray(payload)) return "";

  const fragments: unknown[] | undefined = Array.isArray(payload[0])
    ? payload[0]
    : undefined;
  if (!fragments) return "";

  const translated: string[] = [];
  for (const fragment of fragments) {
    if (!Array.isArray(fragment)) continue;
    const text = fragment[0];
    if (typeof text === "string") translated.push(text);
  }

  return translated.join("");
}

/** The cache answer for one string, or null when it is not there or has gone stale. */
function readCache(text: string): string | null {
  const cached = translationCache.get(text);
  if (!cached) return null;
  if (cached.expiresAt <= Date.now()) {
    translationCache.delete(text);
    return null;
  }
  return cached.persian;
}

function writeCache(text: string, persian: string): void {
  // Evict in insertion order, which is the order the map iterates in and therefore the
  // order things were added. The oldest entries are the ones least likely to be reused.
  if (translationCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = translationCache.keys().next();
    if (!oldest.done) translationCache.delete(oldest.value);
  }
  translationCache.set(text, {
    persian,
    expiresAt: Date.now() + TRANSLATION_TTL_MS,
  });
}

/** One attempt's outcome, including why it failed, so the caller can decide what to do next. */
interface TranslationAttempt {
  text: string | null;
  /** Whether the endpoint refused for rate-limiting rather than failing outright. */
  rateLimited: boolean;
}

/**
 * One request, retried once when the endpoint is rate limiting.
 *
 * A 429 here is not a hard failure: it is the endpoint asking for less traffic, and the
 * request that was refused has not been lost, only delayed. One retry after a pause is
 * enough to carry a refresh through it, and anything still refused falls back to English.
 */
async function requestTranslation(
  text: string,
  attempt = 0,
  ignoreCooldown = false,
): Promise<TranslationAttempt> {
  // A refusal buys a cooldown, and a cooldown is honoured before anything is sent. Without
  // this the retry below would spend the whole budget on requests that are certain to be
  // refused, and each refusal would extend the cooldown it is waiting out.
  if (!ignoreCooldown && Date.now() < rateLimitedUntil) {
    return { text: null, rateLimited: true };
  }

  const url =
    "https://translate.googleapis.com/translate_a/single" +
    `?client=gtx&sl=auto&tl=${TARGET_LANGUAGE}&dt=t` +
    `&q=${encodeURIComponent(text)}`;

  try {
    const response = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; chillichess-news/1.0)",
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: "no-store",
    });

    if (response.status === 429) {
      rateLimitedUntil = Date.now() + RATE_LIMIT_COOLDOWN_MS;
      if (attempt < MAX_ATTEMPTS - 1) {
        await sleep(RETRY_BACKOFF_MS * (attempt + 1));
        return requestTranslation(text, attempt + 1, ignoreCooldown);
      }
      return { text: null, rateLimited: true };
    }
    if (!response.ok) {
      console.warn("[news] translate responded", response.status);
      return { text: null, rateLimited: false };
    }

    const translated = joinFragments(
      (await response.json()) as GoogleTranslateResponse,
    );
    if (!translated.trim()) {
      console.warn(
        "[news] translate returned an unreadable shape; keeping the English original",
      );
    }
    return { text: translated.trim() || null, rateLimited: false };
  } catch (cause) {
    console.warn("[news] translate request failed", cause);
    return { text: null, rateLimited: false };
  }
}

/**
 * Translates one batch, and falls back to per-string requests when the batch comes back
 * with a different number of pieces than went in.
 *
 * The separator makes this rare, but it is not impossible — a headline can contain a symbol
 * the translator decides to collapse. Guessing which piece belongs to which headline would
 * produce a page that looks right and reads as nonsense, so when the count does not match,
 * the batch is discarded and the strings are translated one at a time instead.
 */
async function translateBatch(strings: string[]): Promise<string[]> {
  if (strings.length === 0) return [];

  if (strings.length > 1) {
    const attempt = await requestTranslation(strings.join(BATCH_SEPARATOR));
    if (attempt.text) {
      const pieces = attempt.text
        .split(BATCH_SEPARATOR)
        .map((piece) => piece.trim());
      if (pieces.length === strings.length) {
        return strings.map((original, index) => pieces[index] || original);
      }
      console.warn(
        `[news] batch split into ${pieces.length} pieces for ${strings.length} strings; retrying one by one`,
      );
    }

    // A rate limit is not fixed by asking more often — it is the endpoint saying this shape
    // of traffic is too much right now. Retrying a refused batch one string at a time sends
    // ten requests to get back ten refusals, which is the one thing guaranteed to keep the
    // limit in place, and it is what turned a refused page into an endless spinner. The
    // originals go back instead; the next open tries again once the cooldown has passed.
    if (attempt.rateLimited) {
      console.warn(
        "[news] translate is rate-limited; keeping the English original for this batch",
      );
      return strings;
    }
  }

  // One at a time, and not all at once. Asking for a dozen translations in parallel is
  // exactly the shape of traffic this endpoint answers with a 429, so they go one after
  // another with a short gap between them.
  const results: string[] = [];
  for (const string of strings) {
    const attempt = await requestTranslation(string);
    results.push(attempt.text ?? string);
    if (attempt.rateLimited)
      return [...results, ...strings.slice(results.length)];
    await sleep(RATE_LIMIT_GAP_MS);
  }
  return results;
}

/**
 * Translates a list of strings to Persian.
 *
 * Always returns one output per input, in the input order. An input the translator could
 * not handle comes back unchanged, which is the whole reason every layer above this one can
 * treat the result as complete.
 */
/**
 * Whether the endpoint is currently known to be refusing this process.
 *
 * The batch above uses this to tell "the translator is rate-limiting, wait" apart from
 * "this one headline has no Persian translation", which look identical in the output: both
 * come back as the English original. Without it, a single untranslatable memorial notice
 * reads as a rate limit and the walk waits on it forever.
 */
function isTranslationRateLimited(): boolean {
  return Date.now() < rateLimitedUntil;
}

function containsPersian(text: string): boolean {
  return /[\u0600-\u06ff]/.test(text);
}

/**
 * Ask the endpoint whether it is refusing this process, using a sentence it cannot
 * plausibly leave in English.
 *
 * A batch of product names and match titles can come back entirely unchanged without any
 * rate limit at all — Google treats "ChessBase '27" and "Sinquefield Cup Tiebreaks - Live!"
 * as already translated. The caller used to read that as a refusal and wait forever. If
 * the cooldown is not active, one cheap probe separates "nothing here has a Persian form"
 * from "the endpoint is refusing everything".
 */
export async function translationEndpointIsRefusing(): Promise<boolean> {
  let probe = await requestTranslation("hello", 0, true);
  // A 429 on a long batch can be about that query, not the process. One short second look
  // keeps a product name from buying a full cooldown; a genuine refusal survives it.
  if (probe.rateLimited) {
    await sleep(2000);
    probe = await requestTranslation("hello", 0, true);
  }
  if (probe.rateLimited) return true;
  return !probe.text || !containsPersian(probe.text);
}

export async function translateToPersian(strings: string[]): Promise<string[]> {
  const results = new Array<string>(strings.length);
  const deadline = Date.now() + TRANSLATION_BUDGET_MS;

  // Anything already translated is answered from the cache and never sent anywhere.
  const pending: Array<{ index: number; text: string }> = [];
  strings.forEach((text, index) => {
    const cached = readCache(text);
    if (cached !== null) {
      results[index] = cached;
      return;
    }
    pending.push({ index, text });
  });

  if (pending.length === 0) return results;

  // Batched so a refresh is a handful of requests rather than eighty, with a gap between
  // them: past that the endpoint starts answering 429 and every headline falls back to
  // English, which looks like a bug in the page rather than a limit being hit.
  const BATCH_SIZE = 10;
  for (let start = 0; start < pending.length; start += BATCH_SIZE) {
    // Out of time, or the endpoint is refusing us. Whatever is left keeps its original: the
    // caller's promise is one output per input in order, and returning early is how that is
    // kept when the work cannot be finished.
    if (Date.now() >= deadline || Date.now() < rateLimitedUntil) {
      pending.slice(start).forEach((entry) => {
        results[entry.index] = entry.text;
      });
      break;
    }

    const slice = pending.slice(start, start + BATCH_SIZE);
    const translated = await translateBatch(slice.map((entry) => entry.text));
    slice.forEach((entry, offset) => {
      const persian = translated[offset] ?? entry.text;
      if (persian !== entry.text) writeCache(entry.text, persian);
      results[entry.index] = persian;
    });
    if (start + BATCH_SIZE < pending.length) await sleep(RATE_LIMIT_GAP_MS);
  }

  // A headline with a colon sometimes comes back wholly English while its two halves each
  // translate: "In Memoriam: Vereslav Eingorn (1956-2026)" does, and the archive would
  // otherwise lose every notice written in that shape. Only failed strings pay for this
  // second pass, and only their parts are sent.
  for (let index = 0; index < strings.length; index += 1) {
    const original = strings[index];
    if (results[index] !== original || !/[:：]/.test(original)) continue;
    if (Date.now() >= deadline || Date.now() < rateLimitedUntil) break;

    const parts = original.split(/([:：])/);
    const words = parts.filter(
      (part) => !/^[:：]$/.test(part) && part.trim().length > 0,
    );
    if (words.length < 2) continue;

    const translated = await translateBatch(words);
    if (isTranslationRateLimited()) break;
    if (
      translated.some(
        (part) => !containsPersian(part) && /[A-Za-z]/.test(part),
      )
    ) {
      continue;
    }

    let word = 0;
    const joined = parts
      .map((part) =>
        /^[:：]$/.test(part) ? `${part} ` : (translated[word++] ?? part),
      )
      .join("");
    if (containsPersian(joined)) {
      results[index] = joined;
      writeCache(original, joined);
    }
    await sleep(RATE_LIMIT_GAP_MS);
  }

  return results;
}
