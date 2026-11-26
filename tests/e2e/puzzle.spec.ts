import { test, expect, type Page, type APIRequestContext } from '@playwright/test'
import { Chess } from 'chess.js'
import puzzlesDatabase from '@/data/puzzles.json'
import { ratingWindow } from '@/lib/chess/puzzle-selection'
import { gameIdFromUrl, mainlineSanMoves, movesToFen, plyOfFen } from '@/lib/chess/puzzle-game-history'
import { DEFAULT_PUZZLE_RATING } from '@/lib/chess/puzzle-glicko'

/** The opening position, which is as far back as a game can be asked to go. */
const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

/** The same game one half-move in, which is a position a game has to reach. */
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1'

interface Puzzle {
  id: string
  fen: string
  moves: string[]
  rating: number
  ratingDeviation?: number
  solverColor: 'w' | 'b'
  themes: string[]
  gameUrl: string
}

const puzzles = puzzlesDatabase.puzzles as Puzzle[]

/**
 * Lichess stores the puzzle position *before* the opponent's move, and the UCI
 * line starts with that opponent move. The solver therefore faces the position
 * after moves[0], and their own moves are the odd-indexed entries.
 */
const positionSolverFaces = (puzzle: Puzzle, solverMovesAlreadyPlayed = 0): Chess => {
  const chess = new Chess(puzzle.fen)
  chess.move(puzzle.moves[0])
  for (let i = 1; i <= solverMovesAlreadyPlayed * 2; i += 1) {
    chess.move(puzzle.moves[i])
  }
  return chess
}

const solverMovesOf = (puzzle: Puzzle): string[] =>
  puzzle.moves.filter((_, index) => index % 2 === 1)

/**
 * Opens the puzzle tab.
 *
 * Two routes exist to it and which one is on screen depends on the viewport: the
 * sidebar at desktop width and the footer row below it. Playwright's default
 * viewport is 1280px, so the sidebar is what is actually clickable here, and a
 * test that reaches for the footer button waits forever for an element CSS has
 * hidden.
 */
/**
 * Wait for the answer to the request for the game a puzzle was cut from.
 *
 * Asked for on the first walk towards the past, and renumbering the plies as it
 * lands — which is the tab behaving correctly, but a test that counts plies across
 * the landing is measuring the request rather than the walk. So both walks that
 * reach into the past settle it here first.
 */
/**
 * The half-move the board is on, read off the row that is current.
 *
 * Zero when no row is current, because the list is moves only: the position before
 * the first of them has no row, and reading an attribute off a locator that is not
 * there waits for it to turn up rather than saying so.
 */
const activePly = async (page: Page) => {
  const row = page.locator('[aria-current="true"]').first()
  if ((await row.count()) === 0) return 0
  return Number(((await row.getAttribute('data-testid')) ?? '').replace(/\D/g, ''))
}

const settleGameHistory = async (page: Page) => {
  await expect
    .poll(
      async () => {
        const status = await page.getByTestId('puzzle-content').getAttribute('data-game-history')
        return status === 'loaded' || status === 'missing'
      },
      { timeout: 45_000 }
    )
    .toBe(true)
}

const openPuzzleTab = async (page: Page, answered = true) => {
  await page.goto('/')
  if (answered) {
    // Answer the start question before it is asked: a fresh guest sits at a
    // provisional rating, and the level question would stand over the board and
    // swallow every click the tests below make. Seeding the answer as «همه
    // سطوح» is what the tests play against — the unfiltered catalogue — and it
    // is the same key the pick writes, so the page reads it as answered.
    await page.evaluate(() => {
      // The key carries the player identity, so it needs the same client id the
      // app would read: keep the one present or mint one the app will adopt.
      const clientId =
        window.localStorage.getItem('realtime-chess-client-id') ??
        window.crypto.randomUUID()
      window.localStorage.setItem('realtime-chess-client-id', clientId)
      window.localStorage.setItem(
        `chilli-puzzle-start-level:g:${clientId}`,
        'all',
      )
    })
  }
  // Whichever nav is on screen. The sidebar is the desktop one and Playwright's
  // viewport is desktop, but the choice is polled rather than assumed: the layout
  // hook deliberately renders the footer first and switches a paint later, so a
  // single immediate check would read "no sidebar" and then wait forever on a
  // footer button CSS has already hidden.
  const sidebar = page.getByTestId('sidebar-item-puzzle')
  const footer = page.getByTestId('footer-tab-puzzle')
  await expect
    .poll(
      async () => (await sidebar.isVisible().catch(() => false)) || (await footer.isVisible().catch(() => false)),
      { timeout: 15_000 }
    )
    .toBe(true)
  await (await sidebar.isVisible() ? sidebar : footer).click()
  // Generous, because the puzzle tab is the heaviest thing this site loads: its
  // board, its catalogue of three thousand puzzles and its move list are all behind
  // a click, and on a cold dev server that chunk is compiled on the spot. Fifteen
  // seconds is a fight with the compiler rather than a statement about the page.
  await expect(page.getByTestId('puzzle-content')).toBeVisible({ timeout: 60_000 })
  await expect(page.getByTestId('puzzle-rating')).toBeVisible()
}

/**
 * Opens the puzzle settings panel, where the level now lives beside the board and
 * piece skins. The cog that opens it is in the player strip.
 */
const openPuzzleSettings = async (page: Page) => {
  if ((await page.getByTestId('puzzle-settings-panel').count()) === 0) {
    await page.getByTestId('puzzle-settings-btn').click()
  }
  await expect(page.getByTestId('puzzle-settings-panel')).toBeVisible()
}

/**
 * Opens the level fold inside the settings panel, which is where the difficulty
 * select now sits. The three sections fold one at a time, so this is the section
 * the level lives in rather than a button on the strip.
 */
const openPuzzleLevel = async (page: Page) => {
  await openPuzzleSettings(page)
  const toggle = page.getByTestId('puzzle-difficulty-toggle')
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.click()
  }
  await expect(page.getByTestId('puzzle-difficulty')).toBeVisible()
}

/**
 * A guest identity for a test, so the puzzle history written here is never mixed
 * with another test's. The rating is keyed by this string, which is the same
 * identity convention the online Elo uses.
 */
