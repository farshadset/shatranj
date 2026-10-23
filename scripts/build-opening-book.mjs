/**
 * Builds the opening book the review uses to label theory moves.
 *
 * Reads the per-ECO-letter TSV files from the lichess chess-openings data (each row is
 * `eco<TAB>name<TAB>pgn`), replays every one of those lines with chess.js, and writes
 * a position -> legal-in-theory-moves table.
 *
 * The output is a generated module, not a runtime download: the review has to answer
 * "was this move theory?" on the server with no network, and a 400KB table of positions
 * is cheaper than a request that can fail.
 *
 *   node scripts/build-opening-book.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { Chess } from 'chess.js'

const SOURCE = 'https://raw.githubusercontent.com/lichess-org/chess-openings/master'
const LETTERS = ['a', 'b', 'c', 'd', 'e']
/** Plies past this are theory only for a very unusual game, and the table stops. */
const MAX_PLY = 20

/** The position itself: board, side, castling, en passant. Never the clocks. */
const positionKey = (fen) => fen.split(' ').slice(0, 4).join(' ')

async function fetchEco(letter) {
  const response = await fetch(`${SOURCE}/${letter}.tsv`)
  if (!response.ok) throw new Error(`${letter}.tsv: ${response.status}`)
  return response.text()
}

const rows = []
for (const letter of LETTERS) {
  const text = await fetchEco(letter)
  for (const line of text.split('\n').slice(1)) {
    if (!line.trim()) continue
    const [eco, name, pgn] = line.split('\t')
    if (!pgn) continue
    rows.push({ eco, name, pgn })
  }
}

const book = new Map()
for (const { pgn } of rows) {
  const tokens = pgn
    .replace(/[?!]+/g, '')
    .replace(/\d+\.+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  const chess = new Chess()
  let ply = 0
  for (const san of tokens) {
    if (!/^[NBRQKOa-hx]/.test(san)) continue
    if (ply >= MAX_PLY) break
    const before = positionKey(chess.fen())
    let move
    try {
      move = chess.move(san)
    } catch {
      break
    }
    const uci = `${move.from}${move.to}${move.promotion ?? ''}`
    if (!book.has(before)) book.set(before, new Set())
    book.get(before).add(uci)
    ply += 1
  }
}

const entries = [...book.entries()]
  .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  .map(([key, moves]) => `${key}|${[...moves].sort().join(',')}`)

const source = `/**
 * GENERATED FILE - do not edit. Run \`node scripts/build-opening-book.mjs\` to rebuild.
 *
 * One line per position the book knows: the position, then the moves theory actually
 * continues with, as UCI. Positions are the first four fields of a FEN, so no clocks.
 *
 * ${book.size} positions from ${rows.length} opening lines, up to ${MAX_PLY} plies.
 */
const OPENING_BOOK_SOURCE = \`${entries.join('\n')}\`

export default OPENING_BOOK_SOURCE
`

writeFileSync(new URL('../src/lib/chess/anti-cheat/opening-book-data.ts', import.meta.url), source)
console.log(`wrote ${book.size} positions from ${rows.length} lines`)
