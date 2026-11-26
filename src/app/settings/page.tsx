import type { Metadata } from 'next'

import { SettingsView } from '@/components/settings/settings-view'

export const metadata: Metadata = {
  title: 'تنظیمات | ChilliChess',
  description: 'تنظیمات بازی، پازل و حساب کاربری در یک جا.',
}

export default function SettingsRoute() {
  return <SettingsView />
}
