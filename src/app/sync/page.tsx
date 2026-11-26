import type { Metadata } from 'next'

import { SyncPage } from '@/components/sync/sync-page'

export const metadata: Metadata = {
  title: 'همگام سازی | Realtime Chess Arena',
  description:
    'اتصال حساب chess.com یا lichess و وارد کردن ریتینگ‌ها و تاریخچهٔ بازی‌ها از API عمومی هر سرویس.',
}

/** The sync screen is public: it only knows the visitor after the browser reads its owner key. */
export default function SyncRoute() {
  return <SyncPage />
}
