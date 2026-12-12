import { expect, test } from '@playwright/test'

import { conceptsForMove, explainAt, explainPosition } from '@/lib/coach/explain'

/**
 * The coach's explainer is rules over the board, so it is tested without a browser,
 * a database or an engine: fixed positions, one move, and the concepts the position
 * actually proves. A case here is a promise that the coach cannot name an idea the
 * position does not contain.
 */

const kinds = (fen: string, san: string) =>
  (conceptsForMove(fen, san) ?? []).map((concept) => concept.kind)

test.describe('coach explainer concepts', () => {
  test('finds a knight fork on king and rook', () => {
    const concepts = conceptsForMove('r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1', 'Nc7+') ?? []
    const fork = concepts.find((concept) => concept.kind === 'fork')
    expect(fork).toBeDefined()
    expect(fork?.targets.join(' ')).toContain('شاه e8')
    expect(fork?.targets.join(' ')).toContain('رخ a8')
  })

  test('finds an undefended piece', () => {
    expect(kinds('4k3/8/8/3b4/8/8/8/4K1N1 w - - 0 1', 'Nf3')).toContain('hanging')
  })

  test('finds a pin and names what stands behind it', () => {
    const concepts = conceptsForMove('4k3/8/2n5/8/8/8/4B3/4K3 w - - 0 1', 'Bb5') ?? []
    const pin = concepts.find((concept) => concept.kind === 'pin')
    expect(pin).toBeDefined()
    expect(pin?.targets).toEqual(['اسب c6', 'شاه e8'])
  })

  test('does not announce a pin that was already there', () => {
    expect(kinds('4k3/p7/2n5/8/8/8/4B3/4K3 b - - 0 1', 'a6')).not.toContain('pin')
  })

  test('finds a discovered check', () => {
    expect(kinds('4k3/8/8/8/8/8/4B3/4R1K1 w - - 0 1', 'Bc4')).toContain('discovered-check')
  })

  test('finds a back-rank mate threat', () => {
    expect(kinds('6k1/5ppp/8/8/8/8/8/4R1K1 w - - 0 1', 'Kf1')).toContain('back-rank')
  })

  test('finds a promotion', () => {
    expect(kinds('8/P7/8/8/8/8/7k/4K3 w - - 0 1', 'a8=Q')).toContain('promotion')
  })

  test('names en passant and the two castles', () => {
    expect(kinds('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 2', 'exd6')).toContain('en-passant')

    const castling = (san: 'O-O' | 'O-O-O') =>
      (conceptsForMove('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', san) ?? []).find(
        (concept) => concept.kind === 'castle',
      )?.targets
    expect(castling('O-O')).toEqual(['قلعه کوچک'])
    expect(castling('O-O-O')).toEqual(['قلعه بزرگ'])
  })

  test('reports a delivered mate as mate and nothing else', () => {
    const explanation = explainAt(
      ['f3', 'e5', 'g4', 'Qh4#'].map((san) => ({ san })),
      3,
      { gameKey: 'fools', moveClass: 'blunder' },
    )
    expect(explanation?.concepts.map((concept) => concept.kind)).toEqual(['mate'])
  })

  test('claims nothing on a quiet opening move', () => {
    expect(
      conceptsForMove('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'e4'),
    ).toEqual([])
  })

  test('returns null for an illegal move or a ply outside the game', () => {
    expect(conceptsForMove('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'e5')).toBeNull()
    expect(explainAt([{ san: 'e4' }], 3, { gameKey: 'g' })).toBeNull()
    expect(explainAt([{ san: 'not-a-move' }], 0, { gameKey: 'g' })).toBeNull()
  })
})

test.describe('coach explainer lines', () => {
  const options = {
    gameKey: 'demo',
    moveClass: 'blunder',
    bestMoveSan: 'Qxf7#',
    replySan: 'Nf6',
  }

  test('is deterministic: the same move reads the same every time', () => {
    const first = explainPosition('r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1', 'Nc7+', options)
    const second = explainPosition('r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1', 'Nc7+', options)
    expect(first?.text).toBe(second?.text)
  })

  test('never leaks an unfilled placeholder', () => {
    for (const [fen, san] of [
      ['r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1', 'Nc7+'],
      ['4k3/8/8/3b4/8/8/8/4K1N1 w - - 0 1', 'Nf3'],
      ['4k3/8/2n5/8/8/8/4B3/4K3 w - - 0 1', 'Bb5'],
      ['6k1/5ppp/8/8/8/8/8/4R1K1 w - - 0 1', 'Kf1'],
    ] as const) {
      const explanation = explainPosition(fen, san, options)
      expect(explanation?.text).not.toMatch(/\{[a-z]+\}/)
      expect(explanation?.text.length).toBeGreaterThan(0)
    }
  })

  test('names the opening only while the move is book', () => {
    const book = explainPosition(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      'e4',
      { gameKey: 'opening', moveClass: 'book', opening: 'King’s Pawn' },
    )
    expect(book?.text).toContain('King’s Pawn')
  })
})
