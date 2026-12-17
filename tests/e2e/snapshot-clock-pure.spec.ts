import { expect, test } from '@playwright/test'

import { adoptSnapshot } from '@/lib/chess/snapshot-clock'
import type { RoomSnapshot } from '@/lib/chess/types'

const raw = {
  roomId: 'r1',
  status: 'active',
  turn: 'black',
  fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
  activeSince: 1000,
  whiteTimeMs: 300000,
  blackTimeMs: 300000,
} as RoomSnapshot

const base = { ...raw, clocksTakenAt: 5000 } as RoomSnapshot

test('a duplicated snapshot does not re-anchor the running clock', () => {
  const adopted = adoptSnapshot({ ...raw, version: 4 }, base, 9000)
  expect(adopted.clocksTakenAt).toBe(5000)
})

test('a drained poll moves the anchor to its arrival', () => {
  const adopted = adoptSnapshot(
    { ...raw, version: 5, blackTimeMs: 297401 },
    base,
    9000,
  )
  expect(adopted.blackTimeMs).toBe(297401)
  expect(adopted.clocksTakenAt).toBe(9000)
})

test('a control-action response with an undrained row does not push the clock back', () => {
  const adopted = adoptSnapshot(
    { ...raw, version: 5, drawOffer: { fromPlayerId: 'p1', fromPlayerName: 'x' } },
    { ...base, blackTimeMs: 297401 },
    9000,
  )
  expect(adopted.blackTimeMs).toBe(297401)
  expect(adopted.clocksTakenAt).toBe(5000)
  expect(adopted.drawOffer).toBeDefined()
})

test('a move with an increment accepts the new clock and starts a new anchor', () => {
  const adopted = adoptSnapshot(
    {
      ...raw,
      version: 5,
      fen: 'rnbqkbnr/pppppppp/8/8/3PP3/8/PPP2PPP/RNBQKBNR b KQkq - 0 2',
      turn: 'white',
      activeSince: 8000,
      blackTimeMs: 300000,
      whiteTimeMs: 302500,
    },
    base,
    9000,
  )
  expect(adopted.whiteTimeMs).toBe(302500)
  expect(adopted.clocksTakenAt).toBe(9000)
})
