import { chromium } from '@playwright/test'
import { readFileSync } from 'node:fs'

const env = {}
for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const [k, ...rest] = line.trim().split('=')
  if (k && !k.startsWith('#')) env[k] = rest.join('=').replace(/^["']|["']$/g, '')
}
const url = env.SUPABASE_URL
const key = env.SUPABASE_SERVICE_ROLE_KEY

const fmt = (cp) => {
  const MATE = 10000
  if (Math.abs(cp) >= 9991) {
    const plies = MATE - Math.abs(cp)
    if (plies === 0) return '#'
    return `${cp > 0 ? '' : '-'}M${Math.ceil(plies / 2)}`
  }
  const pawns = Math.max(-1000, Math.min(1000, cp)) / 100
  return `${pawns > 0 ? '' : pawns < 0 ? '-' : ''}${Math.abs(pawns).toFixed(1)}`
}
const barText = async (page) =>
  (await page.getByTestId('evaluation-bar').textContent())?.trim() ?? ''
const waitFor = async (fn, timeout = 60000, step = 250) => {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const value = await fn()
    if (value) return value
    await new Promise((r) => setTimeout(r, step))
  }
  throw new Error('timed out')
}

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1200, height: 1000 } })
let roomId = ''
try {
  await page.goto('http://127.0.0.1:3001/bot', { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.clear())
  await page.reload({ waitUntil: 'networkidle' })
  await page.getByTestId('bot-level-1100').click()
  await page.waitForURL(/\/online\?room=/, { timeout: 60000 })
  roomId = new URL(page.url()).searchParams.get('room') ?? ''
  await page.getByTestId('chess-square-e2').waitFor({ timeout: 60000 })

  const answers = new Map()
  page.on('response', async (response) => {
    if (!response.url().includes('/api/chess/bot-live-review')) return
    try {
      const body = await response.json()
      if (response.ok() && typeof body.ply === 'number') answers.set(body.ply, body)
    } catch {}
  })

  await page.getByTestId('chess-square-e2').click()
  await page.getByTestId('chess-square-e4').click()

  const movesCount = async () => {
    const res = await fetch(`${url}/rest/v1/game_moves?room_id=eq.${roomId}&select=ply`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    })
    return (await res.json()).length
  }
  await waitFor(async () => (await movesCount()) >= 2)
  await waitFor(() => answers.has(1) && answers.has(2))

  const liveText = await waitFor(async () => ((await barText(page)) ? await barText(page) : null))
  console.log('live bar:', liveText, 'expected for ply 2:', fmt(answers.get(2).evaluationCp))

  await page.getByTitle('حرکت قبلی').click()
  const expectedPly1 = fmt(answers.get(1).evaluationCp)
  const reviewedPly1 = await waitFor(async () => {
    const text = await barText(page)
    return text === expectedPly1 ? text : null
  })
  console.log('stepped back bar:', reviewedPly1, 'expected for ply 1:', expectedPly1)

  await page.getByTitle('حرکت اول').click()
  const expectedPly0 = fmt(answers.get(1).evalBeforeCp)
  const reviewedPly0 = await waitFor(async () => {
    const text = await barText(page)
    return text === expectedPly0 ? text : null
  })
  console.log('start position bar:', reviewedPly0, 'expected for ply 0:', expectedPly0)

  await page.getByTitle('حرکت آخر').click()
  await waitFor(async () => {
    const text = await barText(page)
    return text === fmt(answers.get(2).evaluationCp) ? text : null
  })
  console.log('back to live bar matches final:', await barText(page))
  console.log('RESULT: OK')
} finally {
  if (roomId) {
    const headers = { apikey: key, Authorization: `Bearer ${key}` }
    for (const table of ['game_moves', 'game_chat', 'game_sessions', 'games']) {
      await fetch(`${url}/rest/v1/${table}?room_id=eq.${roomId}`, { method: 'DELETE', headers })
    }
  }
  await browser.close()
}
