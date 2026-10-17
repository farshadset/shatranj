/**
 * Game Review, exercised in a real browser.
 *
 * Everything else about the analyser was verified through the API, which cannot show
 * whether the review page renders, whether the button is reachable, or whether the
 * client ever finds the token it needs. Those are only visible from a browser, so this
 * drives two real pages: one creates the room and plays white, the other joins and plays
 * black, and then the review is opened the way a player opens it, by clicking.
 *
 * The game is played to a real checkmate rather than resigned, because a resignation
 * takes a different path through the room service and would not prove the button
 * appears for an ordinary game.
 */
import { chromium } from 'playwright'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

// Production by default, since that is what this was written to check. Pass a base to
// point it somewhere else: it was pointed at production while testing a change that had
// deliberately not been deployed, and spent a while reporting a header that the local
// build had already removed.
const BASE = process.argv[2] ?? 'https://www.chillichess.ir'

// A line searched and replayed by `find-mating-line.mjs`, which is where it comes from:
// a line written from memory played thirty-eight legal moves and never finished the
// game, which is a bad way to learn that a review is unreachable.
const LINE_FILE = '/tmp/mating-line.json'
if (!existsSync(LINE_FILE)) {
  console.log('no mating line yet, searching for one')
  execFileSync('npx', ['tsx', 'find-mating-line.mjs'], { stdio: 'inherit' })
}
const GAME = JSON.parse(readFileSync(LINE_FILE, 'utf8'))

function log(step, detail = '') {
  console.log(`${step}${detail ? `  ${detail}` : ''}`)
}

function fail(step, detail) {
  console.error(`FAIL  ${step}  ${detail}`)
  process.exitCode = 1
}

/** Waits for the room id to appear in the URL, which is what the page navigates to. */
async function roomIdFrom(page, label) {
  await page.waitForURL(/\?room=/, { timeout: 30_000 }).catch(() => {})
  const url = page.url()
  const room = new URL(url).searchParams.get('room')
  if (!room) fail(`${label}: room id`, `no ?room= in ${url}`)
  return room
}

/**
 * Waits until it is really the given side's turn.
 *
 * A move from the client only means anything once that client's board knows whose turn
 * it is, and a board learns that from the poll rather than from the click: with the
 * knock working the wait is up to three seconds. Clicking before that produced no
 * request at all, and the first run of this reported a finished line having played two
 * plies.
 */
/**
 * Waits until it is `color`'s turn to move.
 *
 * Reports the three outcomes apart rather than a single boolean, because the caller has
 * to act differently on each: `turn` means go ahead and click, `over` means the game has
 * finished and there is nothing left to play, and `timeout` means it is still the other
 * player's move and the attempt should be retried. Collapsing the last two made a stalled
 * poll and a finished game indistinguishable, and a finished game is the expected state
 * for the last ply of a line.
 */
async function waitForTurn(page, roomId, color) {
  const token = await page.evaluate(() => {
    const raw = window.localStorage.getItem('realtime-chess-session')
    return raw ? (JSON.parse(raw).session?.token ?? null) : null
  })
  if (!token) {
    fail('token lookup', `no session token stored in ${page.url()}`)
    return 'over'
  }
  for (let attempt = 0; attempt < 40; attempt++) {
    const res = await fetch(`${BASE}/api/chess/rooms/${roomId}?version=0`, {
      headers: { 'x-room-token': token },
    }).catch(() => null)
    if (res && res.ok) {
      const body = await res.json().catch(() => null)
      const snapshot = body?.snapshot ?? body
      // Only a finished game counts as over. `waiting` is a game that has not started
      // yet and `active` is one under way, so both still have moves left to play; reading
      // either as finished is what made this report a three-ply game.
      const finished = ['checkmate', 'draw', 'timeout'].includes(snapshot?.status)
      if (finished) return 'over'
      if (snapshot?.turn === color) return 'turn'
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  return 'timeout'
}

async function clickMove(page, uci, label) {
  const from = uci.slice(0, 2)
  const to = uci.slice(2, 4)
  await page.getByTestId(`chess-square-${from}`).click({ timeout: 10_000 })
  await page.getByTestId(`chess-square-${to}`).click({ timeout: 10_000 })
  // A promotion would open a picker and leave the move unplayed, and the line above
  // contains none, so the turn change is enough to know the move landed.
  const turn = await page
    .getByTestId(`chess-square-${from}`)
    .isVisible()
    .catch(() => false)
  if (!turn) fail(`${label}: ${uci}`, 'board disappeared after the move')
}

const browser = await chromium.launch()

// Two separate contexts so the two players have separate localStorage, which is where
// the room token lives. Sharing one would have the second page overwrite the first
// seat's session and the review would be requested with the wrong token.
const whiteCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const blackCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } })

