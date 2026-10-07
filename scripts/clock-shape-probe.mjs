/**
 * Records what the server does to a room's clock fields on a single move.
 *
 * The optimistic update has to mirror these exactly, otherwise the board jumps to
 * a position while the clocks disagree with it for a second.
 */
const BASE = 'http://127.0.0.1:3001'
const FEN_START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

const created = await fetch(`${BASE}/api/chess/rooms`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    name: 'clock-shape',
    timeControlMinutes: 10,
    incrementSeconds: 3,
    clientId: `shape-${Math.random()}`,
  }),
})
const room = await created.json()
if (!created.ok) throw new Error(`create ${created.status}: ${JSON.stringify(room)}`)
const { roomId } = room.snapshot
const whiteToken = room.session.token

const join = await fetch(`${BASE}/api/chess/rooms/${roomId}/join`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 'clock-shape-b', clientId: `shape-b-${Math.random()}` }),
})
const joined = await join.json()
if (!join.ok) throw new Error(`join ${join.status}: ${JSON.stringify(joined)}`)

const before = (await (await fetch(`${BASE}/api/chess/rooms/${roomId}`, {
  headers: { 'x-room-token': whiteToken },
})).json()).snapshot

await new Promise((r) => setTimeout(r, 1500))

const moved = await fetch(`${BASE}/api/chess/rooms/${roomId}/move`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ token: whiteToken, from: 'e2', to: 'e4' }),
})
const movedBody = await moved.json()
if (!moved.ok) throw new Error(`move ${moved.status}: ${JSON.stringify(movedBody)}`)
const after = movedBody.snapshot

const clock = (s) => ({
  turn: s.turn,
  activeSince: s.activeSince,
  whiteTimeMs: s.whiteTimeMs,
  blackTimeMs: s.blackTimeMs,
  incrementMs: s.incrementMs,
  status: s.status,
  firstMove: s.firstMove ?? null,
  version: s.version,
})

console.log('before:', JSON.stringify(clock(before), null, 2))
console.log('after :', JSON.stringify(clock(after), null, 2))
console.log(
  '\nactiveSince changed:',
  before.activeSince !== after.activeSince,
  '| was',
  before.activeSince,
  '-> now',
  after.activeSince
)
console.log(
  'white delta:',
  after.whiteTimeMs - before.whiteTimeMs,
  'ms | black delta:',
  after.blackTimeMs - before.blackTimeMs,
  'ms | increment',
 after.incrementMs
)
console.log('\nmoves entry:', JSON.stringify(after.moves[after.moves.length - 1], null, 2))
console.log('lastMove:', JSON.stringify(after.lastMove))
console.log('pgn tail:', JSON.stringify(after.pgn.slice(-60)))