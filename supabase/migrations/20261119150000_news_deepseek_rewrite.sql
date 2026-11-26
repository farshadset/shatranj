-- DeepSeek news rewrites.
--
-- The rewrite itself runs on the administrator's laptop, inside a Chrome tab that is
-- already logged in to chat.deepseek.com. The result still has to reach the live site, so
-- the two things the reader needs — the rewritten headline/summary on the card and the
-- rewritten body on the article page — are stored here, in the hosted project.
--
-- The body is a separate table rather than columns on `news_articles` because the list
-- query selects every column of every row: a few thousand words per article would be
-- pulled into the desk's list for no reason. The body is asked for one article at a time.

alter table public.news_articles
  add column if not exists rewritten_at timestamptz,
  add column if not exists rewrite_source text;

create index if not exists news_articles_rewritten_idx
  on public.news_articles (rewritten_at desc)
  where rewritten_at is not null;

create table if not exists public.news_article_bodies (
  key text primary key references public.news_articles(key) on delete cascade,

  -- The rewritten Persian text. `title_fa` is duplicated from `news_articles.title` on
  -- purpose: the article page needs a title even if the row is read without the list,
  -- and the undo path needs the previous title next to the previous body.
  title_fa text not null,
  blocks_fa jsonb not null,

  -- The page furniture found while scraping the publisher, carried through the rewrite.
  -- The model never sees these; they are what makes the article page look like an article
  -- rather than a column of paragraphs.
  hero_image text,
  byline text,
  published_at timestamptz,

  rewritten_at timestamptz not null default now(),
  source text not null default 'deepseek-browser',

  -- One level of undo. `previous_title_fa` is the title that was on the card before this
  -- rewrite; `previous_blocks_fa` is null when the previous body was not a DeepSeek
  -- rewrite (the original scraped/translated body lives on disk and is not copied here).
  previous_title_fa text,
  previous_summary_fa text,
  previous_blocks_fa jsonb,

  constraint news_article_bodies_blocks_is_array
    check (jsonb_typeof(blocks_fa) = 'array')
);

alter table public.news_article_bodies enable row level security;

grant REFERENCES, TRIGGER, TRUNCATE on table public.news_article_bodies
  to anon, authenticated, service_role;
grant SELECT, INSERT, UPDATE, DELETE on table public.news_article_bodies
  to service_role;

-- Saves one rewrite and keeps the immediately previous version for undo.
--
-- A function rather than two statements from the server because the title/summary on the
-- card and the body on the article page must not disagree: a crash between the two writes
-- would show a rewritten headline above the old article. The row is locked before the old
-- values are read, so two administrators (or two clicks) cannot interleave and lose the
-- undo state.
create or replace function public.save_news_rewrite(
  p_key text,
  p_title text,
  p_summary text,
  p_blocks jsonb,
  p_hero_image text default null,
  p_byline text default null,
  p_published_at timestamptz default null,
  p_source text default 'deepseek-browser'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  old_title text;
  old_summary text;
  old_blocks jsonb;
begin
  if p_key is null or btrim(p_key) = '' then
    raise exception 'key is required';
  end if;
  if p_title is null or btrim(p_title) = '' then
    raise exception 'title is required';
  end if;
  if p_blocks is null or jsonb_typeof(p_blocks) <> 'array' then
    raise exception 'blocks must be a JSON array';
  end if;

  select title, summary
    into old_title, old_summary
    from public.news_articles
   where key = p_key
   for update;

  if not found then
    raise exception 'news article % not found', p_key;
  end if;

  select blocks_fa
    into old_blocks
    from public.news_article_bodies
   where key = p_key;

  update public.news_articles
     set title = p_title,
         summary = coalesce(p_summary, ''),
         rewritten_at = now(),
         rewrite_source = p_source
   where key = p_key;

  insert into public.news_article_bodies as body (
    key, title_fa, blocks_fa, hero_image, byline, published_at, rewritten_at, source,
    previous_title_fa, previous_summary_fa, previous_blocks_fa
  ) values (
    p_key, p_title, p_blocks, p_hero_image, p_byline, p_published_at, now(), p_source,
    old_title, old_summary, old_blocks
  )
  on conflict (key) do update set
    previous_title_fa = old_title,
    previous_summary_fa = old_summary,
    previous_blocks_fa = old_blocks,
    title_fa = excluded.title_fa,
    blocks_fa = excluded.blocks_fa,
    hero_image = excluded.hero_image,
    byline = excluded.byline,
    published_at = excluded.published_at,
    rewritten_at = now(),
    source = excluded.source;
end;
$$;

revoke execute on function public.save_news_rewrite(
  text, text, text, jsonb, text, text, timestamptz, text
) from public, anon, authenticated;
grant execute on function public.save_news_rewrite(
  text, text, text, jsonb, text, text, timestamptz, text
) to service_role;

-- Restores the version saved before the latest rewrite.
--
-- `false` means there was nothing to restore, not that the call failed. When the previous
-- body was a DeepSeek rewrite it is put back and the article stays marked as rewritten;
-- when it was the original scraped/translated body the row is deleted, so the article page
-- falls back to the normal scrape-and-translate path.
create or replace function public.undo_news_rewrite(p_key text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  prev_title text;
  prev_summary text;
  prev_blocks jsonb;
begin
  select previous_title_fa, previous_summary_fa, previous_blocks_fa
    into prev_title, prev_summary, prev_blocks
    from public.news_article_bodies
   where key = p_key
   for update;

  if not found or prev_title is null then
    return false;
  end if;

  update public.news_articles
     set title = prev_title,
         summary = coalesce(prev_summary, ''),
         rewritten_at = case when prev_blocks is null then null else now() end,
         rewrite_source = case when prev_blocks is null then null else 'restored' end
   where key = p_key;

  if prev_blocks is null then
    delete from public.news_article_bodies where key = p_key;
  else
    update public.news_article_bodies
       set title_fa = prev_title,
           blocks_fa = prev_blocks,
           previous_title_fa = null,
           previous_summary_fa = null,
           previous_blocks_fa = null,
           rewritten_at = now(),
           source = 'restored'
     where key = p_key;
  end if;

  return true;
end;
$$;

revoke execute on function public.undo_news_rewrite(text) from public, anon, authenticated;
grant execute on function public.undo_news_rewrite(text) to service_role;

comment on table public.news_article_bodies is
  'Persian bodies produced by the administrator''s local DeepSeek rewrite. The rewrite itself never runs on the server.';
comment on column public.news_articles.rewritten_at is
  'When the card text was last rewritten by DeepSeek; null for scraped/translated text.';
comment on function public.save_news_rewrite(
  text, text, text, jsonb, text, text, timestamptz, text
) is
  'Writes a DeepSeek rewrite to the card and article page in one transaction, preserving the previous version for undo.';
comment on function public.undo_news_rewrite(text) is
  'Restores the version saved before the latest DeepSeek rewrite. Returns false when there is nothing to restore.';
