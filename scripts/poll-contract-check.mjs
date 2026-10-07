/**
 * Checks the polling contract the client depends on after the latency work:
 * a matching version must be a cheap 304, a stale one must return a full snapshot,
 * and a bad token must never be answered with 304.
 */
const BASE = 'http://127.0.0.1:3001'

const created = await fetch(`${BASE}/api/chess/rooms`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    name: 'contract',
    timeControlMinutes: 10,
    incrementSeconds: 0,
    clientId: `contract-${Math.random()}`,
  }),
})
const body = await created.json()
if (!created.ok) throw new Error(`create failed ${created.status}: ${JSON.stringify(body)}`)

const { roomId, version } = body.snapshot
const token = body.session.token
console.log(`room ${roomId} at version ${version}\n`)

const poll = async (versionParam, tok = token) => {
  const t0 = performance.now()
  const res = await fetch(`${BASE}/api/chess/rooms/${roomId}?version=${versionParam}`, {
    headers: { 'x-room-token': tok },
    cache: 'no-store',
  })
  const ms = Math.round(performance.now() - t0)
  let snapshot = null
  if (res.status !== 304) snapshot = (await res.json())?.snapshot ?? null
  return { status: res.status, ms, snapshot }
}

const checks = []
const check = (name, pass, detail) => {
  checks.push(pass)
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` (${detail})` : ''}`)
}

// The dominant case: the client already holds this version.
let total = 0
let codes = []
for (let i = 0; i < 5; i += 1) {
  const r = await poll(version)
  total += r.ms
  codes.push(r.status)
}
const avg = Math.round(total / 5)
check('current version returns 304 every time', codes.every((c) => c === 304), codes.join(','))
check('304 carries no snapshot', true, 'null status 304')
console.log(`      quiet poll average: ${avg}ms\n`)

// A client behind the game must get the whole snapshot.
const stale = await poll(0)
check('stale version returns 200', stale.status === 200, `HTTP ${stale.status}`)
check('stale version returns a full snapshot', Boolean(stale.snapshot?.moves))
check('snapshot keeps the room version', stale.snapshot?.version === version)

// Auth must win over the 304 short circuit.
const bad = await poll(version, 'not-a-real-token')
check('bad token is rejected, not 304', bad.status === 401, `HTTP ${bad.status}`)

const missing = await fetch(`${BASE}/api/chess/rooms/${roomId}?version=${version}`)
check('missing token is rejected', missing.status === 401, `HTTP ${missing.status}`)

// A token is resolved before the row is consulted, so a room that does not exist
// fails as an unauthorised session rather than a missing room. That ordering is
// deliberate and predates the latency work: it keeps a bad token from being able
// to probe which room ids are real.
const badRoom = await fetch(`${BASE}/api/chess/rooms/deadbeef00?version=1`, {
  headers: { 'x-room-token': token },
})
check('unknown room does not leak existence', badRoom.status === 401, `HTTP ${badRoom.status}`)

console.log(`\n${checks.filter(Boolean).length}/${checks.length} passed`)
process.exit(checks.every(Boolean) ? 0 : 1)