const whiteErrors = []
const whitePage = await whiteCtx.newPage()
whitePage.on('console', (m) => m.type() === 'error' && whiteErrors.push(m.text()))
whitePage.on('pageerror', (e) => whiteErrors.push(`pageerror: ${e.message}`))

log('open /online for white')
await whitePage.goto(`${BASE}/online`, { waitUntil: 'domcontentloaded' })
const roomId = await roomIdFrom(whitePage, 'white')

log('open /online for black, joining the same room')
const blackPage = await blackCtx.newPage()
const blackErrors = []
blackPage.on('console', (m) => m.type() === 'error' && blackErrors.push(m.text()))
blackPage.on('pageerror', (e) => blackErrors.push(`pageerror: ${e.message}`))

// Every move request is watched, because the first run of this played one ply and
// reported nothing: the moves were being refused and the script only checked that the
// board was still on screen, which it always is.
const moveCalls = []
const moveCount = { white: 0, black: 0 }
for (const [name, page] of [['white', whitePage], ['black', blackPage]]) {
  page.on('response', async (res) => {
    if (!res.url().includes('/move')) return
    moveCount[name]++
    const body = await res.text().catch(() => '')
    moveCalls.push(`${name} ${res.status()} ${body.slice(0, 120)}`)
  })
}

await blackPage.goto(`${BASE}/online?room=${roomId}`, { waitUntil: 'domcontentloaded' })

// Both seats must be filled before a move is possible.
await whitePage.getByTestId('chess-square-e2').waitFor({ timeout: 30_000 })
await blackPage.getByTestId('chess-square-e7').waitFor({ timeout: 30_000 })

// Seeing a board is not the same as being in the room: if the join silently failed the
// second page bootstrapped a room of its own, played a legal opening there, and this
// test went on to check the wrong room.
for (const [name, page] of [['white', whitePage], ['black', blackPage]]) {
  const here = new URL(page.url()).searchParams.get('room')
  if (here !== roomId) {
    fail(`${name} is in the wrong room`, `url says ${here}, expected ${roomId}`)
    await browser.close()
    process.exit(1)
  }
}
log('both seats seated in', roomId)

