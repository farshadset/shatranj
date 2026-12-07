import type { Metadata } from 'next'

import { AppealForm } from '@/components/appeals/appeal-form'

export const metadata: Metadata = {
  title: 'اعتراض به منع بازی | ChilliChess',
  description: 'پیگیری و ثبت اعتراض به منع بازی آنلاین.',
}

export default function AppealPage() {
  return (
    <main className="min-h-screen bg-[#1e1e1e] px-4 py-8" dir="rtl">
      <AppealForm />
    </main>
  )
}
