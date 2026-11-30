import { expect, test } from '@playwright/test'

import { clampImportCount, DEFAULT_IMPORT_GAMES, MAX_IMPORT_GAMES } from '../../src/lib/sync/link-store'
import { readLichessAccount } from '../../src/lib/sync/import'
import { isLichessReconnectError, LICHESS_RECONNECT_MESSAGE } from '../../src/lib/sync/messages'
import { paginationItems } from '../../src/lib/sync/pagination'
import { newestGames } from '../../src/lib/sync/games'
import { resolveSyncOrigin } from '../../src/lib/sync/origin'
import {
  buildSyncReturnUrl,
  normalizeSyncReturnTo,
  SYNC_RETURN_TO,
} from '../../src/lib/sync/return-to'
import {
  chesscomFieldHasCode,
  createChesscomVerificationCode,
  fetchChesscomGames,
  fetchChesscomProfile,
  stripChesscomCode,
} from '../../src/lib/sync/providers/chesscom'
import { fetchLichessGames } from '../../src/lib/sync/providers/lichess'
import {
  landingCategory,
  mergeWithProvider,
  pickProviderCategory,
  pickProviderOverall,
  providerRatingHistory,
  type MergeableGame,
  type ProviderLinkRatings,
} from '../../src/lib/sync/merged-rating-math'
import type { ImportedGame } from '../../src/lib/sync/types'

function request(headers: Record<string, string> = {}): Request {
  return new Request('http://0.0.0.0:3000/api/sync', { headers })
}

function game(externalGameId: string, playedAt: string | null): ImportedGame {
  return {
    externalGameId,
    provider: 'chesscom',
    playedAt,
    rated: true,
    timeClass: 'blitz',
    timeControl: '180',
    result: 'win',
    ownerColor: 'white',
    opponentUsername: null,
    opponentRating: null,
    ownerRating: null,
    opening: null,
    eco: null,
    accuracy: null,
    moveCount: null,
    url: null,
    pgn: null,
  }
}

test.describe('sync public origin', () => {
  test('the configured origin wins over the container origin and forwarded headers', () => {
    const origin = resolveSyncOrigin(
      request({ host: 'chillichess.ir', 'x-forwarded-proto': 'https' }),
      { SYNC_PUBLIC_ORIGIN: 'https://chillichess.ir/some/path' }
    )

    expect(origin).toBe('https://chillichess.ir')
  })

  test('forwarded host and proto are used when no origin is configured', () => {
    const origin = resolveSyncOrigin(
      request({
        host: '0.0.0.0:3000',
        'x-forwarded-host': 'chillichess.ir',
        'x-forwarded-proto': 'https',
      }),
      {}
    )

    expect(origin).toBe('https://chillichess.ir')
  })

  test('the host header is enough for a proxy that only rewrites that', () => {
    const origin = resolveSyncOrigin(
      request({ host: 'chillichess.ir', 'x-forwarded-proto': 'https' }),
      {}
    )

    expect(origin).toBe('https://chillichess.ir')
  })

  test('the request origin is the local fallback', () => {
    expect(resolveSyncOrigin(request(), {})).toBe('http://0.0.0.0:3000')
  })

  test('an invalid configured origin falls back instead of breaking the callback', () => {
    const origin = resolveSyncOrigin(
      request({ host: 'chillichess.ir', 'x-forwarded-proto': 'https' }),
      { SYNC_PUBLIC_ORIGIN: 'not a url' }
    )

    expect(origin).toBe('https://chillichess.ir')
  })
})

test.describe('sync return address', () => {
  test('only the standalone screen and the profile sync tab are allowed', () => {
    expect(normalizeSyncReturnTo(SYNC_RETURN_TO.profileTab)).toBe(SYNC_RETURN_TO.profileTab)
    expect(normalizeSyncReturnTo(SYNC_RETURN_TO.page)).toBe(SYNC_RETURN_TO.page)
    expect(normalizeSyncReturnTo('https://evil.example/steal')).toBe(SYNC_RETURN_TO.page)
    expect(normalizeSyncReturnTo('//evil.example')).toBe(SYNC_RETURN_TO.page)
    expect(normalizeSyncReturnTo('/profile/Bardia.m.a')).toBe(SYNC_RETURN_TO.page)
    expect(normalizeSyncReturnTo(undefined)).toBe(SYNC_RETURN_TO.page)
  })

  test('keeps the profile tab when the callback adds its result', () => {
    expect(
      buildSyncReturnUrl('https://chillichess.ir', SYNC_RETURN_TO.profileTab, {
        linked: 'lichess',
        account: 'alice',
      })
    ).toBe(
      'https://chillichess.ir/?tab=profile&panel=sync&linked=lichess&account=alice'
    )
  })
})

