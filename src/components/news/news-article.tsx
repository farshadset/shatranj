'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import type { ArticleBlock } from '@/lib/news/article-scraper'
import { formatRelativeTime } from '@/lib/news/format'
import { MobileTabBar } from '@/components/home/mobile-tab-bar'

interface ArticleVersion {
  id: string
  title: string
  blocks: ArticleBlock[]
  original: boolean
  unavailable?: boolean
  /** The original text is fetched only when the reader asks for it. */
  needsLoad?: boolean
}

interface ArticlePayload {
  slug: string
  title: string
  titleOriginal: string
  heroImage: string | null
  blocks: ArticleBlock[]
  byline: string | null
  publishedAt: string | null
  sourceId: string
  sourceName: string
  sourceLabel: string
  sourceAccent: string
  link: string
  /** True when the publisher could not be read and the body is missing. */
  bodyUnavailable?: boolean
  versions?: ArticleVersion[]
}

/**
 * How long the browser waits before telling the reader it gave up.
 *
 * Comfortably past the server's own deadline, because the server giving up first is the
 * better answer — it has the original text in hand and can send it. This is here so that a
 * request which never settles at all still ends in a message instead of a permanent
 * spinner, which is what an unopened news link looks like from the reader's side.
 */
const CLIENT_TIMEOUT_MS = 20000

/**
 * An image from a publisher, through this site's own proxy.
 *
 * The proxy is not optional — The Guardian answers 401 to a request without a matching
 * referrer, so a direct `src` would be a broken picture for every reader. The `ref` it is
 * given is the page the image came from, which is the referrer the publisher checks, and
 * the `onError` hides the frame when even the proxy cannot get it: a broken-image icon
 * with a caption under it is worse than no picture.
 */
