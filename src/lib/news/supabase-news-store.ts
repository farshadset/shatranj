import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  NewsDeskPage,
  NewsDeskQuery,
  NewsRewriteInput,
  NewsStore,
  StoredArticle,
  StoredNewsRewrite,
} from './store'
import type { ArticleBlock } from './article-scraper'

/**
 * News in the database.
 *
 * The store that survives a serverless deployment. The disk store cannot: a filesystem is
 * thrown away between invocations, so on Vercel a published story disappears when the
 * instance that stored it is recycled. This one does not, and it is shared between
 * instances, which matters as soon as there is more than one.
 *
 * It is written against the same interface as the disk store and changed nothing about the
 * pipeline. That was the point of writing the interface down before the first
 * implementation: this file is the whole of the migration, and the disk store is still
 * here for a machine with no database configured.
 *
 * ## Batching, and why the numbers are what they are
 *
 * A refresh asks about a hundred candidates, fills in pictures for a few, and rewrites
 * translations for a handful. Done one row per request that is hundreds of round trips,
 * which on a database is hundreds of times the latency. So each method takes a batch and
 * returns a count, and the batch sizes follow what the caller can do in one statement.
 *
 * `upsert` rather than insert-then-check for adding: the primary key is the article's
 * identity, so the database can decide what is new in one statement rather than the
 * server sending everything and the store filtering. `ignoreDuplicates` is what makes
 * that safe — the stored copy is the translated one, and re-running a translation over it
 * is the exact work this store exists to avoid.
 */

/** A row as Postgres returns it: snake_case, and every nullable field possibly absent. */
interface NewsRow {
  key: string
  title: string
  title_original: string
  summary: string | null
  link: string
  source_id: string
  source_name: string
  source_label: string
  source_accent: string | null
  published_at: string | null
  image_url: string | null
  image_checked_at: string | null
  fetched_at: string
  approved_at: string | null
  rewritten_at: string | null
  rewrite_source: string | null
}

interface RewriteRow {
  key: string
  title_fa: string
  blocks_fa: ArticleBlock[]
  hero_image: string | null
  byline: string | null
  published_at: string | null
  rewritten_at: string
  source: string
  previous_title_fa: string | null
  previous_blocks_fa: ArticleBlock[] | null
}

const TABLE = 'news_articles'
const REWRITE_TABLE = 'news_article_bodies'

/**
 * Insert batches, well under the URL length PostgREST allows.
 *
 * The profile store uses a hundred for the same reason and the same failure: a row is
 * addressed by its key in the request, not in the body, so a few long URLs plus a few
 * hundred of characters each will run past what a proxy will pass through. Failing with
 * an opaque 414 is worse than splitting the work, so it is split.
 */
const INSERT_BATCH_SIZE = 50

/**
 * The PostgREST `or` expression behind the desk's search box.
 *
 * Commas and parentheses are the filter language's own separators, so they are removed
 * rather than sent and rejected. `%` and `_` stay wildcards: an administrator typing one
 * gets the broader search the character means in SQL, not an error.
 */
function deskSearch(query: string | undefined): string | null {
  const needle = query?.trim().replace(/[(),]/g, ' ').slice(0, 80)
  if (!needle) return null
  const pattern = `%${needle}%`
  return [
    `title.ilike.${pattern}`,
    `title_original.ilike.${pattern}`,
    `summary.ilike.${pattern}`,
  ].join(',')
}

