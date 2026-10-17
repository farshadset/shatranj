import type { Metadata } from 'next'
import { NewsFeed } from '@/components/news/news-feed'

export const metadata: Metadata = {
  title: 'اخبار شطرنج | Realtime Chess Arena',
  description: 'تازه‌ترین اخبار دنیای شطرنج، اسکرپ‌شده از سایت‌های خبری و ترجمه‌شده به فارسی.',
}

export default function NewsPage() {
  return <NewsFeed />
}