import { expect, test } from '@playwright/test'

import {
  gameResultText,
  isNoContestTimeout,
  NO_CONTEST_REASON,
} from '@/lib/chess/game-result'
import type { RoomSnapshot } from '@/lib/chess/types'

/**
 * The no-contest timeout: a clock ran out on a side that never moved.
 *
 * Only the fields these helpers read are filled in; the rest of the snapshot
 * belongs to the room and is not part of the question.
 */
const room = (over: Partial<RoomSnapshot>): RoomSnapshot =>
  ({ status: 'active', moves: [], winner: null, drawReason: null, ...over }) as RoomSnapshot

const plies = (count: number) =>
  Array.from({ length: count }, () => ({})) as RoomSnapshot['moves']

test.describe('no-contest timeouts', () => {
  test('a flag on a side that never moved is not a win', () => {
    expect(isNoContestTimeout(room({ status: 'timeout', winner: 'white', moves: plies(1) }))).toBe(true)
    expect(isNoContestTimeout(room({ status: 'timeout', winner: 'white', moves: plies(2) }))).toBe(false)
    expect(isNoContestTimeout(room({ status: 'timeout', winner: 'black', moves: plies(0) }))).toBe(true)
    expect(isNoContestTimeout(room({ status: 'timeout', winner: 'black', moves: plies(1) }))).toBe(false)
    expect(isNoContestTimeout(room({ status: 'timeout', winner: null, moves: plies(1) }))).toBe(false)
    expect(isNoContestTimeout(room({ status: 'draw', winner: null, moves: plies(1) }))).toBe(false)
  })

  test('the card says there was no result, not who won', () => {
    expect(gameResultText(room({ status: 'draw', drawReason: NO_CONTEST_REASON }))).toBe('بدون نتیجه')
    expect(gameResultText(room({ status: 'timeout', winner: 'white', moves: plies(1) }))).toBe(
      'بدون نتیجه',
    )
    // A timeout after both sides played is still a real result: the verdict
    // and the fallen clock are separate lines, the clock's the smaller one.
    expect(gameResultText(room({ status: 'timeout', winner: 'white', moves: plies(2) }))).toBe(
      'سفید برنده شد\nزمان مشکی تمام شد',
    )
  })
})
