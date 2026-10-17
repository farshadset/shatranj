import type { Metadata } from 'next'
import { NewsArticle } from '@/components/news/news-article'

/**
 * The article route.
 *
 * The headline is not known at build time — the slug is whatever the reader clicked — so the
 * metadata is generic. A server component would have to scrape the article again just to
 * write a `<title>`, which is the exact work this page is built to avoid doing twice.
 */
export const metadata: Metadata = {
  title: 'خبر شطرنج | Realtime Chess Arena',
  description: 'متن کامل خبر شطرنج، به‌صورت خودکار ترجمه‌شده به فارسی.',
}

export default function NewsArticlePage({ params }: { params: { slug: string } }) {
  return <NewsArticle slug={params.slug} />
}