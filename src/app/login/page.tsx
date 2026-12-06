import type { Metadata } from 'next'

import { HomeShell } from '@/components/home/home-shell'

export const metadata: Metadata = {
  title: 'ورود | ChilliChess',
  description: 'ورود به حساب کاربری ChilliChess.',
  // A sign-in form has nothing to index, and its result depends on who is asking.
  robots: { index: false, follow: true },
}

/**
 * The sign-in form at its own address.
 *
 * The form itself lives in the home shell, because the home page's profile section is
 * the same form and one implementation is what keeps the two from disagreeing. The
 * route only names the section and the mode; the shell seeds its state from that before
 * the first paint, so the address bar keeps `/login` rather than growing a `?tab=`.
 */
export default function LoginPage() {
  return <HomeShell initialDestinationId="profile" initialAuthMode="login" />
}