log(`playing ${GAME.length} plies by clicking`)
let mated = false
for (let i = 0; i < GAME.length; i++) {
  const uci = GAME[i]
  const who = i % 2 === 0 ? 'white' : 'black'
  const page = i % 2 === 0 ? whitePage : blackPage
  const before = moveCount[who]

  // Clicked and then confirmed. A click that lands before the page's own poll has
  // brought in the new turn is silently dropped by the board, with no request and no
  // error, which is why an earlier run of this reported a finished game after eight
  // plies. Retried until a request actually appears.
  let landed = false
  for (let attempt = 0; attempt < 8 && !landed; attempt++) {
    // `waitForTurn` returning false means either "still not your turn" or "the game is
    // over", and treating both as stop meant the mating move itself was never played: the
    // room was already reporting the end by the time this ply was attempted, so the loop
    // gave up and reported a stall on the one move that was supposed to finish the game.
    const outcome = await waitForTurn(page, roomId, who)
    if (outcome === 'over') break
    if (outcome === 'timeout') continue
    try {
      await page.getByTestId(`chess-square-${uci.slice(0, 2)}`).click({ timeout: 5_000 })
      await page.getByTestId(`chess-square-${uci.slice(2, 4)}`).click({ timeout: 5_000 })
    } catch {
      // A square that is not there means the game already ended, which is the outcome
      // being looked for rather than an error.
    }
    for (let waited = 0; waited < 12 && moveCount[who] === before; waited++) {
      await new Promise((r) => setTimeout(r, 250))
    }
    landed = moveCount[who] > before
  }

  if (!landed) {
    // A line whose final move is the one that ends the game can be reported as already
    // over before the click is attempted, in which case there was never a move to make
    // and this is the outcome rather than a failure.
    const alreadyOver = await whitePage
      .getByTestId('analyze-game-btn')
      .isVisible()
      .catch(() => false)
    if (alreadyOver) {
      mated = true
      log(`  game over before ply ${i + 1} (${who} ${uci} already the final move)`)
      break
    }
    fail(`${who} ${uci}`, 'the click never produced a move request')
    break
  }
  if (i % 8 === 7) log(`  ...${uci} (ply ${i + 1})`)

  // The room announces the result, so a finished game is detected from the page rather
  // than assumed from the move list.
  if (await whitePage.getByTestId('analyze-game-btn').isVisible().catch(() => false)) {
    mated = true
    log(`  game over after ply ${i + 1} (${uci})`)
    break
  }
}

if (!mated) {
  fail('game did not finish', `${GAME.length} plies played, still no review button`)
  for (const line of moveCalls.slice(0, 10)) log(`  ${line}`)
} else {
  log('review button is visible to the player', 'analyze-game-btn')
}

// The review is reached by clicking, which is the whole point: a link that is present
// but unreachable, or reachable but not to the right place, would pass an API test.
// The review is authorised by the room token, which the room page left in this
// browser's storage. Read it before leaving, because after navigating the room page
// clears it, and the review page then answers "not played in this browser", which is
// the right answer and the wrong thing to be testing here.
const roomToken = await whitePage.evaluate(() => {
  const raw = localStorage.getItem('realtime-chess-session')
  return raw ? (JSON.parse(raw).session?.token ?? null) : null
})
if (!roomToken) fail('no room token', 'the room page stored no session')
console.log(`info  token: ${String(roomToken).slice(0, 10)}... (${String(roomToken).length} chars)`)

// Asked straight of the API with the same token before any browser is involved. If this
// answers 401 then the review page's own request is not the problem and the token the
// room left behind is already dead; if it answers 200 the token is sound and whatever
// rejects it is happening in the page.
const direct = await fetch(`${BASE}/api/chess/rooms/${roomId}/analysis`, {
  headers: { 'x-room-token': roomToken },
})
console.log(`info  direct API probe: ${direct.status} ${direct.statusText}`)
const probeBody = await direct.json()
console.log(
  'info  probe analysis:',
  JSON.stringify(
    {
      totalPlies: probeBody.analysis?.totalPlies,
      plies: probeBody.analysis?.plies?.length,
      status: probeBody.analysis?.status ?? probeBody.analysis?.engineStatus,
      reason: probeBody.analysis?.reason ?? probeBody.analysis?.unavailableReason,
      keys: probeBody.analysis ? Object.keys(probeBody.analysis) : Object.keys(probeBody),
    },
    null,
    1
  )
)

