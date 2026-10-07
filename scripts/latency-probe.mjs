/**
 * Measures how long a move takes to become visible to the opponent.
 *
 * The client learns about moves by polling, so this reproduces exactly what the
 * browser does: seat two players, move as one, then poll as the other at the same
 * cadence the app uses and record the delay until the new position shows up.
 */
const BASE = 'http://127.0.0.1:3001'

const json = (r) => r.json()
const ms = (a, b) => Math.round(b - a)

async function createRoom(name) {
  const res = await fetch(`${BASE}/api/chess/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      timeControlMinutes: 10,
      incrementSeconds: 0,
      clientId: `lat-${name}-${Math.random()}`,
    }),
  })
  const body = await res.json()
  if (!res.ok) throw new Error(`createRoom ${res.status}: ${JSON.stringify(body)}`)
  return { roomId: body.snapshot.roomId, token: body.session.token }
}

async function joinRoom(roomId, name) {
  const res = await fetch(`${BASE}/api/chess/rooms/${roomId}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, clientId: `lat-${name}-${Math.random()}` }),
  })
  const body = await res.json()
  if (!res.ok) throw new Error(`joinRoom ${res.status}: ${JSON.stringify(body)}`)
  return body.session.token
}

async function makeMove(roomId, token, from, to) {
  const t0 = performance.now()
  const res = await fetch(`${BASE}/api/chess/rooms/${roomId}/move`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, from, to }),
  })
  const body = await json(res)
  const t1 = performance.now()
  if (!res.ok) throw new Error(`makeMove ${res.status}: ${JSON.stringify(body)}`)
  return { serverMs: ms(t0, t1), fen: body.snapshot.fen }
}

/**
 * Polls exactly as subscribeToRoom does: one request, wait, repeat. Reports how long
 * the mover's own POST took, how long a single poll costs, and the total delay until
 * the opponent's next poll carries the move.
 */
async function pollUntilMoved(roomId, token, previousFen, intervalMs, maxWaitMs) {
  const start = performance.now()
  const pollCosts = []
  let polls = 0
  while (performance.now() - start < maxWaitMs) {
    const t0 = performance.now()
    const res = await fetch(
      `${BASE}/api/chess/rooms/${roomId}?version=0`,
      { headers: { 'x-room-token': token }, cache: 'no-store' }
    )
    const t1 = performance.now()
    pollCosts.push(ms(t0, t1))
    polls += 1
    // Ask without a version so the body always comes back; the real client sends its
    // version and gets a 304, but the round trip cost is what is being measured here.
    const body = await res.json()
    // Guard against a false success: an error body has no `snapshot`, and comparing
    // undefined against the old FEN would look like "the move arrived".
    if (!res.ok) {
      throw new Error(`poll failed ${res.status}: ${JSON.stringify(body).slice(0, 300)}`)
    }
    if (!body?.snapshot?.fen) {
      throw new Error(`poll returned no snapshot: ${JSON.stringify(body).slice(0, 300)}`)
    }
    if (body.snapshot.fen !== previousFen) {
      return { deliveryMs: ms(start, t1), polls, pollCosts }
    }
    const wait = intervalMs - (performance.now() - start) % intervalMs
    await new Promise((r) => setTimeout(r, Math.max(0, wait)))
  }
  return { deliveryMs: -1, polls, pollCosts }
}

const avg = (xs) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0)

async function trial(index, intervalMs) {
  const white = await createRoom(`lat-w-${index}`)
  const black = await joinRoom(white.roomId, `lat-b-${index}`)
  // Let the room turn active.
  await new Promise((r) => setTimeout(r, 1200))
  const move = await makeMove(white.roomId, white.token, 'e2', 'e4')
  const seen = await pollUntilMoved(white.roomId, black, 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', intervalMs, 20000)
  return { serverMs: move.serverMs, ...seen, avgPollMs: avg(seen.pollCosts) }
}

const intervalMs = Number(process.argv[2] ?? 1000)
const trials = Number(process.argv[3] ?? 5)

console.log(`polling every ${intervalMs}ms, ${trials} trials\n`)
const rows = []
for (let i = 0; i < trials; i += 1) {
  try {
    const r = await trial(i, intervalMs)
    rows.push(r)
    console.log(
      `trial ${i + 1}: POST ${r.serverMs}ms | poll avg ${r.avgPollMs}ms | ` +
      `opponent saw move after ${r.deliveryMs}ms (${r.polls} polls)`
    )
  } catch (e) {
    console.log(`trial ${i + 1}: FAILED ${e.message}`)
  }
}

const ok = rows.filter((r) => r.deliveryMs >= 0)
if (ok.length) {
  console.log(`\n--- summary (${ok.length}/${trials}) ---`)
  console.log(`move POST (mover's own board): avg ${avg(ok.map((r) => r.serverMs))}ms`)
  console.log(`single poll round trip:        avg ${avg(ok.map((r) => r.avgPollMs))}ms`)
  console.log(`opponent sees the move:        avg ${avg(ok.map((r) => r.deliveryMs))}ms`)
  console.log(`worst case seen:               ${Math.max(...ok.map((r) => r.deliveryMs))}ms`)
}
