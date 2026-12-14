import { chmodSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

import {
  EnginePool,
  nativeEngineConfig,
} from '@/lib/chess/anti-cheat/engine-pool'

/**
 * The native engine path, tested against a stand-in UCI process.
 *
 * The real Stockfish binary is deployment configuration (an architecture-specific
 * file that is not in the repository), so what is tested here is the part that can
 * be: the handshake, the MultiPV parsing, process reuse, the timeout that drops a
 * slot, and the configuration switch that keeps native off by default.
 */

const FAKE_ENGINE = resolve(process.cwd(), 'tests/e2e/fixtures/fake-uci-engine.cjs')

test.describe('native engine pool', () => {
  test.skip(process.platform === 'win32', 'the stand-in engine is a shebang script')

  test.beforeAll(() => {
    chmodSync(FAKE_ENGINE, 0o755)
  })

  test('is off unless the flag and an existing binary are both set', () => {
    const saved = { ...process.env }
    try {
      delete process.env.ENGINE_NATIVE
      delete process.env.STOCKFISH_NATIVE_PATH
      expect(nativeEngineConfig()).toBeNull()

      process.env.ENGINE_NATIVE = '1'
      expect(nativeEngineConfig()).toBeNull()

      process.env.STOCKFISH_NATIVE_PATH = FAKE_ENGINE
      expect(nativeEngineConfig()).toEqual({ path: FAKE_ENGINE, variant: 'native' })

      process.env.STOCKFISH_NATIVE_VARIANT = 'fake-1'
      expect(nativeEngineConfig()).toEqual({ path: FAKE_ENGINE, variant: 'fake-1' })

      process.env.STOCKFISH_NATIVE_PATH = '/nonexistent/stockfish'
      expect(nativeEngineConfig()).toBeNull()
    } finally {
      process.env = saved
    }
  })

  test('a native slot answers searches, keeps MultiPV, and is reused', async () => {
    const pool = new EnginePool(4, 5_000)
    try {
      await pool.spawnNative(FAKE_ENGINE, 0)
      expect(pool.usable).toBe(true)

      const first = (await pool.run(
        'search',
        { fen: 'start', depth: 6, width: 3 },
        { timeoutMs: 10_000 },
      )) as { best: { uci: string; cp: number; depth: number } | null; top: unknown[] }
      expect(first.best?.uci).toBe('e2e4')
      expect(first.best?.depth).toBe(6)
      expect(first.top).toHaveLength(3)

      // The same process serves the next search: a slot, not a spawn per move.
      const second = (await pool.run(
        'search',
        { fen: 'start', depth: 4, width: 1 },
        { timeoutMs: 10_000 },
      )) as { best: { uci: string } | null; top: unknown[] }
      expect(second.best?.uci).toBe('e2e4')
      expect(second.top).toHaveLength(1)

      const move = (await pool.run(
        'move',
        { fen: 'start', options: { movetimeMs: 50, depth: 2 } },
        { timeoutMs: 10_000 },
      )) as { uci: string | null }
      expect(move.uci).toBe('e2e4')
    } finally {
      pool.close()
    }
  })

  test('a search that never answers times out and removes the slot', async () => {
    const pool = new EnginePool(4, 5_000)
    try {
      await pool.spawnNative(FAKE_ENGINE, 0)
      await expect(
        pool.run('search', { fen: 'timeout', depth: 4 }, { timeoutMs: 400 }),
      ).rejects.toThrow(/did not answer/)
      expect(pool.usable).toBe(false)
    } finally {
      pool.close()
    }
  })

  test('an idle pool is released and refuses further work until rebuilt', async () => {
    const pool = new EnginePool(4, 5_000, 60)
    let released = 0
    pool.onIdle(() => {
      released += 1
      pool.close()
    })
    await pool.spawnNative(FAKE_ENGINE, 0)
    await pool.run('search', { fen: 'start', depth: 2 }, { timeoutMs: 5_000 })
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(released).toBe(1)
    expect(pool.usable).toBe(false)
    await expect(
      pool.run('search', { fen: 'start', depth: 2 }, { timeoutMs: 5_000 }),
    ).rejects.toThrow()
  })

  test('a binary that cannot start fails the spawn', async () => {
    const pool = new EnginePool(4, 5_000)
    try {
      await expect(pool.spawnNative('/nonexistent/stockfish', 0)).rejects.toThrow()
    } finally {
      pool.close()
    }
  })
})
