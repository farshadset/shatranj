import type { Metadata } from 'next'

import { HomeShell } from '@/components/home/home-shell'

export const metadata: Metadata = {
  title: 'ثبت‌نام | ChilliChess',
  description: 'ساخت حساب کاربری جدید در ChilliChess.',
  // A sign-up form has nothing to index, and its result depends on who is asking.
  robots: { index: false, follow: true },
}

/**
 * The registration form at its own address.
 *
 * The form itself lives in the home shell, because the home page's profile section is
 * the same form and one implementation is what keeps the two from disagreeing. The
 * route only names the section and the mode; the shell seeds its state from that before
 * the first paint, so the address bar keeps `/signup` rather than growing a `?tab=`.
 */
export default function SignupPage() {
  return <HomeShell initialDestinationId="profile" initialAuthMode="register" />
}