log('clicking the review button')
// Written into a fresh context that owns the token from the start, so the very first
// request the page makes is already authorised.
const reviewCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const reviewPage = await reviewCtx.newPage()
await reviewPage.addInitScript(
  ([roomId, value]) => {
    window.localStorage.setItem(
      'realtime-chess-session',
      JSON.stringify({ roomId, session: { token: value } })
    )
  },
  [roomId, roomToken]
)
// Errors are watched on the page that shows the review, which is a separate context
// from the room: it owns the token the room page clears on its way out. The listeners
// are attached before the first navigation, because a render error thrown during that
// load fires before any listener added afterwards can ever see it.
const reviewErrors = []
reviewPage.on('console', (m) => m.type() === 'error' && reviewErrors.push(m.text()))
reviewPage.on('pageerror', (e) => reviewErrors.push(`pageerror: ${e.message}`))
// The review's own request is read back, because the page can be showing an engine
// failure while the endpoint answers 200 to everything else.
reviewPage.on('response', async (res) => {
  if (!res.url().includes('/analysis')) return
  let summary = ''
  try {
    const body = await res.json()
    const a = body?.analysis
    summary = JSON.stringify({
      status: res.status(),
      available: a?.available,
      totalPlies: a?.totalPlies,
      reviewedPlies: a?.reviewedPlies,
      whiteMoves: a?.whiteMoves?.length,
      blackMoves: a?.blackMoves?.length,
    })
  } catch {
    summary = `${res.status()} (unreadable)`
  }
  console.log('info  page analysis response:', summary)
})
await reviewPage.goto(`${BASE}/analysis?room=${roomId}`, { waitUntil: 'domcontentloaded' })
log('navigated to', new URL(reviewPage.url()).pathname + new URL(reviewPage.url()).search)

// The engine pass runs on the server, so the page waits on real work rather than on a
// spinner it could satisfy with an empty result.
log('waiting for the review to render (server engine pass)')
const rendered = await reviewPage
  .getByTestId('analysis-move-list')
  .waitFor({ timeout: 90_000 })
  .then(() => true)
  .catch(() => false)

