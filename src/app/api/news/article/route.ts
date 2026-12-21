import { jsonResponse } from '@/lib/chess/http'
import { getNewsStore } from '@/lib/news/store-provider'
import { readArticleBody, writeArticleBody, type StoredArticleBody } from '@/lib/news/body-store'
import { slugFor } from '@/lib/news/slug'
import { scrapeArticle } from '@/lib/news/article-scraper'
import { translateToPersian } from '@/lib/news/translator'
import { isAllowedImageUrl } from '@/lib/news/image-allowlist'
import { invalidateNewsFeed } from '@/lib/news/aggregator'
import { newsIsLocalOnly } from '@/lib/news/local-mode'
import { ADMIN_COOKIE, verifyAdminToken } from '@/lib/admin/session'
import { cookies } from 'next/headers'

/**
 * One article in full, scraped and translated.
 *
 * The scraper runs at most once per article: the result is written to the body store and
 * read back from there on every later visit. That is worth the extra step, because scraping
 * means fetching a publisher's page and translating it means an outbound request to a
 * service that rate-limits — neither of which should happen again just because someone
 * reloaded, or opened the same link from two places.
 *
 * `export const dynamic` is forced because the whole point is that this reads and writes
 * per-article state: a cached copy would be a copy of somebody else's article.
 */
export const dynamic = 'force-dynamic'

/** Read the stored body, or scrape and store one. */
async function loadBody(key: string, sourceId: string, cardImageUrl: string | null) {
  const existing = await readArticleBody(key)
  if (existing) return { body: existing, wasCached: true }

  // The hosted server does not scrape: the story's body is written to the shared
  // database by the laptop's bridge, and a page that fetched the publisher itself
  // would be doing the collecting work in the place it was deliberately moved from.
  // The caller renders the "body unavailable" state, which still has the headline,
  // the source and a link out.
  if (newsIsLocalOnly()) {
    throw new Error('the article body has not been sent from the laptop yet')
  }

  const scraped = await scrapeArticle(key, sourceId)
  const body: StoredArticleBody = {
    scrapedAt: new Date().toISOString(),
    title: scraped.title,
    heroImage: scraped.heroImage,
    blocks: scraped.blocks,
    byline: scraped.byline,
    publishedAt: scraped.publishedAt,
  }
  // The scrape succeeded; a cache that cannot be written is not a reason to tell the
  // reader the article is unavailable. On a read-only filesystem this used to discard
  // the body that had just been fetched and render the "could not read" state.
  try {
    await writeArticleBody(key, body)
  } catch (error) {
    console.warn('[news] could not cache article body', key, error)
  }
  await rememberCardImage(key, cardImageUrl, body.heroImage)
  return { body, wasCached: false }
}

/**
 * Gives the article's card the picture this page has just found.
 *
 * The card's picture and this page's picture are one photograph stored twice, and nothing
 * used to carry it across: an article read for the first time had its picture written here
 * and nowhere else, so its card stayed bare in the list until a separate backfill happened
 * to open the same page again. A reader who opened a story and then went back saw the
 * photograph disappear.
 *
 * Only for articles whose card has none, and only after the body is safely on disk: the
 * reader must not wait on a write that is a nicety, and an article that already has a
 * picture is left exactly as it was.
 */
async function rememberCardImage(
  key: string,
  cardImageUrl: string | null,
  heroImage: string | null,
): Promise<void> {
  if (cardImageUrl || !heroImage || !isAllowedImageUrl(heroImage)) return

  try {
    await getNewsStore().fillMissingImages([{ key, imageUrl: heroImage }])
    // The list in memory was built before this picture existed, so it is dropped: the
    // reader who has just read this story is the one going back to that list.
    invalidateNewsFeed()
  } catch (error) {
    // The card falls back to the picture next time a feed is built, which reads it from
    // the body this scrape has already stored.
    console.warn('[news] could not give this article\'s card its picture', key, error)
  }
}