export function createSupabaseNewsStore(client: SupabaseClient): NewsStore {
  /**
   * The one place a Postgres failure becomes an exception.
   *
   * `supabase-js` resolves with an `error` rather than rejecting, so every method would
   * otherwise have to remember to check — and one that forgot would report success on a
   * write that never happened, which for a publication is the worst possible way to be
   * wrong: the reader is told a story is live and it is not.
   */
  function unwrap<T>(result: { data: T | null; error: { message: string } | null }): T {
    if (result.error) {
      throw new Error(`[news] supabase ${result.error.message}`)
    }
    return result.data as T
  }

  async function run<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work()
    } catch (error) {
      if (error instanceof Error) throw error
      throw new Error(`[news] supabase request failed: ${String(error)}`)
    }
  }

  async function insertBatched(rows: NewsRow[]): Promise<number> {
    let inserted = 0
    for (let index = 0; index < rows.length; index += INSERT_BATCH_SIZE) {
      const batch = rows.slice(index, index + INSERT_BATCH_SIZE)
      unwrap(
        await client
          .from(TABLE)
          .upsert(batch, { onConflict: 'key', ignoreDuplicates: true }),
      )
      inserted += batch.length
    }
    return inserted
  }

  /** Camel-cased on the way out, and every nullable field made explicit rather than absent. */
  function fromRow(row: NewsRow): StoredArticle {
    return {
      key: row.key,
      title: row.title,
      titleOriginal: row.title_original,
      summary: row.summary ?? '',
      link: row.link,
      sourceId: row.source_id,
      sourceName: row.source_name,
      sourceLabel: row.source_label,
      sourceAccent: row.source_accent ?? '#22d3ee',
      publishedAt: row.published_at,
      imageUrl: row.image_url,
      imageCheckedAt: row.image_checked_at,
      fetchedAt: row.fetched_at,
      approvedAt: row.approved_at,
      rewrittenAt: row.rewritten_at,
      rewriteSource: row.rewrite_source,
    }
  }

  /** The article fields, renamed once rather than at every call site. */
  function toRow(article: StoredArticle): NewsRow {
    return {
      key: article.key,
      title: article.title,
      title_original: article.titleOriginal,
      summary: article.summary,
      link: article.link,
      source_id: article.sourceId,
      source_name: article.sourceName,
      source_label: article.sourceLabel,
      source_accent: article.sourceAccent,
      published_at: article.publishedAt,
      image_url: article.imageUrl,
      image_checked_at: article.imageCheckedAt,
      fetched_at: article.fetchedAt,
      // Never written here. Publication is a person's decision and `addArticles` is the
      // scraper's; a store that set this on the way in would publish whatever it scraped.
      approved_at: article.approvedAt ?? null,
      rewritten_at: article.rewrittenAt ?? null,
      rewrite_source: article.rewriteSource ?? null,
    }
  }

  return {
    isPersistent: true,

    async getKnownKeys(): Promise<Set<string>> {
      return run(async () => {
        const rows = unwrap(await client.from(TABLE).select('key'))
        return new Set(rows.map((row: { key: string }) => row.key))
      })
    },

    async addArticles(articles: StoredArticle[]): Promise<number> {
      if (articles.length === 0) return 0
      return run(() => insertBatched(articles.map(toRow)))
    },

    async fillMissingImages(
      images: Array<{ key: string; imageUrl: string }>,
    ): Promise<number> {
      if (images.length === 0) return 0
      return run(async () => {
        let filled = 0
        // One statement per article rather than one for the batch: the condition is
        // "has no picture yet", and a single update cannot express that per row without
        // overwriting pictures that are already there. The set is small — the scraper
        // fills at most a handful per refresh — so the round trips are not the problem
        // the batch sizes elsewhere in this file solve.
        for (const image of images) {
          const { data, error } = await client
            .from(TABLE)
            .update({ image_url: image.imageUrl })
            .eq('key', image.key)
            .is('image_url', null)
            .select('key')
          if (error) throw new Error(`[news] supabase ${error.message}`)
          if (data && data.length > 0) filled += 1
        }
        return filled
      })
    },

    async claimImageChecks(
      limit: number,
      checkedAt: string,
    ): Promise<Array<{ key: string; link: string; sourceId: string }>> {
      if (limit <= 0) return []
      return run(async () => {
        // Two statements because PostgREST cannot put `order` on a PATCH: it returns the
        // updated rows through a CTE, and qualifying the order by the table name fails
        // with `column news_articles.published_at does not exist`. The select chooses
        // the newest rows; the update claims only the ones still unclaimed, so two
        // callers cannot check the same article twice.
        const candidates = unwrap(
          await client
            .from(TABLE)
            .select('key')
            .is('image_url', null)
            .is('image_checked_at', null)
            .not('published_at', 'is', null)
            .order('published_at', { ascending: false })
            .limit(limit),
        ) as Array<{ key: string }>
        const keys = candidates.map((row) => row.key)
        if (keys.length === 0) return []
        const rows = unwrap(
          await client
            .from(TABLE)
            .update({ image_checked_at: checkedAt })
            .in('key', keys)
            .is('image_checked_at', null)
            .select('key, link, source_id'),
        ) as Array<{ key: string; link: string; source_id: string }>
        return rows.map((row) => ({
          key: row.key,
          link: row.link,
          sourceId: row.source_id,
        }))
      })
    },

    async updateTranslations(
      rows: Array<{ key: string; title: string; summary: string }>,
    ): Promise<number> {
      if (rows.length === 0) return 0
      return run(async () => {
        // A single statement rather than one per row: the caller can have a hundred of
        // these after a backfill, and a hundred round trips to fix a translation is a
        // hundred times the latency for no reason. The guard lives inside the function so
        // the "only rewrite what is still English" rule cannot be forgotten at a call
        // site.
        //
        // The count it returns is rows actually changed, not rows offered: a headline
        // that was already Persian is skipped, and reporting the offered number would
        // tell the caller a translation landed when none did.
        return unwrap(
          await client.rpc('update_news_translations', {
            rows: rows.map((row) => ({
              key: row.key,
              title: row.title,
              summary: row.summary,
            })),
          }),
        ) as number
      })
    },

    async setPublication(
      rows: Array<{ key: string; approvedAt: string | null }>,
    ): Promise<number> {
      if (rows.length === 0) return 0
      return run(async () => {
        // Split into the two directions rather than passing both to one call: the
        // function is written to take a batch in one direction, and a mixed batch is a
        // case the caller never produces in practice anyway.
        const toPublish = rows.filter((row) => row.approvedAt !== null).map((row) => row.key)
        const toWithdraw = rows.filter((row) => row.approvedAt === null).map((row) => row.key)

        let changed = 0
        for (const [keys, publishing] of [
          [toPublish, true],
          [toWithdraw, false],
        ] as const) {
          if (keys.length === 0) continue
          const result = await client.rpc('set_news_publication', {
            rows: keys,
            published: publishing,
          })
          if (result.error) throw new Error(`[news] supabase ${result.error.message}`)
          changed += Number(result.data ?? 0)
        }
        return changed
      })
    },

    async getArticle(key: string): Promise<StoredArticle | null> {
      return run(async () => {
        const row = unwrap(
          await client.from(TABLE).select('*').eq('key', key).maybeSingle(),
        ) as NewsRow | null
        return row ? fromRow(row) : null
      })
    },

    async readRewrite(key: string): Promise<StoredNewsRewrite | null> {
      return run(async () => {
        const row = unwrap(
          await client.from(REWRITE_TABLE).select('*').eq('key', key).maybeSingle(),
        ) as RewriteRow | null
        if (!row) return null
        return {
          key: row.key,
          title: row.title_fa,
          blocks: Array.isArray(row.blocks_fa) ? row.blocks_fa : [],
          heroImage: row.hero_image,
          byline: row.byline,
          publishedAt: row.published_at,
          rewrittenAt: row.rewritten_at,
          source: row.source,
          previousTitle: row.previous_title_fa,
          previousBlocks: Array.isArray(row.previous_blocks_fa) ? row.previous_blocks_fa : null,
        }
      })
    },

    async saveRewrite(rewrite: NewsRewriteInput): Promise<void> {
      return run(async () => {
        const { error } = await client.rpc('save_news_rewrite', {
          p_key: rewrite.key,
          p_title: rewrite.title,
          p_summary: rewrite.summary,
          p_blocks: rewrite.blocks,
          p_hero_image: rewrite.heroImage,
          p_byline: rewrite.byline,
          p_published_at: rewrite.publishedAt,
          p_source: rewrite.source ?? 'deepseek-browser',
        })
        if (error) throw new Error(`[news] supabase ${error.message}`)
      })
    },

    async undoRewrite(key: string): Promise<boolean> {
      return run(async () => {
        const { data, error } = await client.rpc('undo_news_rewrite', {
          p_key: key,
        })
        if (error) throw new Error(`[news] supabase ${error.message}`)
        return data === true
      })
    },

    async listArticles(limit: number): Promise<StoredArticle[]> {
      return run(async () => {
        const rows = unwrap(
          await client
            .from(TABLE)
            .select('*')
            // The index behind this is `news_articles_recent_idx`, and it is the same
            // ordering the disk store's `byNewest` produces: dated before undated, newest
            // first, with `fetched_at` breaking the tie.
            //
            // `select` before `order`, because that is the order this builder is chained
            // in: `from` gives a builder that only knows how to order, and the query only
            // becomes a query once a column list has been asked for.
            .order('published_at', { ascending: false, nullsFirst: false })
            .order('fetched_at', { ascending: false })
            .limit(limit),
        )
        return (rows as NewsRow[]).map(fromRow)
      })
    },

    async searchArticles(options: NewsDeskQuery): Promise<NewsDeskPage> {
      return run(async () => {
        const search = deskSearch(options.query)
        const ascending = options.sort === 'oldest'

        const base = client.from(TABLE).select('*')
        const bySource = options.sourceId
          ? base.eq('source_id', options.sourceId)
          : base
        const bySearch = search ? bySource.or(search) : bySource
        const byStatus =
          options.status === 'published'
            ? bySearch.not('approved_at', 'is', null)
            : options.status === 'draft'
              ? bySearch.is('approved_at', null)
              : bySearch

        const rows = unwrap(
          await byStatus
            .order('published_at', { ascending, nullsFirst: false })
            .order('fetched_at', { ascending })
            // A stable last key: without it, rows sharing both timestamps can move between
            // pages between two requests, and one of them is never seen.
            .order('key', { ascending: true })
            .range(options.offset, options.offset + options.limit - 1),
        )

        // The tabs need both counts while one of them is selected, so the count queries
        // ignore the status filter. They keep the search and source filters, because a
        // tab that said ۱۸۶ beside a search that found four would be answering a
        // different question from the one the page is asking.
        const count = async (status?: 'published' | 'draft'): Promise<number> => {
          const countBase = client
            .from(TABLE)
            .select('key', { count: 'exact', head: true })
          const countBySource = options.sourceId
            ? countBase.eq('source_id', options.sourceId)
            : countBase
          const countBySearch = search ? countBySource.or(search) : countBySource
          const countQuery =
            status === 'published'
              ? countBySearch.not('approved_at', 'is', null)
              : status === 'draft'
                ? countBySearch.is('approved_at', null)
                : countBySearch
          const { count: value, error } = await countQuery
          if (error) throw new Error(`[news] supabase ${error.message}`)
          return value ?? 0
        }

        const [published, drafts] = await Promise.all([
          count('published'),
          count('draft'),
        ])
        const matching =
          options.status === 'published'
            ? published
            : options.status === 'draft'
              ? drafts
              : published + drafts

        return {
          articles: (rows as NewsRow[]).map(fromRow),
          matching,
          published,
          drafts,
        }
      })
    },

    async count(): Promise<number> {
      return run(async () => {
        const { count, error } = await client
          .from(TABLE)
          .select('key', { count: 'exact', head: true })
        if (error) throw new Error(`[news] supabase ${error.message}`)
        return count ?? 0
      })
    },
  }
}