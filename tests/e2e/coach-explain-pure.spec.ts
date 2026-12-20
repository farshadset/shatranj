import { expect, test } from '@playwright/test'

import { conceptsForMove, explainAt, explainPosition } from '@/lib/coach/explain'
import { coachAudioKey, parseCoachAudioManifest } from '@/lib/coach/audio-bank'
import { coachLine } from '@/lib/coach/commentary'
import { openingAt } from '@/lib/coach/openings'
import type { AnalysisMove } from '@/lib/chess/analysis/types'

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

  test('does not call a pawn pinned when it can capture the pinner', () => {
    expect(kinds('r4rk1/1p3ppp/2n1b3/3B4/8/8/8/4K3 w - - 0 1', 'Bxc6')).not.toContain('pin')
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
      ['7k/8/b7/8/n7/8/8/1R5K w - - 0 1', 'Ra1'],
      ['7k/6n1/8/8/8/B1Q5/8/4K3 w - - 0 1', 'Bb2'],
      ['7k/8/8/8/8/8/8/RNn4K w - - 0 1', 'Nd2'],
      ['q6k/8/1n6/2B5/8/8/7K/R7 w - - 0 1', 'Bxb6'],
      ['6rk/6pp/7N/8/8/8/8/K7 w - - 0 1', 'Nf7#'],
      ['7k/8/3p4/2p1P3/3P4/8/8/K7 w - - 0 1', 'exd6'],
      ['7k/8/8/3n4/3PP3/8/8/K7 w - - 0 1', 'exd5'],
      ['7k/8/2p5/8/2PP4/8/8/K7 w - - 0 1', 'c5'],
      ['7k/8/8/8/2P5/8/3P4/K7 w - - 0 1', 'd4'],
      ['7k/8/8/8/2NP1P2/8/8/K7 w - - 0 1', 'Ne5'],
      ['4k3/8/8/8/8/8/8/4KB2 w - - 0 1', 'Bg2'],
      ['7k/8/8/8/3PP3/2P5/8/K7 w - - 0 1', 'e5'],
      ['7k/8/8/8/3P4/2P1P3/5P2/K7 w - - 0 1', 'f4'],
      ['7k/pp6/8/2p5/3P4/8/PP6/K7 w - - 0 1', 'dxc5'],
      ['7k/8/8/8/8/8/8/R6K w - - 0 1', 'Rd1'],
      ['7k/3p4/8/8/8/8/8/R6K w - - 0 1', 'Rd1'],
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

  test('names the opponent’s best move after their bad move, never the reader’s', () => {
    const move: AnalysisMove = {
      ply: 1,
      san: 'e4',
      from: 'e2',
      to: 'e4',
      piece: 'p',
      color: 'white',
      class: 'mistake',
      expectedPointsLost: 0.15,
      cpLoss: 400,
      isBestMove: false,
      bestMoveSan: 'd4',
      bestMoveFrom: 'd2',
      bestMoveTo: 'd4',
      note: null,
      evalBeforeCp: 20,
      evalAfterCp: -180,
      thinkMs: 1500,
    }
    for (const moveClass of ['inaccuracy', 'mistake', 'blunder'] as const) {
      for (let seed = 0; seed < 8; seed += 1) {
        const gameKey = `opponent-${moveClass}-${seed}`
        const ply = 2 * seed + 1
        const line = coachLine('babak', {
          move: { ...move, ply, class: moveClass },
          mover: 'حریف',
          gameKey,
          readerColor: 'black',
        })
        const explanation = explainPosition(
          'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
          'e4',
          {
            gameKey,
            ply,
            moveClass,
            bestMoveSan: 'd4',
            readerColor: 'black',
          },
        )
        const text = `${line} ${explanation?.reasons.join(' ')}`
        expect(text).toContain('d4')
        expect(text).not.toContain('جوابت')
        expect(text).not.toContain('اشتباه کردی')
      }
    }
  })

  test('attributes the best alternative to the mover, not the next player', () => {
    for (const moveClass of ['inaccuracy', 'mistake', 'blunder'] as const) {
      const explanation = explainPosition(
        'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        'e4',
        {
          gameKey: `opponent-${moveClass}`,
          moveClass,
          bestMoveSan: 'd4',
          readerColor: 'black',
        },
      )
      expect(explanation?.reasons.join(' ')).toContain('d4')
      expect(explanation?.text).not.toContain('بهترین جوابت')
      expect(explanation?.text).not.toContain('اشتباه کردی')
    }
  })

  test('does not offer a better alternative for a move that lost nothing', () => {
    const move: AnalysisMove = {
      ply: 1,
      san: 'g8=Q',
      from: 'g7',
      to: 'g8',
      piece: 'p',
      color: 'white',
      class: 'excellent',
      expectedPointsLost: 0,
      cpLoss: 0,
      isBestMove: false,
      bestMoveSan: 'Re4',
      bestMoveFrom: 'c4',
      bestMoveTo: 'e4',
      note: null,
      evalBeforeCp: 1713,
      evalAfterCp: 9998,
      thinkMs: 0,
    }
    for (const moveClass of ['good', 'excellent'] as const) {
      for (let seed = 0; seed < 16; seed += 1) {
        const line = coachLine('babak', {
          move: { ...move, class: moveClass, ply: 2 * seed + 1 },
          mover: 'farshad',
          gameKey: `solid-${seed}`,
          readerColor: 'white',
        })
        expect(line).not.toContain('Re4')
        expect(line).not.toMatch(/بهتر بود|بهتر هم می‌شد|انتخاب بهتری/)
      }
    }
  })

  test('does not call a losing opponent advantaged or the game close', () => {
    const move: AnalysisMove = {
      ply: 1,
      san: 'Qb8',
      from: 'b8',
      to: 'd7',
      piece: 'q',
      color: 'black',
      class: 'inaccuracy',
      expectedPointsLost: 0.08,
      cpLoss: 160,
      isBestMove: false,
      bestMoveSan: 'Qd7',
      bestMoveFrom: 'b8',
      bestMoveTo: 'd7',
      note: null,
      evalBeforeCp: 1500,
      evalAfterCp: 1340,
      thinkMs: 1200,
    }
    for (const moveClass of ['best', 'good', 'excellent', 'inaccuracy', 'mistake', 'blunder'] as const) {
      for (let seed = 0; seed < 16; seed += 1) {
        const line = coachLine('babak', {
          move: { ...move, class: moveClass, ply: 2 * seed + 1 },
          mover: 'Maia',
          gameKey: `losing-${moveClass}-${seed}`,
          readerColor: 'white',
        })
        expect(line).not.toContain('برتری‌اش')
        expect(line).not.toContain('بازی نزدیکه')
        expect(line).not.toContain('دفاع رو جدی بگیر')
        expect(line).not.toContain('حریف تعادل رو حفظ کرد')
      }
    }
  })

  test('does not name an opening while the prefix matches more than one', () => {
    expect(openingAt(['e4', 'e5'])).toBeNull()
    expect(openingAt(['e4', 'e5', 'Nf3', 'Nc6'])).toBeNull()
    expect(openingAt(['e4', 'e5', 'Nf3', 'Nf6'])).toBeNull()
    expect(openingAt(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'])?.name).toBe('پیشایش اسپانیایی')
  })
})

test.describe('coach explainer expanded concepts', () => {
  test('uses آچمز in the pin sentence', () => {
    const explanation = explainPosition(
      '4k3/8/2n5/8/8/8/4B3/4K3 w - - 0 1',
      'Bb5',
      { gameKey: 'pin', moveClass: 'best' },
    )
    expect(explanation?.text).toContain('آچمز')
    expect(explanation?.text).not.toContain('پین')
  })

  test('finds an x-ray through equal pieces', () => {
    expect(kinds('7k/8/b7/8/n7/8/8/1R5K w - - 0 1', 'Ra1')).toContain('x-ray')
    for (let seed = 0; seed < 20; seed += 1) {
      const explanation = explainPosition(
        '7k/8/b7/8/n7/8/8/1R5K w - - 0 1',
        'Ra1',
        { gameKey: `x-ray-${seed}`, moveClass: 'excellent' },
      )
      expect(explanation?.lines.join(' ')).toContain('ایکس‌ری')
      expect(explanation?.lines.join(' ')).not.toMatch(/جلوی دید .+ نیست/)
    }
  })

  test('finds a queen and bishop battery', () => {
    const fen = '7k/6n1/8/8/8/B1Q5/8/4K3 w - - 0 1'
    expect(kinds(fen, 'Bb2')).toContain('battery')
  })

  test('warns when the battery is the opponent’s', () => {
    const explanation = explainPosition(
      '7k/6n1/8/8/8/B1Q5/8/4K3 w - - 0 1',
      'Bb2',
      { gameKey: 'battery', moveClass: 'excellent', readerColor: 'black' },
    )
    expect(explanation?.danger).toContain('ولی الان وزیر و فیل حریف باتری ساختن')
    expect(explanation?.lines.at(-1)).toBe(explanation?.danger)
  })

  test('warns about a mate in one left to the opponent', () => {
    const explanation = explainPosition(
      '6k1/p4ppp/8/8/8/8/8/4R1K1 b - - 0 1',
      'a6',
      { gameKey: 'mate-one', moveClass: 'mistake', readerColor: 'black' },
    )
    expect(explanation?.danger).toContain('ولی الان حریف با Re8# ماتت می‌کنه')
  })

  test('warns on a severe engine drop only for the reader', () => {
    const options = {
      gameKey: 'drop',
      moveClass: 'blunder',
      evalBeforeCp: 20,
      evalAfterCp: -300,
    }
    const reader = explainPosition(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      'e4',
      { ...options, readerColor: 'white' },
    )
    expect(reader?.danger).toContain('ولی الان ارزیابی موتور به ضرر تو افتاده')
    const safe = explainPosition(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      'e4',
      { ...options, readerColor: 'black' },
    )
    expect(safe?.danger).toBeNull()
    const stillWinning = explainPosition(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      'e4',
      {
        gameKey: 'drop-while-winning',
        moveClass: 'good',
        evalBeforeCp: 900,
        evalAfterCp: 650,
        readerColor: 'white',
      },
    )
    expect(stillWinning?.danger).toBeNull()
  })

  test('warns on a forced mate after the move', () => {
    const explanation = explainPosition(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      'e4',
      {
        gameKey: 'forced',
        moveClass: 'blunder',
        evalBeforeCp: 0,
        evalAfterCp: -10_000,
        readerColor: 'white',
      },
    )
    expect(explanation?.danger).toContain('مات اجباری')
  })

  test('finds discovered attacks and removing a defender', () => {
    expect(kinds('7k/8/8/8/8/8/8/RNn4K w - - 0 1', 'Nd2')).toContain('discovered-attack')
    expect(kinds('q6k/8/1n6/2B5/8/8/7K/R7 w - - 0 1', 'Bxb6')).toContain('remove-defender')
  })

  test('names a smothered mate as its own concept', () => {
    expect(kinds('6rk/6pp/7N/8/8/8/8/K7 w - - 0 1', 'Nf7#')).toEqual(['smothered-mate'])
  })

  test('finds passed, isolated, doubled and IQP pawns', () => {
    expect(kinds('7k/8/3p4/2p1P3/3P4/8/8/K7 w - - 0 1', 'exd6')).toContain('passed-pawn')
    expect(kinds('7k/8/8/3n4/3PP3/8/8/K7 w - - 0 1', 'exd5')).toEqual(
      expect.arrayContaining(['iqp', 'doubled-pawns']),
    )
  })

  test('finds backward and hanging pawns', () => {
    expect(kinds('7k/8/2p5/8/2PP4/8/8/K7 w - - 0 1', 'c5')).toContain('backward-pawn')
    expect(kinds('7k/8/8/8/2P5/8/3P4/K7 w - - 0 1', 'd4')).toContain('hanging-pawns')
  })

  test('finds outposts and fianchetto', () => {
    expect(kinds('7k/8/8/8/2NP1P2/8/8/K7 w - - 0 1', 'Ne5')).toContain('outpost')
    expect(kinds('4k3/8/8/8/8/8/8/4KB2 w - - 0 1', 'Bg2')).toContain('fianchetto')
  })

  test('finds pawn chains, stonewalls and a pawn majority', () => {
    expect(kinds('7k/8/8/8/3PP3/2P5/8/K7 w - - 0 1', 'e5')).toContain('pawn-chain')
    expect(kinds('7k/8/8/8/3P4/2P1P3/5P2/K7 w - - 0 1', 'f4')).toContain('stonewall')
    expect(kinds('7k/pp6/8/2p5/3P4/8/PP6/K7 w - - 0 1', 'dxc5')).toContain('pawn-majority')
  })

  test('finds open and semi-open rook files', () => {
    expect(kinds('7k/8/8/8/8/8/8/R6K w - - 0 1', 'Rd1')).toContain('open-file')
    expect(kinds('7k/3p4/8/8/8/8/8/R6K w - - 0 1', 'Rd1')).toContain('semi-open-file')
  })

  test('turns a brilliant sacrifice note into a فدا line', () => {
    const explanation = explainPosition(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      'e4',
      { gameKey: 'sac', moveClass: 'brilliant', note: 'فدای وزیر' },
    )
    expect(explanation?.concepts.map((concept) => concept.kind)).toContain('sacrifice')
    expect(explanation?.text).toContain('فدا')
  })
})

test.describe('coach saved audio bank', () => {
  test('keys clips by normalized text and rejects paths', () => {
    const bank = parseCoachAudioManifest([
      { file: 'abc.m4a', text: '  سلام   مربی  ' },
      { file: '../secret.m4a', text: 'x' },
      { file: 'def.m4a', text: 'سلام مربی' },
      { file: 'ghi.opus', text: 'جملهٔ دوم' },
    ])
    expect(bank.get(coachAudioKey('سلام مربی'))).toBe('/coach-audio/abc.m4a')
    expect(bank.get(coachAudioKey('جملهٔ دوم'))).toBe('/coach-audio/ghi.opus')
    expect(bank.size).toBe(2)
  })

  test('turns a malformed manifest into an empty bank', () => {
    expect(parseCoachAudioManifest(null).size).toBe(0)
    expect(parseCoachAudioManifest({}).size).toBe(0)
  })
})