/** Whether any of these strings came back as Persian rather than as the English original. */
function containsPersian(strings: string[]): boolean {
  return strings.some((value) => /[؀-ۿ]/.test(value));
}

/**
 * Translates a body, keeping the block structure.
 *
 * The headline goes in with everything else rather than being translated on its own, for
 * two reasons: a reader should not be handed an English title above a Persian article, and
 * batching it here means the translator has already produced this exact string when the
 * feed was built — so it is usually answered from the cache and costs nothing.
 *
 * Translated in one pass rather than per block for the same reason the feed does it: an
 * article is a handful of requests, and the translator sees the whole piece at once, which
 * is why "he" in the fourth paragraph still refers to the person named in the first.
 */
async function translateBody(body: StoredArticleBody) {
  const strings: string[] = [body.title]
  const positions: Array<{ block: number; field: 'text' | 'caption' }> = []

  body.blocks.forEach((block, blockIndex) => {
    if (block.type === 'image') {
      if (block.caption) {
        strings.push(block.caption)
        positions.push({ block: blockIndex, field: 'caption' })
      }
      return
    }
    strings.push(block.text)
    positions.push({ block: blockIndex, field: 'text' })
  })

  const translated = await translateToPersian(strings)

  const blocks = body.blocks.map((block) => ({ ...block }))

  positions.forEach((position, index) => {
    const persian = translated[index + 1]
    if (!persian) return
    const block = blocks[position.block]
    if (position.field === 'caption') {
      if (block.type === 'image') block.caption = persian
    } else if (block.type !== 'image') {
      block.text = persian
    }
  })

  return { ...body, titleOriginal: body.title, title: translated[0] || body.title, blocks }
}

/**
 * Articles whose translation is already in flight, so one is not started twice.
 *
 * The feed links to the same story from several places and a reader who clicks twice makes
 * two requests. Without this, each would begin its own translation of the same body.
 */
const translating = new Set<string>()

/**
 * Translates an article and keeps the result, without the reader waiting for it.
 *
 * This is the fix for a page that would not open. The reader's request is answered from the
 * body that is already on disk, in the language it is already in; the Persian is produced
 * afterwards and stored, so the next visit to that link — which is the common case, since
 * nobody reads the same story twice in a session — finds it waiting.
 *
 * Doing it this way round means the slowest thing on the page is no longer a third-party
 * service that rate-limits. A translation that fails leaves the original in place and the
 * story stays open, which is the same outcome as before but reached in milliseconds rather
 * than never.
 */
function translateInBackground(key: string, body: StoredArticleBody): void {
  // Translating is collecting work: on the hosted site the laptop has already done it
  // and stored the result, so an untranslated body here is one the laptop has not sent
  // yet, not an invitation to ask the translator from this machine.
  if (newsIsLocalOnly()) return
  if (translating.has(key)) return
  translating.add(key)

  const finished = translateBody(body)
    .then(async (translated) => {
      // Only when it is actually Persian: a translator that was rate-limited or unreachable
      // falls back to English, and storing that would bake a failure into the file and
      // never retry it.
      const translatedText = translated.blocks
        .filter((block) => block.type !== 'image')
        .map((block) => block.text)
      if (!containsPersian(translatedText)) return

      await writeArticleBody(key, {
        ...body,
        titleFa: translated.title,
        blocksFa: translated.blocks,
        translatedAt: new Date().toISOString(),
      })
    })
    .catch((error) => {
      // The reader already has the article; a translation that did not survive is not
      // something to interrupt them over.
      console.warn('[news] background translation failed', key, error)
    })
    .finally(() => {
      translating.delete(key)
    })

  // Not awaited on purpose. Held only so an unhandled rejection cannot escape, and so the
  // process does not exit out from under it in a long-running server.
  void finished
}

