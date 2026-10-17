/**
 * Drawn portraits for the rungs of the bot ladder that name no one.
 *
 * The ladder names real players only between 2600 and 2900, because that is the
 * only part of it where there are real players to name. Every other rung needs a
 * face, and a face is most of what makes a card read as a person rather than a
 * row of numbers.
 *
 * ## Why drawn rather than drawn-at-random
 *
 * Each portrait is derived from its rung's rating, so a rung always has the same
 * face. That matters more than it might seem: a player who loses to «بازیکن آخر
 * هفته» and comes back later should be facing the same opponent, and a portrait
 * that changed between visits would make the ladder feel like it was shuffling
 * the deck. It also means the set has to be legible at 40 distinct values rather
 * than looking like noise.
 *
 * ## What it is made of
 *
 * Three things, all chosen from the rating so that neighbours look like
 * neighbours: a hue that walks the spectrum as the ladder rises, a face shape, and
 * one of a handful of chess pieces worn as a badge. There is deliberately no
 * randomness beyond that — the generator is a pure function of the rating, so it
 * can be written out to a file and committed like any other asset.
 *
 * ## Why it is a script and not runtime code
 *
 * These are committed SVGs, drawn once and served as files, rather than a
 * component that builds one per render. A generated face is identical every time,
 * so there is nothing to gain from making it per-render, and a file can be cached,
 * indexed and checked into the repository.
 *
 * Run `npm run bot:faces` after changing anything here.
 */

import { execFile } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { promisify } from 'node:util'

import { BOT_TIERS } from '../src/lib/chess/bot-ladder.ts'

const run = promisify(execFile)

const OUT_DIR = resolve(process.cwd(), 'public/bot-faces')
const SIZE = 320

/** The chess pieces available as a badge, as SVG path data in a 45×45 box. */
const BADGES = {
  // The cburnett set the board already uses, inlined rather than referenced: an
  // SVG in an <img> cannot load an external sprite without a second request.
  pawn: 'M 22.5 9 C 20.29 9 18.5 10.79 18.5 13 C 18.5 13.89 18.79 14.71 19.28 15.38 C 17.33 16.5 16 18.59 16 21 C 16 23.03 16.94 24.84 18.41 26.03 C 15.41 27.09 11 31.58 11 39.5 L 11 40.5 L 34 40.5 L 34 39.5 C 34 31.58 29.59 27.09 26.59 26.03 C 28.06 24.84 29 23.03 29 21 C 29 18.59 27.67 16.5 25.72 15.38 C 26.21 14.71 26.5 13.89 26.5 13 C 26.5 10.79 24.71 9 22.5 9 z',
  knight:
    'M 22 10 C 32.5 11 38.5 18 38 39 L 15 39 L 15 30 C 15 26 18.5 22.5 22 10 z M 19 24 C 17.5 23 16 23.5 16 25.5 C 16 27.5 17.5 28.5 19 28 C 20.5 27.5 20.5 25 19 24 z M 25 21 C 23.5 20 22 20.5 22 22.5 C 22 24.5 23.5 25.5 25 25 C 26.5 24.5 26.5 22 25 21 z',
  bishop:
    'M 9 36 C 15 40 30 40 36 36 C 38.5 34.5 39 31 39 28 L 6 28 C 6 31 6.5 34.5 9 36 z M 22.5 15 C 24.99 15 27 17.01 27 19.5 C 27 21.09 26.03 22.5 24.5 23.45 C 26.5 24.63 28 27.14 28 30 L 17 30 C 17 27.14 18.5 24.63 20.5 23.45 C 18.97 22.5 18 21.09 18 19.5 C 18 17.01 20.01 15 22.5 15 z',
  rook: 'M 9 39 L 36 39 L 36 42 L 9 42 L 9 39 z M 12 36 L 33 36 L 33 39 L 12 39 L 12 36 z M 11 14 L 38 14 L 38 17 L 11 17 L 11 14 z M 13 17 L 16 17 L 16 36 L 13 36 L 13 17 z M 20.5 17 L 23.5 17 L 23.5 36 L 20.5 36 L 20.5 17 z M 28 17 L 31 17 L 31 36 L 28 36 L 28 17 z',
  queen:
    'M 9 26 C 12 26 13.5 27.5 16 27.5 C 18.5 27.5 19.5 26 22.5 26 C 25.5 26 26.5 27.5 29 27.5 C 31.5 27.5 33 26 36 26 L 38.5 13 L 31 25 L 27.19 15.23 L 29.5 10 L 23.44 17.29 L 22.5 9 L 21.56 17.29 L 15.5 10 L 17.81 15.23 L 14 25 L 6.5 13 L 11 26 z',
  king:
    'M 22.5 8 L 24.5 14 L 30.5 14 L 30.5 16 L 25.5 16 L 28 28 L 32 28 L 32 30 L 13 30 L 13 28 L 17 28 L 19.5 16 L 14.5 16 L 14.5 14 L 20.5 14 L 22.5 8 z M 9 30 L 36 30 L 36 33 L 9 33 L 9 30 z M 10 35 L 35 35 L 35 40 L 10 40 L 10 35 z',
}