function ArticleImage({
  src,
  alt,
  caption,
  pageUrl,
}: {
  src: string
  alt: string
  caption?: string
  pageUrl: string
}) {
  const [hasFailed, setHasFailed] = useState(false)
  if (hasFailed) return null

  const proxied = `/api/news/image?url=${encodeURIComponent(src)}&ref=${encodeURIComponent(pageUrl)}`

  return (
    <figure className="my-6" data-testid="news-article-image">
      {/* A plain img rather than next/image: these are third-party URLs from four
          different hosts, none of them in the app's remotePatterns, and the proxy in front
          of them already does the work optimisation would do. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={proxied}
        alt={alt}
        loading="lazy"
        onError={() => setHasFailed(true)}
        // Capped in height as well as width: publishers shoot in portrait as often as
        // landscape, and a portrait photograph at the full width of a text column is taller
        // than the screen it is on — a reader scrolls past the article to get past one photo.
        className="max-h-[26rem] w-full rounded-xl border border-slate-800 object-cover"
      />
      {caption ? (
        <figcaption className="mt-2 text-xs leading-5 text-slate-500">{caption}</figcaption>
      ) : null}
    </figure>
  )
}

/** The article, read in the site's own typography. */
function Block({ block, pageUrl }: { block: ArticleBlock; pageUrl: string }) {
  switch (block.type) {
    case 'heading':
      return (
        <h2 className="mt-8 text-lg font-bold leading-8 text-slate-100" data-testid="news-article-heading">
          {block.text}
        </h2>
      )
    case 'quote':
      return (
        <blockquote
          className="my-6 border-r-2 border-cyan-400/60 pr-4 text-sm italic leading-8 text-slate-300"
          data-testid="news-article-quote"
        >
          {block.text}
        </blockquote>
      )
    case 'image':
      return <ArticleImage src={block.src} alt={block.alt} caption={block.caption} pageUrl={pageUrl} />
    default:
      return (
        <p className="mt-4 text-base leading-9 text-slate-300" data-testid="news-article-paragraph">
          {block.text}
        </p>
      )
  }
}

/**
 * A news story, read on this site rather than on the publisher's.
 *
 * The reader came from the feed, so the headline and the source are already on screen when
 * this opens: the body is fetched behind that, and the page is usable — headline, byline, a
 * way back, a way out — while it arrives. A publisher being slow or down is the normal case
 * for a scraper, and this is what makes it not look like a broken page.
 */
export function NewsArticle({ slug }: { slug: string }) {
  const [article, setArticle] = useState<ArticlePayload | null>(null)
  const [versionIndex, setVersionIndex] = useState(0)
  const [isLoading, setIsLoading] = useState(true)
  const [isLoadingOriginal, setIsLoadingOriginal] = useState(false)
  const [isTimedOut, setIsTimedOut] = useState(false)

  const load = useCallback(async () => {
    setIsLoading(true)
    setIsTimedOut(false)

    // The server is bounded, but a browser will wait on a request forever, and "forever"
    // is what a reader sees as a page that does not open. This is the last place that
    // wait is cut short, so a slow network shows the same honest message the server would
    // have sent rather than a spinner with no end.
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), CLIENT_TIMEOUT_MS)

    try {
      const response = await fetch(`/api/news/article?slug=${encodeURIComponent(slug)}`, {
        cache: 'no-store',
        signal: controller.signal,
      })
      if (!response.ok) throw new Error('این خبر در دسترس نیست.')
      const payload = (await response.json()) as ArticlePayload
      setArticle(payload)
      setVersionIndex(Math.max(0, (payload.versions?.length ?? 1) - 1))
    } catch {
      setArticle(null)
      setIsTimedOut(true)
    } finally {
      clearTimeout(timeout)
      setIsLoading(false)
    }
  }, [slug])

  useEffect(() => {
    void load()
  }, [load])

  const loadOriginal = useCallback(async () => {
    if (isLoadingOriginal) return
    setIsLoadingOriginal(true)
    try {
      const response = await fetch(
        `/api/news/article?slug=${encodeURIComponent(slug)}&original=1`,
        { cache: 'no-store' },
      )
      if (!response.ok) throw new Error('متن اصلی در دسترس نیست.')
      const original = (await response.json()) as {
        title?: string
        blocks?: ArticleBlock[]
        unavailable?: boolean
      }
      setArticle((current) => {
        if (!current?.versions) return current
        return {
          ...current,
          versions: current.versions.map((version) =>
            version.id === 'original'
              ? {
                  ...version,
                  title: original.title || version.title,
                  blocks: original.blocks ?? [],
                  needsLoad: false,
                  unavailable:
                    original.unavailable === true || (original.blocks?.length ?? 0) === 0,
                }
              : version,
          ),
        }
      })
    } catch {
      setArticle((current) => {
        if (!current?.versions) return current
        return {
          ...current,
          versions: current.versions.map((version) =>
            version.id === 'original'
              ? { ...version, needsLoad: false, unavailable: true }
              : version,
          ),
        }
      })
    } finally {
      setIsLoadingOriginal(false)
    }
  }, [isLoadingOriginal, slug])

  if (!article) {
    return (
      <main className="flex min-h-screen flex-col bg-[#080D1E] text-slate-100" data-testid="news-article-page">
        <div className="mx-auto w-full max-w-2xl space-y-4 px-4 py-8">
          <Link
            href="/news"
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 transition hover:border-slate-500"
          >
            بازگشت به اخبار
          </Link>
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 text-center">
            {isLoading ? (
              <p className="text-sm text-slate-400">در حال خواندن متن خبر…</p>
            ) : (
              <>
                <p className="text-sm font-bold text-red-200" data-testid="news-article-error">
                  {isTimedOut ? 'خواندن متن این خبر طول کشید.' : 'متن این خبر در دسترس نیست.'}
                </p>
                {isTimedOut ? (
                  <>
                    <p className="mt-2 text-xs leading-6 text-slate-400">
                      متن اصلی خبر از سایت ناشر گرفته می‌شود و ممکن است چند لحظه طول بکشد.
                    </p>
                    <button
                      type="button"
                      onClick={() => void load()}
                      data-testid="news-article-retry"
                      className="mt-4 rounded-full border border-slate-700 px-4 py-2 text-xs font-bold text-slate-200 transition hover:border-slate-500"
                    >
                      تلاش دوباره
                    </button>
                  </>
                ) : null}
              </>
            )}
          </div>
        </div>
        <MobileTabBar activeTab="news" />
      </main>
    )
  }

  const versions = article.versions?.length
    ? article.versions
    : [
        {
          id: 'current',
          title: article.title,
          blocks: article.blocks,
          original: false,
        },
      ]
  const currentVersion = versions[Math.min(versionIndex, versions.length - 1)]
  const isOriginal = currentVersion.original
  const hasBody = currentVersion.blocks.length > 0 && !currentVersion.unavailable
  const isOriginalLoading = currentVersion.needsLoad === true && isLoadingOriginal

  return (
    <main className="flex min-h-screen flex-col bg-[#080D1E] text-slate-100" data-testid="news-article-page">
      <article className="mx-auto w-full max-w-2xl px-4 py-8">
        <div className="flex items-center justify-between gap-3">
          <Link
            href="/news"
            data-testid="news-article-back"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 transition hover:border-slate-500 hover:text-slate-100"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="h-3.5 w-3.5"
            >
              <path d="M9 6l6 6-6 6" />
            </svg>
            اخبار
          </Link>

          <span
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold"
            style={{
              color: article.sourceAccent,
              backgroundColor: `${article.sourceAccent}1a`,
              boxShadow: `inset 0 0 0 1px ${article.sourceAccent}33`,
            }}
            dir={article.sourceId === 'chess-com' || article.sourceId === 'chessbase' ? 'ltr' : 'rtl'}
          >
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: article.sourceAccent }}
            />
            {article.sourceLabel}
          </span>
        </div>

        <header className="mt-6">
          <h1
            className="text-xl font-black leading-10 text-slate-100 sm:text-2xl sm:leading-12"
            data-testid="news-article-title"
            dir={isOriginal ? 'ltr' : 'rtl'}
            lang={isOriginal ? 'en' : 'fa'}
          >
            {currentVersion.title}
          </h1>

          <div
            className="mt-4 inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-900/60 p-1"
            dir="ltr"
            data-testid="news-article-version-switcher"
          >
            <button
              type="button"
              onClick={() => {
                const next = Math.max(0, versionIndex - 1)
                setVersionIndex(next)
                if (versions[next]?.needsLoad) void loadOriginal()
              }}
              disabled={versionIndex <= 0}
              aria-label="نسخه قبلی"
              data-testid="news-article-version-prev"
              className="flex h-7 w-7 items-center justify-center rounded-full text-slate-300 transition hover:bg-slate-800 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-30"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="h-4 w-4"
              >
                <path d="M15 6l-6 6 6 6" />
              </svg>
            </button>
            <span
              className="min-w-6 text-center text-xs font-bold text-slate-300"
              data-testid="news-article-version-count"
              aria-label={`${versions.length} نسخه`}
            >
              {versions.length.toLocaleString('fa-IR')}
            </span>
            <button
              type="button"
              onClick={() => {
                const next = Math.min(versions.length - 1, versionIndex + 1)
                setVersionIndex(next)
                if (versions[next]?.needsLoad) void loadOriginal()
              }}
              disabled={versionIndex >= versions.length - 1}
              aria-label="نسخه بعدی"
              data-testid="news-article-version-next"
              className="flex h-7 w-7 items-center justify-center rounded-full text-slate-300 transition hover:bg-slate-800 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-30"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="h-4 w-4"
              >
                <path d="M9 6l6 6-6 6" />
              </svg>
            </button>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs font-medium text-slate-500">
            {article.byline ? <span data-testid="news-article-byline">{article.byline}</span> : null}
            {article.publishedAt ? (
              // No hydration guard needed: nothing here renders until the article has been
              // fetched, so this text is never part of the server-rendered markup.
              <time dateTime={article.publishedAt}>{formatRelativeTime(article.publishedAt)}</time>
            ) : null}
            {article.bodyUnavailable ? (
              <span
                data-testid="news-article-unavailable"
                className="rounded-full bg-amber-500/15 px-2 py-0.5 font-bold text-amber-300"
              >
                متن کامل در دسترس نبود
              </span>
            ) : null}
          </div>
        </header>

        {article.heroImage ? (
          <figure className="mt-6" data-testid="news-article-hero">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/api/news/image?url=${encodeURIComponent(article.heroImage)}&ref=${encodeURIComponent(article.link)}`}
              alt=""
              className="max-h-[26rem] w-full rounded-2xl border border-slate-800 object-cover"
            />
          </figure>
        ) : null}

        {isLoading ? (
          <div className="mt-8 space-y-3" data-testid="news-article-skeleton">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="h-4 animate-pulse rounded bg-slate-800/70" />
            ))}
          </div>
        ) : null}

        {!isLoading && hasBody ? (
          <div
            data-testid="news-article-body"
            dir={isOriginal ? 'ltr' : 'rtl'}
            className={isOriginal ? 'text-left' : undefined}
          >
            {currentVersion.blocks.map((block, index) => (
              <Block key={index} block={block} pageUrl={article.link} />
            ))}
          </div>
        ) : null}

        {!isLoading && !hasBody ? (
          isOriginalLoading ? (
            <p
              className="mt-8 rounded-2xl border border-slate-800 bg-slate-900/60 p-6 text-center text-sm leading-7 text-slate-400"
              data-testid="news-article-version-loading"
            >
              در حال خواندن متن اصلی خبر…
            </p>
          ) : currentVersion.unavailable ? (
            <p
              className="mt-8 rounded-2xl border border-slate-800 bg-slate-900/60 p-6 text-center text-sm leading-7 text-slate-400"
              data-testid="news-article-version-unavailable"
            >
              متن این نسخه از خبر در دسترس نیست.
            </p>
          ) : (
            <p className="mt-8 rounded-2xl border border-slate-800 bg-slate-900/60 p-6 text-center text-sm leading-7 text-slate-400">
              متن کامل این خبر از سایت {article.sourceName} خوانده نشد. می‌توانید آن را از سایت
              اصلی بخوانید.
            </p>
          )
        ) : null}

        {/* Always offered, even when the body rendered: the publisher's own page has the
            byline, the corrections and anything the scraper left out. */}
        <footer className="mt-10 border-t border-slate-800 pt-5">
          <a
            href={article.link}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="news-article-source-link"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-cyan-300 transition hover:text-cyan-200"
          >
            خواندن در {article.sourceName}
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="h-3.5 w-3.5"
            >
              <path d="M14 6l-6 6 6 6" />
            </svg>
          </a>
        </footer>
      </article>
      <MobileTabBar activeTab="news" />
    </main>
  )
}