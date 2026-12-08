import Link from 'next/link'
import type { ReactNode } from 'react'

import { PageRail } from '@/components/home/page-rail'

/**
 * The shell the legal pages share: the same rail, header and back link as the
 * rules page, so a reader moving between them sees one document set rather
 * than three pages that each look like a different site.
 */
export function LegalPage({
  title,
  subtitle,
  activeDestinationId,
  testId,
  children,
}: {
  title: string
  subtitle?: string
  activeDestinationId: string
  testId: string
  children: ReactNode
}) {
  return (
    <main
      className="flex min-h-screen flex-col bg-[#080D1E] text-[#f0f0f0] lg:flex-row"
      data-testid={testId}
    >
      <PageRail activeDestinationId={activeDestinationId} />

      <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
        <header className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-100">{title}</h1>
            {subtitle ? (
              <p className="mt-1 text-xs text-slate-400">{subtitle}</p>
            ) : null}
          </div>
          <Link
            href="/"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-cyan-400 px-3 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-300"
          >
            بازگشت
          </Link>
        </header>

        {children}
      </div>
    </main>
  )
}

export function LegalSection({
  title,
  id,
  children,
}: {
  title: string
  id?: string
  children: ReactNode
}) {
  return (
    <section className="mt-6 space-y-3 scroll-mt-6" id={id}>
      <h2 className="text-base font-bold text-slate-100">{title}</h2>
      {children}
    </section>
  )
}

export function LegalP({ children }: { children: ReactNode }) {
  return <p className="text-sm leading-7 text-slate-400">{children}</p>
}

export function LegalList({ children }: { children: ReactNode }) {
  return (
    <ul className="list-disc space-y-1.5 pr-5 text-sm leading-7 text-slate-400">
      {children}
    </ul>
  )
}

export function LegalLink({
  href,
  children,
}: {
  href: string
  children: ReactNode
}) {
  return (
    <Link href={href} className="text-cyan-300 transition hover:text-cyan-200">
      {children}
    </Link>
  )
}

/** The row of pages a legal document points at, under its header. */
export function LegalNav({ current }: { current: 'privacy' | 'terms' | 'contact' }) {
  const items = [
    { id: 'privacy' as const, href: '/privacy', label: 'حریم خصوصی' },
    { id: 'terms' as const, href: '/terms', label: 'شرایط خرید و بازگشت وجه' },
    { id: 'contact' as const, href: '/contact', label: 'تماس با ما' },
  ]
  return (
    <nav className="mt-4 flex flex-wrap gap-2 text-xs">
      {items
        .filter((item) => item.id !== current)
        .map((item) => (
          <Link
            key={item.id}
            href={item.href}
            className="rounded-full border border-[#3A3A3A] bg-[#1B1B1B] px-3 py-1.5 text-slate-300 transition hover:border-cyan-400/60 hover:text-cyan-200"
          >
            {item.label}
          </Link>
        ))}
    </nav>
  )
}
