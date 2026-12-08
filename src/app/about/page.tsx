import Link from 'next/link'
import type { Metadata } from 'next'

import { PageRail } from '@/components/home/page-rail'
import { PIECE_SKINS, pieceImagePath } from '@/lib/chess/piece-skins'
import { LICENSE_LINKS, LICENSE_TERMS } from '@/lib/chess/piece-licenses'

export const metadata: Metadata = {
  title: 'درباره ما | ChilliChess',
  description: 'ChilliChess چیست، و مهره‌های شطرنج از کجا آمده‌اند.',
}

/**
 * About the site, and about the artwork in it.
 *
 * The second half is here rather than in a comment because four of the six piece sets are
 * licences that *require* attribution to be given — Apache-2.0, MIT and CC-BY all do — and
 * a credit the reader cannot reach is not a credit. It is also the only page where the
 * answer to "where did this art come from" belongs: a reader who wants to know should not
 * have to go looking through a repository.
 *
 * Only the sets whose licence asks to be named are listed. CC0 requires nothing, so
 * putting it here would imply an obligation that does not exist and would grow the page
 * every time a new set was added for no reason.
 */

/** The sets that have to be credited, with the licence text they have to keep. */
const CREDITED = PIECE_SKINS.filter((skin) => skin.needsCredit)