const guestKey = (name: string) => `g:e2e-puzzle-${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

const readState = async (request: APIRequestContext, playerKey: string) => {
  const response = await request.get(`/api/puzzles/state?playerKey=${encodeURIComponent(playerKey)}`)
  expect(response.status()).toBe(200)
  return response.json() as Promise<{
    rating: { rating: number; deviation: number; provisional: boolean }
    seenIds: string[]
    persisted: boolean
  }>
}

const submit = async (
  request: APIRequestContext,
  body: Record<string, unknown>
): Promise<{ status: number; body: Record<string, any> }> => {
  const response = await request.post('/api/puzzles/state', { data: body })
  return { status: response.status(), body: (await response.json()) as Record<string, any> }
}

/** The rating the puzzle on the board, as text. */
const shownPuzzleRating = async (page: Page) =>
  Number((await page.getByTestId('puzzle-rating').textContent())!.replace(/\D/g, ''))

/** The id of the puzzle currently on the board. */
const shownPuzzleId = async (page: Page) => (await page.getByTestId('puzzle-id').textContent())!.trim()

/** Which square holds which piece, read off the rendered board. */
const pieceMapOf = (page: Page) =>
  page.$$eval('[data-testid^="chess-square-"]', (nodes) => {
    const map: Record<string, string> = {}
    for (const node of nodes) {
      const img = node.querySelector('img')
      if (!img) continue
      const match = img.getAttribute('src')!.match(/cburnett\/([wb])([PNBRQK])\.svg/)
      if (!match) continue
      map[node.getAttribute('data-testid')!.replace('chess-square-', '')] = `${match[1]}${match[2].toLowerCase()}`
    }
    return map
  })

/** The id of the level radio that currently carries the choice. */
const checkedDifficulty = (page: Page) =>
  page.evaluate(() =>
    (
      document.querySelector(
        'input[name="puzzle-difficulty"]:checked',
      ) as HTMLInputElement | null
    )?.value ?? null,
  )

/**
 * Moves to the next puzzle and returns its id.
 *
 * Waits for the board to actually change, because the click only resets the
 * position; the next puzzle is chosen by a state update that React has not
 * applied by the time the click's promise resolves. Reading the id straight after
 * the click returns the puzzle that was just left, which reads as the same puzzle
 * being served twice.
 */
const advanceToNextPuzzle = async (page: Page): Promise<string> => {
  const previous = await shownPuzzleId(page)
  await page.getByTestId('puzzle-next').click()
  await expect
    .poll(() => shownPuzzleId(page), { timeout: 15_000 })
    .not.toBe(previous)
  return shownPuzzleId(page)
}

/**
 * The catalogue entry for the puzzle currently on the board.
 *
 * The tab no longer serves puzzles in catalogue order, so a test cannot assume
 * `puzzles[0]`. Reading the id the board is showing and looking that up is the
 * only way to know which position is on it.
 */
const shownPuzzle = async (page: Page): Promise<Puzzle> => {
  const id = (await page.getByTestId('puzzle-id').textContent())!.trim()
  const puzzle = puzzles.find((entry) => entry.id === id)
  expect(puzzle, `the catalogue must contain the served puzzle ${id}`).toBeTruthy()
  return puzzle!
}

test.describe('puzzle tab', () => {
  test('renders the first Lichess puzzle with its rating and themes', async ({ page }) => {
    await openPuzzleTab(page)

    const first = await shownPuzzle(page)
    expect(await shownPuzzleRating(page)).toBe(first.rating)

    // The board must be oriented for whoever has to solve it.
    const solverColor = first.solverColor
    const topLeftIsWhitePerspective = solverColor === 'w'
    // ChessBoard reads its own perspective from the FEN it is given; the top-left
    // square is a8 for the solver playing white and h1 for black.
    const topLeft = await page
      .$$eval('[data-testid^="chess-square-"]', (nodes) =>
        nodes
          .map((node) => ({
            square: node.getAttribute('data-testid')!.replace('chess-square-', ''),
            x: Math.round(node.getBoundingClientRect().x),
            y: Math.round(node.getBoundingClientRect().y),
          }))
          .sort((a, b) => a.y - b.y || a.x - b.x)[0].square
      )
    expect(topLeft).toBe(topLeftIsWhitePerspective ? 'a8' : 'h1')

    await expect(page.locator('[data-testid^="puzzle-theme-"]').first()).toBeVisible()
    await expect(page.getByTestId('puzzle-solved-count')).toHaveText('0')
  })

  test('a fresh player is asked their level, and the answer is remembered', async ({ page }) => {
    // No seeded answer: openPuzzleTab's default writes one, and the question
    // this test exists for would never be asked to a player it was answered for.
    await openPuzzleTab(page, false)

    const intro = page.getByTestId('puzzle-start-level')
    await expect(intro).toBeVisible()
    // The pick pins the difficulty through the ordinary control, so the level
    // select reads the answer rather than a second, quieter default.
    await page.getByTestId('puzzle-start-level-easy').click()
    await expect(intro).toHaveCount(0)

    // The answer is written where a later visit reads it: the question is not
    // asked again of a player who has already given it.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const clientId = window.localStorage.getItem('realtime-chess-client-id')
          return clientId
            ? window.localStorage.getItem(`chilli-puzzle-start-level:g:${clientId}`)
            : null
        }),
      )
      .toBe('easy')
  })

  test('rejects a wrong move and accepts the solution, counting the solve', async ({ page }) => {
    await openPuzzleTab(page)

    const first = await shownPuzzle(page)
    const chess = positionSolverFaces(first)
    const expectedUci = solverMovesOf(first)[0]
    const expected = chess
      .moves({ verbose: true })
      .find((move) => `${move.from}${move.to}${move.promotion ?? ''}` === expectedUci)

    expect(expected, `puzzle ${first.id} must expose ${expectedUci}`).toBeTruthy()
    expect(expected!.color).toBe(first.solverColor)

    const wrong = chess
      .moves({ verbose: true })
      .find((move) => `${move.from}${move.to}${move.promotion ?? ''}` !== expectedUci)

    if (wrong) {
      await page.getByTestId(`chess-square-${wrong.from}`).click()
      await page.getByTestId(`chess-square-${wrong.to}`).click()
      // A rejected move is shown by the board, not told about in words.
      await expect(page.getByTestId('puzzle-feedback')).toHaveCount(0)
      await expect(page.getByTestId(`chess-square-${wrong.from}`)).toHaveAttribute(
        'data-incorrect',
        'true',
      )
      await expect(page.getByTestId('puzzle-streak')).toHaveText('0')

      // A failed attempt must not consume the puzzle: moving on gives a fresh one
      // with a clean board.
      await advanceToNextPuzzle(page)
      await expect(page.getByTestId('puzzle-feedback')).toHaveCount(0)
    }

    // Solve whatever puzzle is now on the board, end to end.
    const target = await shownPuzzle(page)
    const line = solverMovesOf(target)

    for (let step = 0; step < line.length; step += 1) {
      const position = positionSolverFaces(target, step)
      const uci = line[step]
      const move = position
        .moves({ verbose: true })
        .find((candidate) => `${candidate.from}${candidate.to}${candidate.promotion ?? ''}` === uci)
      expect(move, `step ${step} of puzzle ${target.id} must be legal`).toBeTruthy()

      await page.getByTestId(`chess-square-${move!.from}`).click()
      if (move!.promotion) {
        await page.getByTestId(`puzzle-promotion-${move!.promotion}`).click()
      } else {
        await page.getByTestId(`chess-square-${move!.to}`).click()
      }

      if (step === 0) {
        await expect(page.getByTestId('puzzle-feedback')).toContainText('درست')
      }
      // Let the scripted opponent reply land before the next solver move.
      await page.waitForTimeout(800)
    }

    // A win says nothing in a banner: the tick on the piece that solved it is the
    // mark, and it is the only one the page makes.
    await expect(page.getByTestId('puzzle-feedback')).toHaveCount(0)
    await expect(page.getByTestId('chess-solved-badge')).toHaveCount(1)
    await expect(page.getByTestId('puzzle-solved-count')).toHaveText('1')
    await expect(page.getByTestId('puzzle-streak')).toHaveText('1')
    await expect(page.getByTestId('puzzle-next')).toHaveText('پازل بعدی')
    await expect(page.getByTestId('chess-square-a1')).toBeDisabled()
  })

  test('a wrong move snaps the board back, flashes red, and allows a retry', async ({ page }) => {
    await openPuzzleTab(page)

    const puzzle = await shownPuzzle(page)
    const startPosition = positionSolverFaces(puzzle)
    const startFen = startPosition.fen()

    const wrong = startPosition
      .moves({ verbose: true })
      .find(
        (move) =>
          `${move.from}${move.to}${move.promotion ?? ''}` !== solverMovesOf(puzzle)[0] &&
          move.color === puzzle.solverColor
      )
    expect(wrong, 'puzzle must offer at least one plausible wrong move').toBeTruthy()

    await page.getByTestId(`chess-square-${wrong!.from}`).click()
    await page.getByTestId(`chess-square-${wrong!.to}`).click()

    // Nothing under the board: the flash is the whole answer.
    await expect(page.getByTestId('puzzle-feedback')).toHaveCount(0)

    // Both squares of the rejected attempt flash red.
    await expect(page.getByTestId(`chess-square-${wrong!.from}`)).toHaveAttribute(
      'data-incorrect',
      'true',
    )
    await expect(page.getByTestId(`chess-square-${wrong!.to}`)).toHaveAttribute(
      'data-incorrect',
      'true',
    )

    // The board must never have advanced.
    const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
    const expectedMap: Record<string, string> = {}
    new Chess(startFen).board().forEach((row, rankIdx) => {
      row.forEach((piece, fileIdx) => {
        if (!piece) return
        expectedMap[`${files[fileIdx]}${8 - rankIdx}`] = `${piece.color}${piece.type}`
      })
    })
    // The board must never have advanced: the rejected piece is back where it
    // started. The revert is animated, so the map is polled until the piece has
    // finished arriving rather than read while it is still on its way back —
    // a single read mid-animation finds the origin square briefly empty.
    await expect
      .poll(async () => pieceMapOf(page), { timeout: 5_000 })
      .toEqual(expectedMap)

    // Still playable: the mistake is not fatal and the streak is untouched.
    await expect(page.getByTestId('chess-square-a1')).toBeEnabled()
    await expect(page.getByTestId('puzzle-solved-count')).toHaveText('0')
    await expect(page.getByTestId('puzzle-streak')).toHaveText('0')
    await expect(page.getByTestId('puzzle-mistakes')).toContainText('1')

    // The retry succeeds: this also proves the rejected move did not corrupt the
    // position the legal-move generator reads from.
    await page.waitForTimeout(1000) // let the red flash expire
    const right = startPosition
      .moves({ verbose: true })
      .find((move) => `${move.from}${move.to}${move.promotion ?? ''}` === solverMovesOf(puzzle)[0])!
    await page.getByTestId(`chess-square-${right.from}`).click()
    await page.getByTestId(`chess-square-${right.to}`).click()
    await expect(page.getByTestId('puzzle-feedback')).toContainText('درست')
  })

  test('the list is two columns, and the figurine is the side that moved', async ({ page }) => {
    await openPuzzleTab(page)

    // Whose a move was is a column, said once at the top, not a word at the end of
    // every row. The side that moves first is the right-hand one, so a list read in
    // the reading direction is read in the order the moves were played.
    const headers = page.getByTestId('puzzle-move-columns')
    await expect(headers.getByText('حریف')).toBeVisible()
    await expect(headers.getByText('شما')).toBeVisible()

    // The figurine is the one that made the move: the solver's colour for its moves
    // and the dark set for the reply. It used to fall through to the white pawn, so
    // the whole list wore the same piece.
    const puzzle = await shownPuzzle(page)
    const opponent = puzzle.solverColor === 'w' ? 'b' : 'w'
    // The puzzle opens on the opponent's move, so the first row is theirs and the
    // second is the solver's. Each figurine must be the set of the side that made
    // it: it used to fall through to the white pawn, so the list wore one piece
    // down its whole length whatever was played.
    const figureOf = async (ply: number) => {
      const row = page.getByTestId(`puzzle-move-row-${ply}`)
      if ((await row.count()) === 0) return null
      return (await row.locator('img').getAttribute('src')) ?? ''
    }
    expect(await figureOf(1)).toContain(`/${opponent}`)
    const solverFigure = await figureOf(2)
    if (solverFigure) expect(solverFigure).toContain(`/${puzzle.solverColor}`)

    // A round is one move from each side, side by side: two cells in one grid row.
    const round = page.locator('[data-testid="puzzle-move-row-1"]').locator('xpath=..')
    await expect(round.locator('[data-testid^="puzzle-move-row-"]')).toHaveCount(1)
  })

  test('the solver row and the buttons share one panel', async ({ page }) => {
    await openPuzzleTab(page)

    // They were two blocks with the page's own background between them. Both are
    // about this puzzle rather than about the position above it, so the surface
    // runs on from the board's foot to the bottom of the panel.
    const strip = page.getByTestId('puzzle-player-strip')
    const row = page.getByTestId('puzzle-hint').locator('..')
    await expect(row).toHaveCount(1)
    const [stripPanel, rowPanel] = await Promise.all([
      strip.evaluate((el) => el.parentElement!.className),
      row.evaluate((el) => el.parentElement!.className),
    ])
    expect(stripPanel).toBe(rowPanel)

    const surface = await strip
      .evaluate((el) => getComputedStyle(el.parentElement!).backgroundColor)
    expect(surface).toBe('rgb(30, 30, 30)') // #1E1E1E, the board's own grey
  })

  test('the row under the board is the same tiles as the row above it', async ({ page }) => {
    await openPuzzleTab(page)

    // The action row used to be blue-on-grey, borrowed from elsewhere on the page,
    // and sat under a move list made of the puzzle's own warm greys. One row, one
    // set of tiles.
    const tile = async (testId: string) =>
      page.getByTestId(testId).evaluate((el) => getComputedStyle(el).backgroundColor)
    // The pointer off the row and the transition finished. These tiles change
    // colour on hover, and a colour read taken while one is fading reads whatever
    // value the fade happened to be at — which is how this test first failed, with
    // a mid-transition grey that was on no palette at all.
    await page.mouse.move(0, 0)
    await expect(page.getByTestId('puzzle-hint')).toBeEnabled()
    // Polled, not read once. These tiles fade between colours, and the button is
    // enabled a moment after the puzzle is ready, so a single read lands
    // mid-fade — and a faded value is on no palette at all.
    await expect.poll(() => tile('puzzle-hint')).toBe('rgb(64, 61, 57)') // #403d39
    // The one button a player came here to press is a step brighter, not another
    // colour: the same tile held down a shade.
    await expect.poll(() => tile('puzzle-next')).toBe('rgb(74, 71, 68)') // #4a4744
    await expect.poll(() => tile('puzzle-help-toggle')).toBe('rgb(64, 61, 57)')

    // And a control that cannot be pressed reads as the nav controls' do: a tile
    // in the panel's own dark, not a faded label.
    await page.getByTestId('puzzle-show-solution').click()
    await expect(page.getByTestId('puzzle-show-solution')).toBeDisabled()
    await expect.poll(() => tile('puzzle-show-solution')).toBe('rgb(44, 42, 39)') // #2c2a27
  })

  test('a phone is not told whose turn it is: the pieces already say', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 900 })
    await page.goto('/?tab=puzzle')
    await expect(page.getByTestId('puzzle-content')).toBeVisible({ timeout: 60_000 })

    // The row has four counters and an avatar to fit, and the side to move is the
    // colour of the pieces on the board. Saying it took the space the counters
    // needed.
    // `useInnerText`, because the default reads `textContent` and the text is still
    // in the DOM: hidden, not dropped, so the desktop bar can still show it.
    await expect(page.locator('header').first()).not.toContainText('نوبت', { useInnerText: true })

    // And the desktop bar still says it, because there it costs nothing.
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect(page.locator('header').first()).toContainText('نوبت', { useInnerText: true })
  })

  test('the ? under the board explains what every button does to a rating', async ({ page }) => {
    await openPuzzleTab(page)

    // The reveal used to say "این پازل از امتیاز شما کم شد", which raised the
    // question it should have answered: how much, and by what. The rules are
    // readable instead, before the question can be asked.
    const rules = page.getByTestId('puzzle-rules')
    await expect(rules).toHaveCount(0)

    await page.getByTestId('puzzle-help-toggle').click()
    await expect(rules).toBeVisible()
    // Over the page, not under the buttons: the rules are read away from the
    // board and the board has to be findable again the moment they close.
    await expect(page.getByTestId('puzzle-rules')).toHaveAttribute('role', 'dialog')
    await expect(page.getByTestId('puzzle-help-toggle')).toHaveAttribute('aria-expanded', 'true')
    for (const heading of [
      'حل کردن پازل',
      'نمایش حل',
      'راهنما',
      'رد کردن',
      'حرکت اشتباه',
      'پازل بعدی',
      'انتخاب سطح',
      'پیاپی',
    ]) {
      await expect(rules.getByText(heading, { exact: true })).toBeVisible()
    }

    // Three ways out: the button, the keyboard, and the page behind.
    await page.keyboard.press('Escape')
    await expect(rules).toHaveCount(0)

    await page.getByTestId('puzzle-help-toggle').click()
    await page.getByTestId('puzzle-rules-backdrop').click({ position: { x: 8, y: 8 } })
    await expect(rules).toHaveCount(0)

    await page.getByTestId('puzzle-help-toggle').click()
    await page.getByTestId('puzzle-rules-close').click()
    await expect(rules).toHaveCount(0)
  })

  test('revealing the solution says nothing: the rating change is in the rules, not a banner', async ({ page }) => {
    await openPuzzleTab(page)

    await page.getByTestId('puzzle-show-solution').click()
    await expect(page.getByTestId('puzzle-feedback')).toHaveCount(0)
    // The attempt was still scored as a miss, though: nothing was said, not
    // nothing happened.
    await expect(page.getByTestId('puzzle-streak')).toHaveText('0')
  })

  test('hint highlights the piece that must move without solving the puzzle', async ({ page }) => {
    await openPuzzleTab(page)

    const puzzle = await shownPuzzle(page)
    const expectedFrom = solverMovesOf(puzzle)[0].slice(0, 2)

    await page.getByTestId('puzzle-hint').click()
    await expect(page.getByTestId('puzzle-feedback')).toContainText('مشخص شد')
    await expect(page.getByTestId(`chess-square-${expectedFrom}`)).toHaveAttribute(
      'data-hint',
      'true',
    )
    await expect(page.getByTestId('puzzle-solved-count')).toHaveText('0')
  })

  test('an explicit difficulty pins the rating range', async ({ page }) => {
    await openPuzzleTab(page)
    await openPuzzleLevel(page)

    // The control is a row of native radios; picking one re-serves inside its
    // band, which the board shows within a beat. The inputs are sr-only, so the
    // pick lands on the label tile that wraps each one — the tile a reader
    // presses — rather than on the hidden input's coordinates.
    const pickLevel = async (id: string) => {
      await page
        .locator('label')
        .filter({ has: page.getByTestId(`puzzle-difficulty-${id}`) })
        .click()
    }
    await pickLevel('easy')
    await expect
      .poll(() => shownPuzzleRating(page), { timeout: 15_000 })
      .toBeLessThan(1200)

    await pickLevel('expert')
    await expect
      .poll(() => shownPuzzleRating(page), { timeout: 15_000 })
      .toBeGreaterThanOrEqual(2400)
  })

  test('skip moves to another, unplayed puzzle', async ({ page }) => {
    await openPuzzleTab(page)

    const first = await shownPuzzleId(page)
    const second = await advanceToNextPuzzle(page)
    expect(second).not.toBe(first)
    await expect(page.getByTestId('puzzle-solved-count')).toHaveText('0')
    await expect(page.getByTestId('puzzle-streak')).toHaveText('0')
  })

  test('the arrow keys walk the move list, and leave form fields alone', async ({ page }) => {
    await openPuzzleTab(page)
    const controls = page.getByTestId('puzzle-move-controls')

    // The game's past is fetched the first time anything reaches for it, and it
    // renumbers the plies as it lands. So it is asked for and answered before the
    // walk is measured: the renumbering is the tab behaving correctly, and a test
    // that counted across it would be measuring the request rather than the keys.
    await controls.getByRole('button', { name: 'بازگشت به شروع بازی' }).click()
    await settleGameHistory(page)
    await controls.getByRole('button', { name: 'حرکت بعدی' }).click()

    const start = await activePly(page)

    // Left is back and right is forward, the way they are either side of ▶.
    await page.keyboard.press('ArrowLeft')
    await expect.poll(() => activePly(page)).toBe(start - 1)
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => activePly(page)).toBe(start)

    // An arrow inside a form belongs to the form: the level control is a row of
    // native radios, and an arrow over a focused radio moves the choice — which
    // legitimately resets the board to a puzzle inside the new band — without
    // also walking the move list one row.
    await openPuzzleLevel(page)
    await page.getByTestId('puzzle-difficulty-all').focus()
    await page.keyboard.press('ArrowLeft')
    await expect
      .poll(() => checkedDifficulty(page))
      .not.toBe('all')
    await expect
      .poll(() => activePly(page))
      .not.toBe(start - 1)
  })

  test('the walk row reads left to right, whichever way the page is', async ({ page }) => {
    await openPuzzleTab(page)

    // Start and back on the left, play in the middle, forward and end on the
    // right. This row used to take its order from the page's right-to-left
    // direction, which reversed it — and the room's row took its order from the
    // same direction, so the two bars pointed at each other.
    const bar = page.getByTestId('puzzle-move-controls')
    await expect(bar).toHaveAttribute('dir', 'ltr')
    const titles = await bar.locator('button').evaluateAll((buttons) =>
      buttons.map((button) => ({
        title: button.getAttribute('title') ?? '',
        x: Math.round(button.getBoundingClientRect().left),
      }))
    )
    expect(titles.map((entry) => entry.title)).toEqual([
      expect.stringContaining('شروع'),
      'حرکت قبلی',
      expect.stringContaining('پخش'),
      'حرکت بعدی',
      'حرکت آخر',
    ])
    const xs = titles.map((entry) => entry.x)
    expect([...xs].sort((a, b) => a - b)).toEqual(xs)
  })

  test('the move list walks back to the start of the puzzle and forward again', async ({ page }) => {
    await openPuzzleTab(page)
    const controls = page.getByTestId('puzzle-move-controls')
    const toNext = controls.getByRole('button', { name: 'حرکت بعدی' })
    const toPrevious = controls.getByRole('button', { name: 'حرکت قبلی' })

    // The board opens one move into the puzzle: Lichess ships the position before
    // the opponent's move, so the puzzle's own start is the half-move before play
    // begins — numbered from the opening array when the game was found, and from
    // zero when it was not.
    const opening = await page.locator('[aria-current="true"]').first().getAttribute('data-testid')
    expect(opening).toMatch(/^puzzle-move-row-\d+$/)

    // Back to the puzzle's own position, which the list has no row for and the
    // walk reaches anyway: the list is moves only.
    for (let press = 0; press < 20 && !(await toPrevious.isDisabled()); press += 1) {
      await toPrevious.click()
    }
    await expect(toPrevious).toBeDisabled()
    await expect(page.locator('[aria-current="true"]')).toHaveCount(0)

    // Forward again, and no further: the answer must not be reachable from here.
    await toNext.click()
    await expect(page.locator('[aria-current="true"]').first()).toHaveAttribute('data-testid', opening!)
    await expect(toNext).toBeDisabled()

    // And the board is still playable from there: the solver's own piece can be
    // picked again, so walking back did not strand the puzzle.
    const puzzle = await shownPuzzle(page)
    const solverMove = positionSolverFaces(puzzle).moves({ verbose: true }).find(
      (move) => `${move.from}${move.to}${move.promotion ?? ''}` === solverMovesOf(puzzle)[0]
    )!
    await expect(page.getByTestId(`chess-square-${solverMove.from}`)).toBeEnabled()
  })

  test('the solved tick leaves with the move that earned it, and comes back with it', async ({
    page,
  }) => {
    await openPuzzleTab(page)

    const puzzle = await shownPuzzle(page)
    const line = solverMovesOf(puzzle)
    for (let step = 0; step < line.length; step += 1) {
      const position = positionSolverFaces(puzzle, step)
      const move = position
        .moves({ verbose: true })
        .find(
          (candidate) => `${candidate.from}${candidate.to}${candidate.promotion ?? ''}` === line[step]
        )!
      await page.getByTestId(`chess-square-${move.from}`).click()
      if (move.promotion) {
        await page.getByTestId(`puzzle-promotion-${move.promotion}`).click()
      } else {
        await page.getByTestId(`chess-square-${move.to}`).click()
      }
      await page.waitForTimeout(800)
    }
    await expect(page.getByTestId('chess-solved-badge')).toHaveCount(1)

    // Stepping back through the line puts the board on a position that was never
    // solved, so the tick must not hang over it.
    await page.getByTestId('puzzle-win-modal-close').click()
    const controls = page.getByTestId('puzzle-move-controls')
    await controls.getByRole('button', { name: 'حرکت قبلی' }).click()
    await expect(page.getByTestId('chess-solved-badge')).toHaveCount(0)

    // Forward to the end again: the tick marks the final move, and it is back.
    await controls.getByRole('button', { name: 'حرکت آخر' }).click()
    await expect(page.getByTestId('chess-solved-badge')).toHaveCount(1)
  })
})

test.describe('puzzles are served at the player rating, without repeats', () => {
  test('"all levels" serves inside the window the player rating puts them in', async ({ page }) => {
    await openPuzzleTab(page)

    const shown = await shownPuzzleRating(page)
    const playerRating = Number(await page.getByTestId('puzzle-player-rating').textContent())
    const window = ratingWindow(playerRating)

    // A brand-new player's rating is the Lichess default, and the served puzzle
    // must sit inside that window rather than anywhere in the 610-2796 catalogue.
    expect(playerRating).toBe(DEFAULT_PUZZLE_RATING)
    expect(shown).toBeGreaterThanOrEqual(window.min)
    expect(shown).toBeLessThanOrEqual(window.max)
    // 610 is the very bottom of the catalogue and is never what a 1500 solver is
    // served, which is the whole point of the window.
    expect(shown).toBeGreaterThan(610)

    await expect(page.getByTestId('puzzle-serving-window')).toContainText(String(window.min))
    await expect(page.getByTestId('puzzle-serving-window')).toContainText(String(window.max))
  })

  test('the served puzzle tracks the rating as it moves', async ({ page }) => {
    await openPuzzleTab(page)

    // Walk forward through enough puzzles that the window has to leave the
    // centre, and check every puzzle served lands inside the current window.
    for (let i = 0; i < 12; i += 1) {
      const playerRating = Number(await page.getByTestId('puzzle-player-rating').textContent())
      const shown = await shownPuzzleRating(page)
      const window = ratingWindow(playerRating)
      expect(shown, `puzzle ${i} rated ${shown} outside ${window.min}-${window.max}`).toBeGreaterThanOrEqual(
        window.min
      )
      expect(shown, `puzzle ${i} rated ${shown} outside ${window.min}-${window.max}`).toBeLessThanOrEqual(
        window.max
      )
      await advanceToNextPuzzle(page)
    }
  })

  test('a player never sees the same puzzle twice', async ({ page }) => {
    await openPuzzleTab(page)

    const seen = new Set<string>()
    for (let i = 0; i < 20; i += 1) {
      const id = await shownPuzzleId(page)
      expect(seen.has(id), `puzzle ${id} was served twice`).toBe(false)
      seen.add(id)
      await advanceToNextPuzzle(page)
    }
    expect(seen.size).toBe(20)
  })

  test('solving a puzzle removes it from what is served next', async ({ page }) => {
    await openPuzzleTab(page)

    // Skip once so the board settles on a puzzle, then solve it end to end.
    const solvedId = await advanceToNextPuzzle(page)
    const puzzle = puzzles.find((entry) => entry.id === solvedId)!

    const line = solverMovesOf(puzzle)
    for (let step = 0; step < line.length; step += 1) {
      const position = positionSolverFaces(puzzle, step)
      const uci = line[step]
      const move = position
        .moves({ verbose: true })
        .find((candidate) => `${candidate.from}${candidate.to}${candidate.promotion ?? ''}` === uci)!
      await page.getByTestId(`chess-square-${move.from}`).click()
      if (move.promotion) {
        await page.getByTestId(`puzzle-promotion-${move.promotion}`).click()
      } else {
        await page.getByTestId(`chess-square-${move.to}`).click()
      }
      await page.waitForTimeout(800)
    }
    // The solved mark lives on the board, not in a banner.
    await expect(page.getByTestId('puzzle-feedback')).toHaveCount(0)
    await expect(page.getByTestId('chess-solved-badge')).toHaveCount(1)

    // The next puzzle must not be the one just solved, nor any puzzle skipped.
    const skipped = new Set<string>()
    for (let i = 0; i < 10; i += 1) {
      const id = await advanceToNextPuzzle(page)
      expect(id, `solved puzzle ${solvedId} was served again`).not.toBe(solvedId)
      expect(skipped.has(id), `puzzle ${id} was served twice`).toBe(false)
      skipped.add(id)
    }
  })

  test('a player returning to the tab is never re-offered what they already played', async ({
    page,
    request,
  }) => {
    // A guest is keyed by a client id in localStorage, so the test writes that id
    // before the page loads. That is the only way to make the tab adopt a history
    // it did not create in this session, and it is the same path a returning
    // player takes.
    const clientId = `e2e-puzzle-seen-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const playerKey = `g:${clientId}`

    // The puzzles the selector would otherwise reach for first: the ones closest
    // to a fresh player's 1500 rating, which is where selection always starts.
    // Seeding exactly these is what makes the test meaningful, because seeding a
    // random slice of the catalogue would pass just as well if the selector were
    // ignoring the seen set entirely.
    //
    // Only skipping happens below, and skipping does not move the rating, so the
    // window stays at the fresh player's and these stay the favourites.
    const played = puzzles
      .filter((puzzle) => {
        const window = ratingWindow(DEFAULT_PUZZLE_RATING)
        return puzzle.rating >= window.min && puzzle.rating <= window.max
      })
      .sort((a, b) => Math.abs(a.rating - DEFAULT_PUZZLE_RATING) - Math.abs(b.rating - DEFAULT_PUZZLE_RATING))
      .slice(0, 12)
    expect(played.length).toBe(12)

    for (const puzzle of played) {
      const result = await submit(request, {
        playerKey,
        puzzleId: puzzle.id,
        puzzleRating: puzzle.rating,
        puzzleDeviation: puzzle.ratingDeviation ?? 80,
        solved: true,
        hintUsed: false,
      })
      expect(result.status, puzzle.id).toBe(200)
    }

    const state = await readState(request, playerKey)
    expect(state.persisted).toBe(true)
    expect(state.seenIds.length).toBe(played.length)
    const playedIds = new Set(played.map((puzzle) => puzzle.id))

    await page.addInitScript(
      ([key, value]) => window.localStorage.setItem(key, value),
      ['realtime-chess-client-id', clientId]
    )
    await openPuzzleTab(page)

    // Every puzzle this tab goes on to serve must be one the seeded history did
    // not already contain.
    for (let i = 0; i < 10; i += 1) {
      const id = await shownPuzzleId(page)
      expect(playedIds.has(id), `puzzle ${id} was already played by this guest`).toBe(false)

      const playerRating = Number(await page.getByTestId('puzzle-player-rating').textContent())
      const window = ratingWindow(playerRating)
      const shown = await shownPuzzleRating(page)
      expect(shown).toBeGreaterThanOrEqual(window.min)
      expect(shown).toBeLessThanOrEqual(window.max)

      await advanceToNextPuzzle(page)
    }
  })
})

