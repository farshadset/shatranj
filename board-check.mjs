/**
 * Looks at the board the review renders, rather than at whether the page loaded.
 *
 * A screenshot of the review after the deciding-move fix showed a correct board with no
 * pieces on it at all: the squares, the colours and the highlighted destination of the
 * final move were all right, and every piece was missing. The move list rendered, so
 * "the review works" would have been the wrong conclusion to draw from a page-level
 * check, and this dumps what the board actually holds.
 */
import { chromium } from 'playwright'

const BASE = 'https://www.chillichess.ir'

const roomId = process.argv[2]
const token = process.argv[3]

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } })
const page = await context.newPage()

const errors = []
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))

// The token is the seat's own, put where the room page leaves it, so the request the
// review makes is the same one a player returning to their game makes.
await page.addInitScript(
  ([room, value]) => {
    window.localStorage.setItem(
      'realtime-chess-session',
      JSON.stringify({ roomId: room, session: { token: value } })
    )
  },
  [roomId, token]
)

await page.goto(`${BASE}/analysis?room=${roomId}`, { waitUntil: 'domcontentloaded' })
await page.getByTestId('analysis-move-list').waitFor({ timeout: 90_000 })

// Every square and whatever the page put on it.
const squares = await page.evaluate(() =>
  [...document.querySelectorAll('[data-testid^="chess-square-"]')].map((el) => ({
    square: el.getAttribute('data-testid')?.replace('chess-square-', '') ?? '',
    pieces: el.querySelectorAll('[data-piece], img, svg').length,
    html: (el.innerHTML ?? '').trim().slice(0, 80)
  }))
)

const occupied = squares.filter((s) => s.pieces > 0)
console.log(`squares rendered: ${squares.length}`)
console.log(`squares holding a piece: ${occupied.length}`)
if (occupied.length) {
  for (const s of occupied.slice(0, 6)) console.log(`  ${s.square}: ${s.html.replace(/\s+/g, ' ')}`)
} else {
  console.log('  the board is empty')
  const withHtml = squares.filter((s) => s.html.length > 0)
  console.log(`  squares with any markup at all: ${withHtml.length}`)
}

// Where the position comes from, read out of the page rather than recomputed here.
const boardInfo = await page.evaluate(() => {
  const board = document.querySelector('[data-testid^="chess-square-"]')?.parentElement
  return {
    boardHtmlStart: (board?.innerHTML ?? '').slice(0, 200),
    pieceNodes: document.querySelectorAll('[data-piece]').length,
    images: document.querySelectorAll('img').length
  }
})
console.log('piece nodes:', boardInfo.pieceNodes, '| images on page:', boardInfo.images)

if (errors.length) {
  console.log(`console errors: ${errors.length}`)
  for (const e of errors.slice(0, 5)) console.log(`  ${e.slice(0, 220)}`)
} else {
  console.log('no console errors')
}

await page.screenshot({ path: '/tmp/board-check.png', fullPage: false })
console.log('screenshot written to /tmp/board-check.png')
await browser.close()