export async function GET(request: Request): Promise<Response> {
  const slug = new URL(request.url).searchParams.get('slug') ?? ''

  if (!slug) {
    return jsonResponse({ error: { code: 'MISSING_SLUG', message: 'slug is required.' } }, 400)
  }

  const store = getNewsStore()
  const articles = await store.listArticles(Number.MAX_SAFE_INTEGER)
  const article = articles.find((candidate) => slugFor(candidate.key) === slug)

  // A draft is not reachable by URL. The list is filtered so a reader never sees one, but
  // a link can be copied, guessed or found by a crawler, and a body that is fetched on
  // demand is a request to a publisher and a translation — an unpublished story should
  // cost nobody anything until somebody publishes it.
  //
  // The administrator is let through so the desk can be read before a story is published:
  // deciding whether a headline and its summary are what they want to show means seeing
  // what the card and the article actually look like, and publishing first to find out
  // would put an unreviewed story in front of readers.
  const jar = await cookies()
  const isAdmin = await verifyAdminToken(jar.get(ADMIN_COOKIE)?.value)
  if (!article?.approvedAt && !isAdmin) {
    return jsonResponse({ error: { code: 'ARTICLE_NOT_FOUND', message: 'This article is not in the feed.' } }, 404)
  }

  if (!article) {
    return jsonResponse({ error: { code: 'ARTICLE_NOT_FOUND', message: 'This article is not in the feed.' } }, 404)
  }

  // The original text is a separate request so a rewritten article opens immediately.
  // Fetching the publisher page here would put a twelve-second scrape in front of every
  // rewritten article, which is the one thing the rewrite was supposed to make cheap.
  const wantsOriginal = new URL(request.url).searchParams.get('original') === '1'
  if (wantsOriginal) {
    try {
      const { body } = await loadBody(article.key, article.sourceId, article.imageUrl)
      return jsonResponse(
        {
          title: body.title || article.titleOriginal,
          blocks: body.blocks,
          byline: body.byline,
          publishedAt: body.publishedAt ?? article.publishedAt,
          heroImage: body.heroImage,
          unavailable: body.blocks.length === 0,
        },
        200,
      )
    } catch (error) {
      console.warn('[news] original article body failed', article.key, error)
      return jsonResponse(
        {
          title: article.titleOriginal,
          blocks: [],
          byline: null,
          publishedAt: article.publishedAt,
          heroImage: null,
          unavailable: true,
        },
        200,
      )
    }
  }

  // A DeepSeek rewrite lives in the database because the rewrite itself runs on the
  // administrator's laptop. It wins over the scraped body: the whole point of the job is
  // that this is the text the reader should see, and the original may not even be on this
  // machine's disk. A missing table (an older deployment) is not a reason to fail the
  // article; it just means there is no rewrite yet.
  try {
    const rewrite = await store.readRewrite(article.key)
    if (rewrite && rewrite.blocks.length > 0) {
      // The original body is only read from the cache here. If it has never been
      // scraped, the reader still gets the count and the two rewritten versions, and
      // clicking the original asks for it with `?original=1`.
      const cachedOriginal = await readArticleBody(article.key)
      const originalTitle = cachedOriginal?.title || article.titleOriginal
      const originalBlocks = cachedOriginal?.blocks ?? []
      const previousBlocks = rewrite.previousBlocks ?? []
      const versions = [
        {
          id: 'original',
          title: originalTitle,
          blocks: originalBlocks,
          original: true,
          needsLoad: originalBlocks.length === 0,
        },
        ...(previousBlocks.length > 0
          ? [
              {
                id: 'previous',
                title: rewrite.previousTitle ?? originalTitle,
                blocks: previousBlocks,
                original: false,
              },
            ]
          : []),
        {
          id: 'current',
          title: rewrite.title,
          blocks: rewrite.blocks,
          original: false,
        },
      ]

      return jsonResponse(
        {
          slug,
          title: rewrite.title,
          titleOriginal: originalTitle,
          heroImage: rewrite.heroImage ?? article.imageUrl,
          blocks: rewrite.blocks,
          byline: rewrite.byline,
          publishedAt: rewrite.publishedAt ?? article.publishedAt,
          sourceId: article.sourceId,
          sourceName: article.sourceName,
          sourceLabel: article.sourceLabel,
          sourceAccent: article.sourceAccent,
          link: article.link,
          versions,
          wasCached: true,
          wasTranslatedEarlier: true,
          wasRewritten: true,
        },
        200,
      )
    }
  } catch (error) {
    console.warn('[news] could not read the rewritten body', article.key, error)
  }

try {
    const { body, wasCached } = await loadBody(article.key, article.sourceId, article.imageUrl)

    // A body that has already been translated is served straight from the store. This is
    // the whole point of keeping the Persian on disk: without it, every fresh process —
    // every restart, every deployment, every serverless cold start — would translate the
    // article again, and the translator is the part that rate-limits and runs out.
    //
    // The length is checked as well as the presence: an empty array is a truthy value, and
    // an article whose stored translation somehow lost its blocks would otherwise be served
    // as a blank page with no way to recover it.
    if (body.titleFa && body.blocksFa && body.blocksFa.length > 0) {
      return jsonResponse(
        {
          slug,
          title: body.titleFa,
          titleOriginal: body.title,
          heroImage: body.heroImage,
          blocks: body.blocksFa,
          byline: body.byline,
          publishedAt: body.publishedAt ?? article.publishedAt,
          sourceId: article.sourceId,
          sourceName: article.sourceName,
          sourceLabel: article.sourceLabel,
          sourceAccent: article.sourceAccent,
          link: article.link,
          versions: [
            {
              id: 'translated',
              title: body.titleFa,
              blocks: body.blocksFa,
              original: false,
            },
          ],
          wasCached,
          /** Whether the Persian shown was read from the store rather than made now. */
          wasTranslatedEarlier: true,
        },
        200
      )
    }

    // Not yet translated: the original is a readable article and it is already on disk, so
    // it is what gets sent back — immediately — and the Persian is made in the background
    // for the next visit. Awaiting the translation here is what made this link appear not to
    // open at all: the response waited on a rate-limited third party for longer than any
    // reader, or any timeout, will wait.
    translateInBackground(article.key, body)

    return jsonResponse(
      {
        slug,
        title: body.title,
        titleOriginal: body.title,
        heroImage: body.heroImage,
        blocks: body.blocks,
        byline: body.byline,
        // The feed's date first. Chess.com publishes no date in the page's metadata, and
        // the feed had one — preferring the page's would replace a known date with nothing.
        publishedAt: body.publishedAt ?? article.publishedAt,
        sourceId: article.sourceId,
        sourceName: article.sourceName,
        sourceLabel: article.sourceLabel,
        sourceAccent: article.sourceAccent,
        link: article.link,
        versions: [
          {
            id: 'original',
            title: body.title,
            blocks: body.blocks,
            original: true,
            unavailable: body.blocks.length === 0,
          },
        ],
        wasCached,
        wasTranslatedEarlier: false,
      },
      200
    )
  } catch (error) {
    // A publisher being unreachable is a normal thing and not an app failure. The page is
    // given what is known — the headline, the source, a link out — and says the body could
    // not be read, which is true and is more useful than an error page.
    console.warn('[news] article scrape failed', slug, error)
    return jsonResponse(
      {
        slug,
        title: article.title,
        titleOriginal: article.titleOriginal,
        heroImage: null,
        blocks: [],
        byline: null,
        publishedAt: article.publishedAt,
        sourceId: article.sourceId,
        sourceName: article.sourceName,
        sourceLabel: article.sourceLabel,
        sourceAccent: article.sourceAccent,
        link: article.link,
        versions: [
          {
            id: 'original',
            title: article.titleOriginal,
            blocks: [],
            original: true,
            unavailable: true,
          },
        ],
        wasCached: false,
        bodyUnavailable: true,
      },
      200
    )
  }
}