test.describe('puzzle rating is its own number', () => {
  test('solving a puzzle raises the rating and failing lowers it', async ({ request }) => {
    const playerKey = guestKey('direction')

    const before = await readState(request, playerKey)
    expect(before.rating.rating).toBe(DEFAULT_PUZZLE_RATING)
    expect(before.rating.provisional).toBe(true)

    // An equal-rated puzzle is a coin flip in expectation, so solving it must
    // gain real points.
    const won = await submit(request, {
      playerKey,
      puzzleId: 'direction-win',
      puzzleRating: 1500,
      puzzleDeviation: 80,
      solved: true,
      hintUsed: false,
    })
    expect(won.status).toBe(200)
    expect(won.body.ok).toBe(true)
    expect(won.body.result.applied).toBe(true)
    expect(won.body.result.delta).toBeGreaterThan(0)
    expect(won.body.result.rating).toBeGreaterThan(DEFAULT_PUZZLE_RATING)
    expect(won.body.result.expected).toBeCloseTo(0.5, 6)
    expect(won.body.result.score).toBe(1)

    // Failing the same difficulty must cost points from there.
    const lost = await submit(request, {
      playerKey,
      puzzleId: 'direction-loss',
      puzzleRating: won.body.result.rating,
      puzzleDeviation: 80,
      solved: false,
      hintUsed: false,
    })
    expect(lost.body.result.applied).toBe(true)
    expect(lost.body.result.delta).toBeLessThan(0)
    expect(lost.body.result.rating).toBeLessThan(won.body.result.rating)
  })

  test('a hint scores as a miss even when the puzzle is solved', async ({ request }) => {
    const playerKey = guestKey('hint')

    const hinted = await submit(request, {
      playerKey,
      puzzleId: 'hint-puzzle',
      puzzleRating: 1500,
      puzzleDeviation: 80,
      solved: true,
      hintUsed: true,
    })
    expect(hinted.body.result.applied).toBe(true)
    expect(hinted.body.result.score).toBe(0)
    expect(hinted.body.result.delta).toBeLessThan(0)
    expect(hinted.body.result.rating).toBeLessThan(DEFAULT_PUZZLE_RATING)
  })

  test('replaying a puzzle does not move the rating a second time', async ({ request }) => {
    const playerKey = guestKey('replay')
    const body = {
      playerKey,
      puzzleId: 'replay-puzzle',
      puzzleRating: 1500,
      puzzleDeviation: 80,
      solved: true,
      hintUsed: false,
    }

    const first = await submit(request, body)
    expect(first.body.result.applied).toBe(true)
    expect(first.body.result.delta).toBeGreaterThan(0)

    // The anti-farming rule: this is the whole reason the seen table exists.
    for (let i = 0; i < 3; i += 1) {
      const repeat = await submit(request, body)
      expect(repeat.body.result.applied).toBe(false)
      expect(repeat.body.result.delta).toBe(0)
      expect(repeat.body.result.rating).toBe(first.body.result.rating)
    }

    const state = await readState(request, playerKey)
    expect(state.rating.rating).toBe(first.body.result.rating)
    expect(state.seenIds).toEqual(['replay-puzzle'])
  })

  test('an easy puzzle is worth nothing to solve, which is the point of a rating', async ({
    request,
  }) => {
    const playerKey = guestKey('easy')

    // Build the player up to a high rating by solving increasingly hard puzzles.
    let rating = DEFAULT_PUZZLE_RATING
    for (let i = 0; i < 12; i += 1) {
      const result = await submit(request, {
        playerKey,
        puzzleId: `easy-build-${i}`,
        puzzleRating: rating,
        puzzleDeviation: 80,
        solved: true,
        hintUsed: false,
      })
      rating = result.body.result.rating
    }
    expect(rating).toBeGreaterThan(1900)

    // Now solve something far below that: expected, so it earns nothing.
    const easy = await submit(request, {
      playerKey,
      puzzleId: 'easy-trivial',
      puzzleRating: 700,
      puzzleDeviation: 80,
      solved: true,
      hintUsed: false,
    })
    expect(easy.body.result.expected).toBeGreaterThan(0.99)
    expect(easy.body.result.delta).toBe(0)
  })

  test('the puzzle rating does not touch the online Elo', async ({ request }) => {
    const playerKey = guestKey('separate')
    const clientId = playerKey.slice(2)

    // Seed a deliberately different online rating.
    const seeded = await request.post('/api/profile/rating', { data: { clientId, rating: 2400 } })
    expect(seeded.status()).toBe(200)

    // Puzzle work happens at the puzzle rating's own starting point.
    const state = await readState(request, playerKey)
    expect(state.rating.rating).toBe(DEFAULT_PUZZLE_RATING)

    const result = await submit(request, {
      playerKey,
      puzzleId: 'separate-puzzle',
      puzzleRating: 1500,
      puzzleDeviation: 80,
      solved: true,
      hintUsed: false,
    })
    expect(result.body.result.rating).toBeGreaterThan(DEFAULT_PUZZLE_RATING)

    // The online rating, read by username-less lookup through the same identity,
    // is untouched by all of that.
    const online = await request.get(`/api/profile/rating?username=`)
    expect(online.status()).toBe(200)
    expect((await online.json()).defaultRating).toBe(1200)
  })

  test('the tab shows the player rating, and it changes when a puzzle is solved', async ({ page }) => {
    await openPuzzleTab(page)

    const before = Number(await page.getByTestId('puzzle-player-rating').textContent())
    expect(before).toBe(DEFAULT_PUZZLE_RATING)
    await expect(page.getByTestId('puzzle-rating-provisional')).toBeVisible()

    const puzzle = await shownPuzzle(page)
    const line = solverMovesOf(puzzle)
    for (let step = 0; step < line.length; step += 1) {
      const position = positionSolverFaces(puzzle, step)
      const move = position
        .moves({ verbose: true })
        .find(
          (candidate) =>
            `${candidate.from}${candidate.to}${candidate.promotion ?? ''}` === line[step]
        )!
      await page.getByTestId(`chess-square-${move.from}`).click()
      if (move.promotion) {
        await page.getByTestId(`puzzle-promotion-${move.promotion}`).click()
      } else {
        await page.getByTestId(`chess-square-${move.to}`).click()
      }
      await page.waitForTimeout(800)
    }
    // The solved mark lives on the board, not in a banner.
    await expect(page.getByTestId('puzzle-feedback')).toHaveCount(0)
    await expect(page.getByTestId('chess-solved-badge')).toHaveCount(1)

    // The rating the server recomputed replaces the fallback, and the next puzzle
    // is chosen from the new window rather than the old one.
    await expect
      .poll(async () => Number(await page.getByTestId('puzzle-player-rating').textContent()), {
        timeout: 10_000,
      })
      .not.toBe(before)

    await advanceToNextPuzzle(page)
    const newRating = Number(await page.getByTestId('puzzle-player-rating').textContent())
    const window = ratingWindow(newRating)
    const shown = await shownPuzzleRating(page)
    expect(shown).toBeGreaterThanOrEqual(window.min)
    expect(shown).toBeLessThanOrEqual(window.max)
  })
})