/** Which badge a rating gets. Six bands, so neighbouring rungs often share one. */
function badgeFor(rating) {
  const keys = Object.keys(BADGES)
  const index = Math.min(keys.length - 1, Math.floor((rating - 300) / 600))
  return keys[Math.max(0, index)]
}

/**
 * A hue for a rating.
 *
 * The ramp runs from a cold blue at the bottom of the ladder to a hot amber at the
 * top, through teal and green on the way. HSL rather than a hand-written palette
 * because the ladder has thirty-six rungs and the point is that the ramp reads as
 * strength at a glance, which thirty-six hand-picked colours cannot do.
 */
function hueFor(rating) {
  const t = (rating - 300) / (3800 - 300)
  // 215 (blue) -> 165 (teal) -> 95 (green) -> 35 (amber), eased so the middle of
  // the ladder does not all land on one green.
  const eased = t * t * (3 - 2 * t)
  return 215 - eased * 180
}

/**
 * The portrait for a rating, as an SVG string.
 *
 * A pure function of the rating, which is what makes the output worth committing:
 * the same rung always produces the same file, so regenerating produces no diff
 * unless the design changed.
 */
export function portraitSvg(rating) {
  const hue = hueFor(rating)
  const badge = badgeFor(rating)
  const background = `hsl(${hue} 42% 16%)`
  const rim = `hsl(${hue} 58% 46%)`
  const skin = `hsl(${hue} 26% 78%)`
  const ink = `hsl(${hue} 70% 88%)`

  // Three silhouettes rather than one, so two rungs a hundred apart do not look
  // like the same person at a different colour.
  const shape = Math.floor(rating / 100) % 3
  const face =
    shape === 0
      ? '<circle cx="160" cy="146" r="62" />'
      : shape === 1
        ? '<rect x="98" y="84" width="124" height="124" rx="60" />'
        : `<path d="M160 82 C206 82 226 116 226 150 C226 186 200 214 160 214 C120 214 94 186 94 150 C94 116 114 82 160 82 Z" />`

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320" width="${SIZE}" height="${SIZE}" role="img">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${background}" />
      <stop offset="1" stop-color="hsl(${hue} 42% 10%)" />
    </linearGradient>
  </defs>
  <rect width="320" height="320" fill="url(#bg)" />
  <circle cx="160" cy="160" r="150" fill="none" stroke="${rim}" stroke-width="4" opacity="0.55" />
  <path d="M60 320 C60 246 105 218 160 218 C215 218 260 246 260 320 Z" fill="${skin}" opacity="0.35" />
  <g fill="${skin}">${face}</g>
  <g transform="translate(132 236) scale(1.2)" fill="${ink}">
    <path d="${BADGES[badge]}" />
  </g>
</svg>
`
}

await mkdir(OUT_DIR, { recursive: true })

let written = 0
for (const tier of BOT_TIERS) {
  // A rung with a photograph must not also get a drawn one, or the file this
  // writes would sit next to the real portrait and quietly take its name.
  if (tier.face) continue
  await writeFile(resolve(OUT_DIR, `${tier.rating}.svg`), portraitSvg(tier.rating), 'utf8')
  written += 1
}

console.log(`wrote ${written} portraits to public/bot-faces`)