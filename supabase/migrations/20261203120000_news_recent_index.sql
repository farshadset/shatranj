-- The recent-articles index exists for ordering, not identity: an article is identified by
-- `key`. As a unique index it rejected a legitimate batch whenever two stories shared a
-- publication timestamp and were fetched in the same millisecond, which aborted the whole
-- scrape. Keep the ordering index, drop the accidental uniqueness.
drop index if exists public.news_articles_recent_idx;

create index if not exists news_articles_recent_idx
  on public.news_articles (published_at desc nulls last, fetched_at desc);