test.describe('puzzle game history', () => {
  test('the mainline of a PGN is read without its comments, variations or numbers', () => {
    const pgn = `[Event "Rated Bullet game"]

1. e4 { [%clk 0:03:00] } e5 2. Nf3 (2. f4 exf4 { King's Pawn }) Nc6 3. Bb5 a6 $1 1/2-1/2`
    expect(mainlineSanMoves(pgn)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'])
  })

  test('a game is only accepted if it really reaches the puzzle position', () => {
    const pgn = '[Event "t"]\n\n1. e4 e5 2. Nf3 Nc6 1-0'
    const played = new Chess()
    for (const san of mainlineSanMoves(pgn)) played.move(san)

    expect(movesToFen(pgn, played.fen(), 4)).toEqual(['e2e4', 'e7e5', 'g1f3', 'b8c6'])
    // The right game and the wrong position is not the same thing.
    expect(movesToFen(pgn, played.fen(), 3)).toBeNull()
    expect(movesToFen(pgn, '8/8/8/8/8/8/8/8 w - - 0 1', 4)).toBeNull()
  })

  test('a source link names a game id, and a malformed one names none', () => {
    expect(gameIdFromUrl('https://lichess.org/787zsVup/black#48')).toBe('787zsVup')
    expect(gameIdFromUrl('https://lichess.org/P8vxoV4X#79')).toBe('P8vxoV4X')
    expect(gameIdFromUrl('not a url')).toBeNull()
  })

  test('a position says how far into its game it is', () => {
    expect(plyOfFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1')).toBe(0)
    // After 1.e4: one half-move played, and it is Black to move.
    expect(plyOfFen('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1')).toBe(1)
    expect(plyOfFen('nonsense')).toBeNull()
  })

  test('a request the route cannot answer is refused, not crashed on', async ({ request }) => {
    // A link that names no game is a bad request.
    const malformed = await request.get(
      `/api/puzzles/game-history?gameUrl=not-a-url&fen=${encodeURIComponent(START_FEN)}`
    )
    expect(malformed.status()).toBe(400)
    expect((await malformed.json()).error.code).toBe('INVALID_GAME_URL')

    // A real-looking game that is not there is not the caller's fault, and is
    // answered the same way every time: no history to rewind to.
    const gone = await request.get(
      `/api/puzzles/game-history?gameUrl=${encodeURIComponent('https://lichess.org/zzzzzzzz#7')}&fen=${encodeURIComponent(AFTER_E4)}`
    )
    expect(gone.status()).toBe(404)
    expect((await gone.json()).error.code).toBe('HISTORY_UNAVAILABLE')

    // A position at the opening array needs no game at all.
    const opening = await request.get(
      `/api/puzzles/game-history?gameUrl=${encodeURIComponent('https://lichess.org/787zsVup/black#48')}&fen=${encodeURIComponent(START_FEN)}`
    )
    expect(opening.status()).toBe(200)
    expect((await opening.json()).moves).toEqual([])
  })

  test('the tab walks the whole game back, one move at a time', async ({ page }) => {
    await openPuzzleTab(page)
    const controls = page.getByTestId('puzzle-move-controls')
    const previous = controls.getByRole('button', { name: 'حرکت قبلی' })

    /** The half-move the board is on, read off whichever row is active. */

    // The game is fetched the first time the walk reaches towards the past, and
    // that press still moves the board: it walks the puzzle's own moves while the
    // request is in flight. Where it ends up is the puzzle's own start either way
    // — ply 0 of the line the tab had, or ply N of the line it now has.
    await previous.click()

    // A game from years of public play may or may not still be there, and either
    // way the tab says nothing about it: the only visible difference is how far
    // back the walk goes. So this waits for the answer and then reads the list.
    await settleGameHistory(page)
    const walkedTheWholeGame =
      (await controls.locator('button').last().getAttribute('title')) === 'شروع بازی'
    const start = await activePly(page)
    await controls.getByRole('button', { name: 'حرکت بعدی' }).click()
    await expect.poll(() => activePly(page)).toBe(start + 1)
    await previous.click()
    await expect.poll(() => activePly(page)).toBe(start)

    // Walk back, one press at a time, for as far as this puzzle has a past.
    for (let press = 0; press < 400; press += 1) {
      if (await previous.isDisabled()) break
      await previous.click()
    }
    await expect.poll(() => activePly(page)).toBe(0)

    // The walk stopped before the first move, which the list has no row for: it is
    // moves only, so nothing in the panel says where the walk ended and the board is
    // the only account of it.
    await expect(page.locator('[aria-current="true"]')).toHaveCount(0)
    await expect(page.locator('[data-testid^="puzzle-move-mark-"]')).toHaveCount(0)
    if (walkedTheWholeGame) {
      await expect(page.locator('[data-testid^="chess-square-"] img')).toHaveCount(32)
    }

    // And the puzzle is playable either way.
    const puzzle = await shownPuzzle(page)
    const solverMove = positionSolverFaces(puzzle).moves({ verbose: true }).find(
      (move) => `${move.from}${move.to}${move.promotion ?? ''}` === solverMovesOf(puzzle)[0]
    )!
    await controls.getByRole('button', { name: 'حرکت بعدی' }).click()
    await expect(page.getByTestId(`chess-square-${solverMove.from}`)).toBeEnabled()
  })
})

test.describe('puzzle state endpoint', () => {
  test('a player with no history reads the Lichess starting point', async ({ request }) => {
    const state = await readState(request, guestKey('fresh'))
    expect(state.rating.rating).toBe(DEFAULT_PUZZLE_RATING)
    expect(state.seenIds).toEqual([])
  })

  test('a short or missing player key is rejected', async ({ request }) => {
    expect((await request.get('/api/puzzles/state')).status()).toBe(400)
    expect((await request.get('/api/puzzles/state?playerKey=ab')).status()).toBe(400)
  })

  test('a puzzle rating outside the catalogue range is rejected', async ({ request }) => {
    const playerKey = guestKey('validate')
    for (const puzzleRating of [1, 399, 3201, Number.NaN, 'high']) {
      const result = await submit(request, {
        playerKey,
        puzzleId: 'validate-puzzle',
        puzzleRating,
        puzzleDeviation: 80,
        solved: true,
        hintUsed: false,
      })
      expect(result.status, `rating ${puzzleRating}`).toBe(400)
    }
  })

  test('a malformed body is rejected rather than recorded', async ({ request }) => {
    const playerKey = guestKey('malformed')
    for (const body of [
      { playerKey },
      { playerKey, puzzleId: 'x' },
      { playerKey, puzzleId: 'x'.repeat(64), puzzleRating: 1500, puzzleDeviation: 80 },
      { playerKey, puzzleId: 'ok', puzzleRating: 1500, puzzleDeviation: 5 },
      { playerKey, puzzleId: 'ok', puzzleRating: 1500, puzzleDeviation: 900 },
    ]) {
      const result = await submit(request, body)
      expect(result.status, JSON.stringify(body)).toBe(400)
    }
  })
})