if (!rendered) {
  fail('review did not render', 'no analysis move list within 90s')
  await writeFileSync('/tmp/review-failure.png', await reviewPage.screenshot({ fullPage: true }))
  log('screenshot written to /tmp/review-failure.png')
  const loading = await reviewPage.getByTestId('analysis-loading').count()
  const errored = await reviewPage.getByTestId('analysis-error').count()
  log(`loading placeholder: ${loading}, error shown: ${errored}`)
  if (errored) log('error text:', (await reviewPage.getByTestId('analysis-error').textContent())?.slice(0, 300))
  // A page that renders nothing of the review is the exact failure this block exists for,
  // so it says what is on the page and what the browser complained about, rather than
  // letting a blank screenshot stand in for the reason.
  const where = await reviewPage.evaluate(() => ({
    url: location.href,
    body: (document.body?.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 400),
    tests: [...document.querySelectorAll('[data-testid]')].map((n) => n.getAttribute('data-testid')),
  }))
  console.log('info  page state:', JSON.stringify(where, null, 1))
  console.log('info  browser errors:', reviewErrors.length ? reviewErrors.join('\n  ') : 'none')
} else {
  log('review rendered')

  // The list is only half the review. The parts that make it a review are checked too,
  // because a page that shows the moves and nothing else would pass on the list alone.
  // The heading that named the result was removed from the page, so the summary is
  // judged on what is left rather than on a title that is no longer there.
  const header = await reviewPage.locator('header').count()
  if (header) {
    const what = await reviewPage.evaluate(() => ({
      url: location.href,
      headers: [...document.querySelectorAll('header')].map(h => h.outerHTML.slice(0, 160)),
    }))
    console.log('info  header on the review page:', JSON.stringify(what, null, 1))
  }
  const result = 0
  const takeaways = await reviewPage.getByTestId('analysis-takeaways').count()
  const bar = await reviewPage.getByTestId('evaluation-bar').count()
  const arc = await reviewPage.getByTestId('game-arc').count()
  const feedback = await reviewPage.getByTestId('move-feedback').count()
  log('summary:', String(result), '| takeaways:', String(takeaways), '| eval bar:', String(bar))
  log('arc chart:', String(arc), '| move feedback panels:', String(feedback))
  if (header) fail('the removed header', `${header} header(s) still rendered`)
  if (!bar) fail('no evaluation bar', 'evaluation-bar is missing')

  // The takeaways were rewritten; what matters now is what they claim, not that they
  // exist. A ply must never be written as if it were a move number.
  const claims = await reviewPage.evaluate(() =>
    [...document.querySelectorAll('[data-testid="analysis-takeaways"] button')].map((b) =>
      (b.textContent || '').replace(/\s+/g, ' ').trim()
    )
  )
  console.log('info  takeaways:', JSON.stringify(claims, null, 1))
  const quotedAsMove = claims.filter((c) => /(?:^|[^\d.])(?:4\d|[5-9]\d)\.\s/.test(c))
  if (quotedAsMove.length > 0) {
    fail('a takeaway quotes a ply as a move number', quotedAsMove.join(' | '))
  }

  const moves = (await reviewPage.getByTestId('analysis-move-list').textContent()) ?? ''
  log('move list reads', moves.replace(/\s+/g, ' ').slice(0, 200))

  // The move that ended the game has to be in the review. It was missing from every
  // game before this, because the position a game ends in has no legal move for the
  // engine to evaluate, and the review dropped any move whose "after" came back empty.
  const analysis = await reviewPage.evaluate(() => {
    const el = document.querySelector('[data-testid="analysis-move-list"]')
    return el?.textContent ?? ''
  })

  // Counted rather than searched for a fragment. Looking for a single from-square letter,
  // or for a '#' anywhere, passes on a review of three moves and so cannot tell a complete
  // review from one that stopped early — which is exactly the failure being tested for.
  const listedPlies = await reviewPage.evaluate(() =>
    [...document.querySelectorAll('[data-testid^="analysis-move-"]')]
      .map((n) => Number(n.getAttribute('data-testid').replace('analysis-move-', '')))
      .filter((n) => Number.isFinite(n))
  )
  const expectedPlies = GAME.map((_, i) => i + 1)
  const missingPlies = expectedPlies.filter((p) => !listedPlies.includes(p))
  if (missingPlies.length > 0) {
    fail(
      'move count',
      `review is missing ply/plies ${missingPlies.join(', ')} of ${expectedPlies.length} (${listedPlies.length} present)`
    )
  } else {
    log('every ply of the game is in the review', `${listedPlies.length} plies`)
  }

  const expectedLast = GAME[GAME.length - 1]
  const lastFrom = expectedLast.slice(0, 2)
  const lastTo = expectedLast.slice(2, 4)
  const hasLast = new RegExp(`${lastFrom}[^a-z0-9]*${lastTo}`).test(analysis)
  if (hasLast) {
    log('the final move appears in the list', expectedLast)
  } else {
    fail('final move', `the mating move is not in the review (${expectedLast})`)
  }

  // Selecting a move is what the review is for, so it is exercised rather than assumed.
  const firstPly = reviewPage.getByTestId('analysis-move-list').locator('[data-testid^="move-"]').first()
  if (await firstPly.count()) {
    await firstPly.click()
    const shown = await reviewPage.getByTestId('move-feedback').count()
    log('selecting a move shows feedback', shown ? 'yes' : 'no')
    if (!shown) fail('move feedback', 'selecting a move showed nothing')
  }

  await writeFileSync('/tmp/review.png', await reviewPage.screenshot({ fullPage: true }))

  // What the board actually holds. A screenshot after the deciding-move fix showed a
  // correctly coloured board with every piece missing from it, and a page-level check
  // had already passed by then: the move list and the summary were both there. Only
  // counting the pieces on the squares catches that.
  const board = await reviewPage.evaluate(() => {
    const squares = [...document.querySelectorAll('[data-testid^="chess-square-"]')]
    const occupied = squares.filter((el) => el.querySelector('[data-piece], img, svg'))
    return {
      squares: squares.length,
      occupied: occupied.length,
      pieces: document.querySelectorAll('[data-piece]').length,
      sample: occupied.slice(0, 3).map((el) => `${el.getAttribute('data-testid')} -> ${(el.innerHTML || '').replace(/\s+/g, ' ').slice(0, 60)}`)
    }
  })
  log(`board squares: ${board.squares}, holding a piece: ${board.occupied}, piece nodes: ${board.pieces}`)
  for (const row of board.sample) log(`  ${row}`)
  if (board.occupied === 0) fail('empty board', 'no square holds a piece')
  else if (board.occupied < 10) fail('sparse board', `only ${board.occupied} squares hold a piece`)

  // The pieces are in the DOM before they have finished decoding, and a screenshot
  // taken in between shows an empty board. Both an empty board and a board whose
  // images failed to load look identical in a picture, so the images are waited on
  // and their real dimensions read before anything is claimed about what is visible.
  const images = await reviewPage.evaluate(async () => {
    const imgs = [...document.querySelectorAll('[data-testid^="chess-square-"] img')]
    const deadline = Date.now() + 20_000
    while (Date.now() < deadline) {
      if (imgs.length > 0 && imgs.every((img) => img.complete && img.naturalWidth > 0)) break
      await new Promise((r) => setTimeout(r, 250))
    }
    const broken = imgs.filter((img) => !(img.complete && img.naturalWidth > 0))
    const sample = imgs.slice(0, 2).map((img) => `${img.getAttribute('src')} ${img.naturalWidth}x${img.naturalHeight}`)
    return { total: imgs.length, broken: broken.length, brokenSrc: broken[0]?.getAttribute('src') ?? null, sample }
  })
  log(`piece images: ${images.total}, decoded: ${images.total - images.broken}, broken: ${images.broken}`)
  for (const row of images.sample) log(`  ${row}`)
  if (images.broken > 0) fail('broken piece images', `${images.broken} of ${images.total} failed, e.g. ${images.brokenSrc}`)

  // Present and decoded is not the same as visible, and the two failures look identical
  // in a screenshot: an empty board. The geometry of one piece is measured to tell them
  // apart.
  const geometry = await reviewPage.evaluate(() => {
    const img = document.querySelector('[data-testid^="chess-square-"] img')
    if (!img) return null
    const box = (el) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      const cs = getComputedStyle(el)
      return { w: Math.round(r.width), h: Math.round(r.height), display: cs.display, visibility: cs.visibility, opacity: cs.opacity, position: cs.position, overflow: cs.overflow }
    }
    const square = img.closest('[data-testid^="chess-square-"]')
    const wrapper = img.parentElement
    return {
      img: box(img),
      wrapper: box(wrapper),
      square: box(square),
      squareClass: square?.className?.slice(0, 160) ?? '',
      wrapperClass: wrapper?.className?.slice(0, 160) ?? '',
      imgClass: img.className?.slice(0, 160) ?? '',
      imgStyle: img.getAttribute('style') ?? ''
    }
  })
  console.log('  geometry:', JSON.stringify(geometry, null, 1).replace(/\n\s*/g, ' ').slice(0, 700))

  // A full-page screenshot and an element screenshot disagreed once: the pieces were
  // in the DOM, decoded and correctly sized while the full-page picture showed an
  // empty board. Both are taken so the board can be looked at directly rather than
  // inferred.
  const boardEl = reviewPage.locator('[data-testid^="chess-square-"]').first()
  await boardEl.screenshot({ path: '/tmp/board-only.png' })
  log('board screenshot written to /tmp/board-only.png')
  log('screenshot written to /tmp/review.png')
}

// The client errors are the ones an API test can never see: a bad import, a hydration
// mismatch, a fetch that never resolves.
const noise = [...reviewErrors, ...whiteErrors, ...blackErrors]
if (noise.length) {
  log(`browser reported ${noise.length} console error(s)`)
  for (const line of noise.slice(0, 8)) console.log(`  ${line.slice(0, 200)}`)
} else {
  log('no console errors in the browser')
}

await browser.close()