export default function AboutPage() {
  return (
    <main
      className="flex min-h-screen flex-col bg-[#080D1E] text-[#f0f0f0] lg:flex-row"
      data-testid="about-page"
    >
      {/* The rail, as every page outside the home page has it. */}
      <PageRail activeDestinationId="about" />

      <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
        <header className="flex items-center justify-between gap-3">
          <h1 className="text-xl font-bold text-slate-100">درباره ما</h1>
          <Link
            href="/"
            data-testid="about-back-btn"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-cyan-400 px-3 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-300"
          >
            بازگشت
          </Link>
        </header>

        <section className="mt-6">
          <h2 className="text-base font-bold text-slate-100">این سایت چیست</h2>
          <p className="mt-2 text-sm leading-7 text-slate-400">
            ChilliChess یک سایت شطرنج آنلاین است: بازی با حریف واقعی، بازی با ربات، پازل
            و آموزش. بازی‌ها روی سرور نگه داشته می‌شوند، پس می‌شود بازی را بست و فردا
            ادامه داد — با همان صفحه شطرنج، همان زمان‌ها و همان امتیازها.
          </p>
          <p className="mt-3 text-sm leading-7 text-slate-400">
            ربات‌ها با Maia بازی می‌کنند؛ یعنی یک مدل شبکه‌ی عصبی که از بازی‌های انسانی
            آموزش دیده، نه یک موتور شطرنج که بهترین حرکت ممکن را حساب می‌کند. برای همین
            ضعیف‌ترند — و به همین دلیل هم قابل‌بازی‌اند.
          </p>
        </section>

        {/* The credits. Kept last because it is the part that answers a legal question
            rather than the one a visitor came here to have read. */}
        <section className="mt-10" data-testid="about-piece-credits">
          <h2 className="text-base font-bold text-slate-100">مهره‌های شطرنج</h2>
          <p className="mt-2 text-sm leading-7 text-slate-400">
            مهره‌های این سایت را ما نکشیده‌ایم. از{' '}
            <a
              href="https://github.com/lichess-org/lila"
              target="_blank"
              rel="noreferrer"
              className="text-cyan-300 underline underline-offset-4 hover:text-cyan-200"
            >
              لیچس
            </a>{' '}
            گرفته شده‌اند — همان ست‌هایی که لیچس استفاده می‌کند. همه‌ی ست‌هایی که اینجا
            آمده‌اند استفاده‌ی تجاری را مجاز می‌کنند؛ نام طراحان و شرط هر لایسنس پایین همین
            صفحه آمده است.
          </p>

          <ul className="mt-4 space-y-3">
            {CREDITED.map((skin) => {
              const license = LICENSE_LINKS[skin.license]
              return (
                <li
                  key={skin.id}
                  className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/40 p-3"
                  data-testid={`about-piece-${skin.id}`}
                >
                  {/* The set's own pieces rather than a swatch: the thing being credited
                      is the artwork, and showing a king's crown is what identifies it. */}
                  <span className="flex shrink-0 gap-0.5" aria-hidden="true">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={pieceImagePath(skin.id, 'wK')}
                      alt=""
                      className="h-7 w-7"
                    />
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={pieceImagePath(skin.id, 'bK')}
                      alt=""
                      className="h-7 w-7"
                    />
                  </span>

                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-bold text-slate-200">{skin.label}</span>
                    <span className="mt-0.5 block text-xs leading-5 text-slate-400">
                      طراح: {skin.credit} —{' '}
                      {license ? (
                        <a
                          href={license.href}
                          target="_blank"
                          rel="noreferrer"
                          className="text-cyan-300 underline underline-offset-4 hover:text-cyan-200"
                        >
                          {license.name}
                        </a>
                      ) : (
                        skin.license
                      )}
                    </span>
                    <span className="mt-0.5 block text-xs leading-5 text-slate-500">
                      {LICENSE_TERMS[skin.license] ?? ''}
                    </span>
                  </span>
                </li>
              )
            })}
          </ul>
        </section>

        {/* The engine and model licences. GPL asks for the licence and the source
            to travel with the binaries served from public/engine and public/models. */}
        <section className="mt-10" data-testid="about-engine-credits">
          <h2 className="text-base font-bold text-slate-100">موتور و مدل هوش مصنوعی</h2>
          <p className="mt-2 text-sm leading-7 text-slate-400">
            ربات‌های تمرینی با مدل Maia بازی می‌کنند و تحلیل سطح بالا و بازی
            ربات‌های قوی‌تر با موتور Stockfish انجام می‌شود. هر دو نرم‌افزار
            آزاد و تحت پروانهٔ GNU GPL منتشر شده‌اند و متن کامل پروانه همراه
            فایل‌هایشان در مخزن سایت (<code className="text-slate-400">public/engine</code> و{' '}
            <code className="text-slate-400">public/models</code>) موجود است.
          </p>
          <ul className="mt-4 space-y-3">
            <li className="rounded-xl border border-slate-800 bg-slate-900/40 p-3">
              <span className="block text-sm font-bold text-slate-200">Maia</span>
              <span className="mt-0.5 block text-xs leading-5 text-slate-400">
                وزن‌های مدل عصبی شطرنج · GPL-3.0-or-later ·{' '}
                <a
                  href="https://github.com/CSSLab/maia-chess"
                  target="_blank"
                  rel="noreferrer"
                  className="text-cyan-300 underline underline-offset-4 hover:text-cyan-200"
                >
                  پروژهٔ Maia
                </a>
              </span>
            </li>
            <li className="rounded-xl border border-slate-800 bg-slate-900/40 p-3">
              <span className="block text-sm font-bold text-slate-200">Stockfish (WebAssembly)</span>
              <span className="mt-0.5 block text-xs leading-5 text-slate-400">
                موتور شطرنج · GPL-3.0 ·{' '}
                <a
                  href="https://github.com/official-stockfish/Stockfish"
                  target="_blank"
                  rel="noreferrer"
                  className="text-cyan-300 underline underline-offset-4 hover:text-cyan-200"
                >
                  Stockfish
                </a>{' '}
                و{' '}
                <a
                  href="https://github.com/nmrugg/stockfish.js"
                  target="_blank"
                  rel="noreferrer"
                  className="text-cyan-300 underline underline-offset-4 hover:text-cyan-200"
                >
                  نسخهٔ WASM
                </a>
              </span>
            </li>
          </ul>
        </section>

        <footer className="mt-10 border-t border-slate-800 pt-5 text-xs leading-6 text-slate-500">
          <p>© ۱۴۰۵ ChilliChess</p>
          <p className="mt-1">
            متن کامل اعتبارها در فایل{' '}
            <code className="text-slate-400">public/chess/pieces/ATTRIBUTIONS.md</code> در
            مخزن سایت موجود است.
          </p>
        </footer>
      </div>
    </main>
  )
}