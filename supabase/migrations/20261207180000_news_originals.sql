-- Original scraped/translated article bodies, kept in the hosted project.
--
-- The bodies used to live only on disk (`.news-data/bodies`), which was fine while
-- the scrape ran on the same machine that served the article page. The scrape now
-- runs on the administrator's laptop and the site runs on Arvan, so a body that only
-- exists on the laptop is an approved article the reader cannot open. The laptop's
-- bridge writes each body here, and the hosted server reads it back.
--
-- Separate from `news_article_bodies` (the DeepSeek rewrites): that table is the
-- administrator's rewritten Persian, this one is what the publisher wrote and the
-- first translation of it. The article page prefers a rewrite and falls back here.

create table if not exists public.news_article_originals (
  key text primary key references public.news_articles(key) on delete cascade,

  -- The whole StoredArticleBody as JSON: publisher blocks, byline, dates, and the
  -- Persian translation once it exists. One column because every reader asks for the
  -- whole body at once, and a reader that wants only a picture asks for `hero_image`.
  body jsonb not null,

  -- Pulled out of the body so a feed can heal missing card pictures without reading
  -- a few thousand words per article. Written with the body, never edited alone.
  hero_image text,

  updated_at timestamptz not null default now()
);

alter table public.news_article_originals enable row level security;

grant REFERENCES, TRIGGER, TRUNCATE on table public.news_article_originals
  to anon, authenticated, service_role;
grant SELECT, INSERT, UPDATE, DELETE on table public.news_article_originals
  to service_role;