test.describe('chess.com ownership code', () => {
  test('generates six readable characters behind a recognisable prefix', () => {
    const codes = Array.from({ length: 20 }, () => createChesscomVerificationCode())

    for (const code of codes) {
      expect(code).toMatch(/^CC-[2-9A-HJ-NP-Z]{6}$/)
    }
  })

  test('finds the code inside a real location, ignoring case', () => {
    expect(chesscomFieldHasCode('Tehran cc-abc234', 'CC-ABC234')).toBe(true)
    expect(chesscomFieldHasCode('CC-ABC234', 'CC-ABC234')).toBe(true)
  })

  test('does not find a missing, empty or different code', () => {
    expect(chesscomFieldHasCode(null, 'CC-ABC234')).toBe(false)
    expect(chesscomFieldHasCode('', 'CC-ABC234')).toBe(false)
    expect(chesscomFieldHasCode('Tehran', 'CC-ABC234')).toBe(false)
    expect(chesscomFieldHasCode('Tehran CC-ABC235', 'CC-ABC234')).toBe(false)
  })

  test('removes the code from a name without damaging the rest of it', () => {
    expect(stripChesscomCode('Alice CC-ABC234', 'CC-ABC234')).toBe('Alice')
    expect(stripChesscomCode('CC-ABC234 Alice', 'CC-ABC234')).toBe('Alice')
    expect(stripChesscomCode('CC-ABC234', 'CC-ABC234')).toBe('')
  })

  test('keeps the public location from the profile response', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () =>
      Response.json({
        player_id: 123,
        username: 'Alice',
        name: 'Alice',
        location: 'Tehran CC-ABC234',
      })) as typeof fetch

    try {
      const result = await fetchChesscomProfile('alice')
      expect(result.playerId).toBe('123')
      expect(result.location).toBe('Tehran CC-ABC234')
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})

test.describe('import size', () => {
  test('caps every request, including a legacy all-history one, at the latest 2000', () => {
    expect(clampImportCount('all')).toBe(MAX_IMPORT_GAMES)
    expect(clampImportCount(100)).toBe(100)
    expect(clampImportCount(MAX_IMPORT_GAMES + 1)).toBe(MAX_IMPORT_GAMES)
    expect(clampImportCount(undefined)).toBe(DEFAULT_IMPORT_GAMES)
  })
})

test.describe('newest chess.com games', () => {
  test('keeps the requested number, newest first, without mutating the input', () => {
    const games = [
      game('old', '2024-01-01T00:00:00.000Z'),
      game('new', '2024-03-01T00:00:00.000Z'),
      game('mid', '2024-02-01T00:00:00.000Z'),
    ]

    expect(newestGames(games, 2).map((entry) => entry.externalGameId)).toEqual(['new', 'mid'])
    expect(games.map((entry) => entry.externalGameId)).toEqual(['old', 'new', 'mid'])
  })

  test('keeps an undated game after a dated one', () => {
    const games = [
      game('undated', null),
      game('dated', '2024-03-01T00:00:00.000Z'),
    ]

    expect(newestGames(games, 2).map((entry) => entry.externalGameId)).toEqual([
      'dated',
      'undated',
    ])
  })

  test('a zero limit stores nothing', () => {
    expect(newestGames([game('one', '2024-03-01T00:00:00.000Z')], 0)).toEqual([])
  })
})

test.describe('all-history provider reads', () => {
  test('lichess omits its max parameter for an explicit all-history import', async () => {
    const originalFetch = globalThis.fetch
    let requested = ''
    globalThis.fetch = (async (input: unknown) => {
      requested =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input instanceof Request
              ? input.url
              : String(input)
      const line = JSON.stringify({
        id: 'all-game',
        rated: true,
        speed: 'rapid',
        perf: 'rapid',
        variant: 'standard',
        createdAt: 1710000000000,
        status: 'mate',
        winner: 'white',
        players: {
          white: { rating: 1500, user: { name: 'alice', id: 'alice' } },
          black: { rating: 1400, user: { name: 'bob', id: 'bob' } },
        },
        opening: { name: 'Test Opening', eco: 'C00' },
        pgn: '[TimeControl "600+0"]\n[Result "1-0"]\n\n1. e4 e5 1-0',
      })
      return new Response(`${line}\n`, {
        status: 200,
        headers: { 'content-type': 'application/x-ndjson' },
      })
    }) as typeof fetch

    try {
      const result = await fetchLichessGames({ username: 'alice', max: 'all' })
      expect(new URL(requested).searchParams.has('max')).toBe(false)
      expect(result.games.map((game) => game.externalGameId)).toEqual(['all-game'])
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  test('lichess keeps a finished draw without a winner and drops an unfinished game', async () => {
    const originalFetch = globalThis.fetch
    const lines = [
      {
        id: 'draw-game',
        rated: true,
        speed: 'blitz',
        perf: 'blitz',
        variant: 'standard',
        createdAt: 1710000000000,
        status: 'draw',
        players: {
          white: { rating: 1500, user: { name: 'alice', id: 'alice' } },
          black: { rating: 1400, user: { name: 'bob', id: 'bob' } },
        },
        pgn: '[Result "1/2-1/2"]\n\n1. e4 e5 1/2-1/2',
      },
      {
        id: 'running-game',
        rated: true,
        speed: 'blitz',
        perf: 'blitz',
        variant: 'standard',
        createdAt: 1710000001000,
        status: 'started',
        players: {
          white: { rating: 1500, user: { name: 'alice', id: 'alice' } },
          black: { rating: 1400, user: { name: 'bob', id: 'bob' } },
        },
        pgn: '[Result "*"]\n\n1. e4 *',
      },
    ]

    globalThis.fetch = (async () =>
      new Response(`${lines.map((line) => JSON.stringify(line)).join('\n')}\n`, {
        status: 200,
        headers: { 'content-type': 'application/x-ndjson' },
      })) as typeof fetch

    try {
      const result = await fetchLichessGames({ username: 'alice', max: 'all' })
      expect(result.games.map((game) => game.externalGameId)).toEqual(['draw-game'])
      expect(result.games[0].result).toBe('draw')
      expect(result.skipped).toBe(1)
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  test('chess.com reads every archive for all, and only the requested tail otherwise', async () => {
    const originalFetch = globalThis.fetch
    const archives = Array.from(
      { length: 8 },
      (_, index) =>
        `https://api.chess.com/pub/player/alice/games/2024/${String(index + 1).padStart(2, '0')}`
    )
    let requested: string[] = []

    globalThis.fetch = (async (input: unknown) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input instanceof Request
              ? input.url
              : String(input)
      requested.push(url)

      if (url.endsWith('/games/archives')) {
        return Response.json({ archives })
      }

      const month = url.split('/').pop() ?? '01'
      return Response.json({
        games: [
          {
            url: `https://www.chess.com/game/live/${month}`,
            pgn: '[Result "1-0"]\n\n1. e4 e5 1-0',
            time_class: 'blitz',
            time_control: '180',
            rated: true,
            white: { username: 'alice', rating: 1500 },
            black: { username: 'bob', rating: 1400 },
          },
        ],
      })
    }) as typeof fetch

    try {
      const all = await fetchChesscomGames({ username: 'alice', months: 'all' })
      expect(requested.filter((url) => url.includes('/games/2024/'))).toHaveLength(8)
      expect(all.games).toHaveLength(8)

      requested = []
      const recent = await fetchChesscomGames({ username: 'alice', months: 2 })
      expect(requested.filter((url) => url.includes('/games/2024/'))).toHaveLength(2)
      expect(recent.games).toHaveLength(2)
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})

function lichessUrl(input: unknown): string {
  return typeof input === 'string'
    ? input
    : input instanceof URL
      ? input.toString()
      : input instanceof Request
        ? input.url
        : String(input)
}

function lichessPublicProfile(): Response {
  return Response.json({
    id: 'alice',
    username: 'Alice',
    title: 'NM',
    perfs: { blitz: { games: 12, rating: 2010, rd: 48 } },
    profile: { country: 'IR' },
    createdAt: 1600000000000,
    seenAt: 1700000000000,
    url: 'https://lichess.org/@/Alice',
  })
}

test.describe('lichess reads after the token is gone', () => {
  test('falls back to the public profile when lichess rejects the stored token', async () => {
    const originalFetch = globalThis.fetch
    const requested: string[] = []
    globalThis.fetch = (async (input: unknown) => {
      const url = lichessUrl(input)
      requested.push(url)
      if (url.endsWith('/api/account')) return new Response('{}', { status: 401 })
      return lichessPublicProfile()
    }) as typeof fetch

    try {
      const result = await readLichessAccount({ externalUsername: 'alice' }, 'dead-token')
      expect(result.accessToken).toBeNull()
      expect(result.account.id).toBe('alice')
      expect(result.account.username).toBe('Alice')
      expect(result.account.ratings.blitz?.rating).toBe(2010)
      expect(requested[0]).toContain('/api/account')
      expect(requested[1]).toContain('/api/user/alice')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  test('skips the account call when no token was stored', async () => {
    const originalFetch = globalThis.fetch
    const requested: string[] = []
    globalThis.fetch = (async (input: unknown) => {
      requested.push(lichessUrl(input))
      return lichessPublicProfile()
    }) as typeof fetch

    try {
      const result = await readLichessAccount({ externalUsername: 'alice' }, null)
      expect(result.accessToken).toBeNull()
      expect(requested).toHaveLength(1)
      expect(requested[0]).toContain('/api/user/alice')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  test('asks for a fresh authorisation when the public name is gone', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () => new Response('', { status: 404 })) as typeof fetch

    try {
      await expect(readLichessAccount({ externalUsername: 'alice' }, null)).rejects.toMatchObject({
        code: 'LICHESS_RECONNECT_REQUIRED',
      })
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})

test.describe('reconnect errors the screen offers a button for', () => {
  test('the name-not-found failure and the older token failure both qualify', () => {
    expect(isLichessReconnectError(LICHESS_RECONNECT_MESSAGE)).toBe(true)
    expect(
      isLichessReconnectError('توکن lichess معتبر نیست. اتصال را دوباره برقرار کنید.')
    ).toBe(true)
  })

  test('a failure a reconnect would not fix does not', () => {
    expect(isLichessReconnectError('lichess درخواست‌ها را محدود کرده است.')).toBe(false)
    expect(isLichessReconnectError(null)).toBe(false)
  })
})


function importedGame(overrides: Partial<MergeableGame> = {}): MergeableGame {
  return {
    playedAt: '2026-11-20T00:00:00.000Z',
    timeClass: 'blitz',
    result: 'win',
    rated: true,
    ownerRating: 1200,
    ...overrides,
  }
}

test.describe('merged profile ratings', () => {
  test('a provider clock lands on the card this site has for it', () => {
    expect(landingCategory('bullet')).toBe('bullet')
    expect(landingCategory('blitz')).toBe('blitz')
    expect(landingCategory('rapid')).toBe('rapid')
    expect(landingCategory('daily')).toBe('daily')
    expect(landingCategory('correspondence')).toBe('daily')
    // Classical has no card here, so it is not grafted onto Rapid.
    expect(landingCategory('classical')).toBeNull()
    expect(landingCategory(null)).toBeNull()
  })

  test('the wave is the provider points, oldest first, under their own cards', () => {
    const history = providerRatingHistory([
      importedGame({
        playedAt: '2026-07-03T00:00:00.000Z',
        timeClass: 'bullet',
        ownerRating: 1160,
      }),
      importedGame({
        playedAt: '2026-07-01T00:00:00.000Z',
        timeClass: 'bullet',
        ownerRating: 1150,
      }),
      importedGame({
        playedAt: '2026-07-02T00:00:00.000Z',
        timeClass: 'blitz',
        ownerRating: 1220,
      }),
    ])

    const bullet = history.find((entry) => entry.category === 'bullet')
    expect(bullet?.history).toEqual([1150, 1160])
    expect(bullet?.historyDates).toEqual([
      '2026-07-01T00:00:00.000Z',
      '2026-07-03T00:00:00.000Z',
    ])
    expect(history.find((entry) => entry.category === 'blitz')?.history).toEqual([1220])
  })

  test('correspondence charts under Daily and classical charts under nothing', () => {
    const history = providerRatingHistory([
      importedGame({ timeClass: 'classical', ownerRating: 969 }),
      importedGame({
        playedAt: '2026-07-01T00:00:00.000Z',
        timeClass: 'daily',
        ownerRating: 1500,
      }),
      importedGame({
        playedAt: '2026-07-02T00:00:00.000Z',
        timeClass: 'correspondence',
        ownerRating: 1510,
      }),
    ])

    expect(history.map((entry) => entry.category)).toEqual(['daily'])
    expect(history[0].history).toEqual([1500, 1510])
  })

  test('unrated, unfinished, undated and unrated-by-provider games add no point', () => {
    const history = providerRatingHistory([
      importedGame({ rated: false, ownerRating: 2400 }),
      importedGame({ playedAt: null, ownerRating: 2400 }),
      importedGame({ result: 'unknown', ownerRating: 2400 }),
      importedGame({ ownerRating: null }),
      importedGame({ timeClass: null }),
    ])

    expect(history).toEqual([])
  })

  test('the provider rating is current, exact, and the same ladder the player chose', () => {
    const sources: ProviderLinkRatings[] = [
      {
        ratings: {
          bullet: { rating: 1153, games: 442 },
          rapid: { rating: 1302, games: 68 },
        },
      },
      {
        ratings: {
          bullet: { rating: 1300, games: 10 },
          daily: { rating: 1400, games: 5 },
          correspondence: { rating: 1500, games: 0 },
        },
      },
    ]

    expect(pickProviderCategory(sources, 'bullet')).toEqual({ rating: 1153, games: 452 })
    expect(pickProviderCategory(sources, 'rapid')).toEqual({ rating: 1302, games: 68 })
    expect(pickProviderCategory(sources, 'blitz')).toBeNull()
  })

  test('daily falls back to correspondence only when there are games there', () => {
    const sources: ProviderLinkRatings[] = [
      {
        ratings: {
          daily: { rating: 1400, games: 5 },
          correspondence: { rating: 1500, games: 20 },
        },
      },
    ]
    expect(pickProviderCategory(sources, 'daily')).toEqual({ rating: 1500, games: 25 })

    const empty: ProviderLinkRatings[] = [
      {
        ratings: {
          correspondence: { rating: 1500, games: 0 },
        },
      },
    ]
    expect(pickProviderCategory(empty, 'daily')).toBeNull()
  })

  test('with no site games the stored rating is exactly the provider number', () => {
    const merged = mergeWithProvider(
      { rating: 1200, gamesPlayed: 0 },
      { rating: 1153, games: 442 },
      1200
    )

    expect(merged).toEqual({ rating: 1153, gamesPlayed: 442, delta: -47, extraGames: 442 })
  })

  test('site games keep their Elo as an offset on the provider number', () => {
    const merged = mergeWithProvider(
      { rating: 1260, gamesPlayed: 8 },
      { rating: 1153, games: 442 },
      1200
    )

    expect(merged.rating).toBe(1213)
    expect(merged.gamesPlayed).toBe(450)
    expect(merged.delta).toBe(-47)
    expect(merged.extraGames).toBe(442)
  })

  test('a provider below the start still moves the site rating below it', () => {
    const merged = mergeWithProvider(
      { rating: 1260, gamesPlayed: 8 },
      { rating: 1100, games: 100 },
      1200
    )

    expect(merged.rating).toBe(1160)
    expect(merged.delta).toBe(-100)
  })

  test('without a provider the row and the adjustment are untouched', () => {
    expect(
      mergeWithProvider({ rating: 1260, gamesPlayed: 8 }, null, 1200)
    ).toEqual({ rating: 1260, gamesPlayed: 8, delta: 0, extraGames: 0 })
  })

  test('the global anchor is the provider ladder with the most games, counts summed', () => {
    const sources: ProviderLinkRatings[] = [
      {
        ratings: {
          bullet: { rating: 1153, games: 442 },
          rapid: { rating: 1302, games: 68 },
        },
      },
      {
        ratings: {
          bullet: { rating: 1300, games: 10 },
          daily: { rating: 1400, games: 5 },
        },
      },
    ]

    expect(pickProviderOverall(sources)).toEqual({
      rating: 1153,
      gamesPlayed: 452 + 68 + 5,
    })
    expect(pickProviderOverall([])).toBeNull()
  })
})

test('the pager reads like Google: a window of page numbers with gaps', () => {
  expect(paginationItems(1, 38)).toEqual([1, 2, 3, 4, 'gap', 38])
  expect(paginationItems(2, 38)).toEqual([1, 2, 3, 4, 'gap', 38])
  expect(paginationItems(20, 38)).toEqual([1, 'gap', 19, 20, 21, 'gap', 38])
  expect(paginationItems(38, 38)).toEqual([1, 'gap', 35, 36, 37, 38])
  expect(paginationItems(1, 5)).toEqual([1, 2, 3, 4, 5])
  expect(paginationItems(1, 0)).toEqual([])
})
